//! Bindings are isolated here. The kernel writes only into sized, owned buffers.
use super::{Machine, Memory, Process, Ticks};
use std::{
    ffi::CStr,
    mem::{size_of, zeroed},
    ptr, slice,
    time::{SystemTime, UNIX_EPOCH},
};

#[repr(C)]
struct Timebase {
    numer: u32,
    denom: u32,
}
extern "C" {
    fn mach_port_deallocate(task: libc::mach_port_t, name: libc::mach_port_t) -> i32;
    fn mach_host_self() -> libc::mach_port_t;
    static mach_task_self_: libc::mach_port_t;
    fn mach_timebase_info(info: *mut Timebase) -> i32;
}

struct Host(libc::mach_port_t);
impl Drop for Host {
    fn drop(&mut self) {
        unsafe {
            mach_port_deallocate(mach_task_self_, self.0);
        }
    }
}

fn sysctl(name: &CStr, buffer: &mut [u8]) -> Option<usize> {
    let mut len = buffer.len();
    let result = unsafe {
        libc::sysctlbyname(
            name.as_ptr(),
            buffer.as_mut_ptr().cast(),
            &mut len,
            ptr::null_mut(),
            0,
        )
    };
    (result == 0).then_some(len)
}

fn number(name: &CStr) -> Option<u64> {
    let mut bytes = [0; 8];
    match sysctl(name, &mut bytes)? {
        4 | 8 => Some(u64::from_le_bytes(bytes)),
        _ => None,
    }
}

fn text(name: &CStr) -> String {
    let mut bytes = [0; 256];
    match sysctl(name, &mut bytes) {
        Some(n) => String::from_utf8_lossy(&bytes[..n])
            .trim_end_matches('\0')
            .into(),
        None => "Unknown".into(),
    }
}

pub fn machine() -> Result<Machine, &'static str> {
    Ok(Machine {
        chip: text(c"machdep.cpu.brand_string"),
        model: text(c"hw.model"),
        macos: text(c"kern.osproductversion"),
        kernel: text(c"kern.osrelease"),
        arch: text(c"hw.machine"),
        performance: number(c"hw.perflevel0.logicalcpu").map(|v| v as u32),
        efficiency: number(c"hw.perflevel1.logicalcpu").map(|v| v as u32),
        ram: number(c"hw.memsize").ok_or("Cannot read physical memory size")?,
    })
}

pub fn uptime() -> Result<u64, &'static str> {
    let mut bytes = [0; size_of::<libc::timeval>()];
    sysctl(c"kern.boottime", &mut bytes).ok_or("Cannot read boot time")?;
    let boot = unsafe { ptr::read_unaligned(bytes.as_ptr().cast::<libc::timeval>()) };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Invalid clock")?;
    Ok(now.as_secs().saturating_sub(boot.tv_sec as u64))
}

pub fn memory(ram: u64) -> Result<Memory, &'static str> {
    let host = Host(unsafe { mach_host_self() });
    let mut stats: libc::vm_statistics64 = unsafe { zeroed() };
    let mut len = libc::HOST_VM_INFO64_COUNT;
    let result = unsafe {
        libc::host_statistics64(
            host.0,
            libc::HOST_VM_INFO64,
            ptr::addr_of_mut!(stats).cast(),
            &mut len,
        )
    };
    if result != 0 {
        return Err("Cannot read virtual memory counters");
    }
    let page = number(c"hw.pagesize").ok_or("Cannot read VM page size")?;
    let mut m = Memory::from_pages(ram, &stats, page);
    let mut bytes = [0; size_of::<libc::xsw_usage>()];
    m.swap = sysctl(c"vm.swapusage", &mut bytes)
        .map(|_| unsafe { ptr::read_unaligned(bytes.as_ptr().cast::<libc::xsw_usage>()) }.xsu_used);
    m.pressure = match number(c"kern.memorystatus_vm_pressure_level") {
        Some(1) => Some("Normal"),
        Some(2) => Some("Warning"),
        Some(4) => Some("Critical"),
        _ => None,
    };
    Ok(m)
}

pub fn cpu_ticks() -> Result<Vec<Ticks>, &'static str> {
    let host = Host(unsafe { mach_host_self() });
    let (mut cores, mut len, mut data) = (0, 0, ptr::null_mut());
    let result = unsafe {
        libc::host_processor_info(
            host.0,
            libc::PROCESSOR_CPU_LOAD_INFO,
            &mut cores,
            &mut data,
            &mut len,
        )
    };
    if result != 0 || data.is_null() {
        return Err("Cannot read CPU counters");
    }
    // Mach allocates this array in our task. Copy and release it on every poll.
    unsafe {
        let values = slice::from_raw_parts(data, len as usize);
        let ticks: Vec<Ticks> = values
            .as_chunks::<4>()
            .0
            .iter()
            .map(|v| [v[0] as u32, v[1] as u32, v[2] as u32, v[3] as u32])
            .collect();
        libc::vm_deallocate(
            mach_task_self_,
            data as usize,
            std::mem::size_of_val(values),
        );
        if ticks.len() != cores as usize || cores == 0 {
            return Err("Invalid CPU counters");
        }
        Ok(ticks)
    }
}

pub fn load() -> Option<[f64; 3]> {
    let mut load = [0.; 3];
    (unsafe { libc::getloadavg(load.as_mut_ptr(), 3) } == 3).then_some(load)
}

pub fn disk_available() -> Option<u64> {
    // Use the startup data volume and the free blocks available to this user.
    let mut stats: libc::statfs = unsafe { zeroed() };
    let result = unsafe { libc::statfs(c"/System/Volumes/Data".as_ptr(), &mut stats) };
    if result != 0 {
        return None;
    }
    stats.f_bavail.checked_mul(u64::from(stats.f_bsize))
}

// ps can report other users' system daemons that libproc cannot inspect.
// Request executable paths only (never command arguments or environments).
pub fn processes() -> Result<Vec<(Process, f64)>, &'static str> {
    use std::process::{Command, Stdio};
    let child = Command::new("/bin/ps")
        .args([
            "-Aww",
            "-o",
            "pid=,ppid=,rss=,time=,lstart=,etime=,state=,tty=,comm=",
        ])
        .env("LC_ALL", "C")
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| "Could not run ps")?;
    let skip = child.id() as i32;
    let output = child.wait_with_output().map_err(|_| "Could not read ps")?;
    if !output.status.success() {
        return Err("Could not list processes");
    }
    let mut scale = Timebase { numer: 0, denom: 0 };
    unsafe {
        mach_timebase_info(&mut scale);
    }
    let rows = String::from_utf8_lossy(&output.stdout);
    let mut result = Vec::new();
    for (mut process, mut seconds) in rows.lines().filter_map(parse_process) {
        if process.pid == skip {
            continue;
        }
        // Prefer high-resolution task counters when available. On protected
        // daemons the cumulative CPU time from ps has 10 ms precision.
        // Rusage also records completed child work between two samples.
        // Its cumulative child CPU time is evidence only, never added to CPU %.
        let mut info: libc::rusage_info_v2 = unsafe { zeroed() };
        let rc = unsafe {
            libc::proc_pid_rusage(
                process.pid,
                libc::RUSAGE_INFO_V2,
                ptr::addr_of_mut!(info).cast(),
            )
        };
        if rc == 0 && scale.denom != 0 {
            seconds = (info.ri_user_time + info.ri_system_time) as f64 * f64::from(scale.numer)
                / f64::from(scale.denom)
                / 1e9;
            process.child_ticks = Some(info.ri_child_user_time + info.ri_child_system_time);
        }
        result.push((process, seconds));
    }
    if result.is_empty() {
        return Err("No readable processes");
    }
    Ok(result)
}

// BSD ps reports [[days-]hours:]minutes:seconds.
fn elapsed(value: &str) -> Option<u64> {
    let (days, clock) = value.split_once('-').unwrap_or(("0", value));
    let mut fields = clock.rsplit(':');
    let sec = fields.next()?.parse::<u64>().ok()?;
    let min = fields.next()?.parse::<u64>().ok()?;
    let hours = fields.next().unwrap_or("0").parse::<u64>().ok()?;
    Some(days.parse::<u64>().ok()? * 86400 + hours * 3600 + min * 60 + sec)
}

fn parse_process(line: &str) -> Option<(Process, f64)> {
    let mut fields = line.split_ascii_whitespace();
    let pid = fields.next()?.parse().ok()?;
    let ppid = fields.next()?.parse().ok()?;
    let memory = fields.next()?.parse::<u64>().ok()?.checked_mul(1024)?;
    let (minutes, seconds) = fields.next()?.split_once(':')?;
    let time = minutes.parse::<f64>().ok()? * 60. + seconds.parse::<f64>().ok()?;
    let started = fields.by_ref().take(5).collect::<Vec<_>>().join(" ");
    let age = elapsed(fields.next()?);
    let state = fields.next()?.chars().next()?;
    let tty = fields.next()?;
    let terminal = (tty != "??").then(|| tty.to_owned());
    let path = fields.collect::<Vec<_>>().join(" ");
    let name = path.rsplit('/').next()?.to_string();
    if name.is_empty() {
        return None;
    }
    let app = path
        .split('/')
        .find_map(|v| v.strip_suffix(".app"))
        .map(str::to_owned);
    Some((
        Process {
            name,
            pid,
            ppid,
            started,
            age,
            state,
            terminal,
            child_ticks: None,
            app,
            memory,
            cpu: None,
        },
        time,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_helpers_and_protected_processes() {
        let (p, t) = parse_process("  83  81 1024 126:09.36 Fri Nov  6 12:05:25 2026  01-01:03:02 Ss ttys012   /Apps/Big App.app/Helpers/Child.app/Some Helper").unwrap();
        assert_eq!(p.name, "Some Helper");
        assert_eq!(p.ppid, 81);
        assert_eq!(p.age, Some(90182));
        assert_eq!(p.state, 'S');
        assert_eq!(p.terminal.as_deref(), Some("ttys012"));
        assert_eq!(elapsed("03:20"), Some(200));
        assert_eq!(elapsed("02:03:20"), Some(7400));
        assert_eq!(p.app.as_deref(), Some("Big App"));
        assert_eq!(p.memory, 1_048_576);
        assert_eq!(t, 7569.36);
        assert!(parse_process(" 22  512").is_none());
    }
}
