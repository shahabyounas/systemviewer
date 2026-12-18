//! Local, read-only macOS sampler. The UI consumes one JSON snapshot at a time.
mod devices;
mod mac;

use serde::Serialize;
use std::{
    collections::HashMap,
    ffi::{c_char, CString},
    sync::Mutex,
};

type Ticks = [u32; 4];

#[derive(Clone, Serialize)]
struct Machine {
    chip: String,
    model: String,
    macos: String,
    kernel: String,
    arch: String,
    performance: Option<u32>,
    efficiency: Option<u32>,
    ram: u64,
}

#[derive(Serialize)]
struct Memory {
    apps: u64,
    wired: u64,
    compressed: u64,
    available: u64,
    swap: Option<u64>,
    swapout_bytes: u64,
    pressure: Option<&'static str>,
}

impl Memory {
    fn from_pages(ram: u64, vm: &libc::vm_statistics64, page: u64) -> Self {
        // Reclaimable file cache belongs to available memory. Purgeable pages
        // may be reclaimed from the anonymous pool as well.
        let wired = (u64::from(vm.wire_count) * page).min(ram);
        let compressed = (u64::from(vm.compressor_page_count) * page).min(ram - wired);
        let anonymous = vm.internal_page_count.saturating_sub(vm.purgeable_count);
        let apps = (u64::from(anonymous) * page).min(ram - wired - compressed);
        Self {
            apps,
            wired,
            compressed,
            available: ram - wired - compressed - apps,
            swap: None,
            // A cumulative count of swapped pages, expressed in uncompressed bytes.
            swapout_bytes: vm.swapouts.saturating_mul(page),
            pressure: None,
        }
    }
}

#[derive(Serialize)]
struct Cpu {
    user: f64,
    system: f64,
    cores: Vec<f64>,
}

fn cpu_delta(before: &[Ticks], after: &[Ticks]) -> Option<Cpu> {
    if before.len() != after.len() {
        return None;
    }
    let mut cores = Vec::with_capacity(after.len());
    let (mut users, mut systems, mut total) = (0., 0., 0.);
    for (a, b) in before.iter().zip(after) {
        let delta = |i: i32| f64::from(b[i as usize].wrapping_sub(a[i as usize]));
        let user = delta(libc::CPU_STATE_USER) + delta(libc::CPU_STATE_NICE);
        let system = delta(libc::CPU_STATE_SYSTEM);
        let sum = user + system + delta(libc::CPU_STATE_IDLE);
        users += user;
        systems += system;
        total += sum;
        cores.push(100. * (user + system) / sum.max(1.));
    }
    (total > 0.).then(|| Cpu {
        user: 100. * users / total,
        system: 100. * systems / total,
        cores,
    })
}

#[derive(Serialize)]
struct Process {
    pid: i32,
    ppid: i32,
    started: String,
    age: Option<u64>,
    state: char,
    terminal: Option<String>,
    child_ticks: Option<u64>,
    name: String,
    app: Option<String>,
    memory: u64,
    cpu: Option<f64>,
}

#[derive(Serialize)]
pub struct Snapshot {
    machine: Machine,
    uptime: u64,
    load: Option<[f64; 3]>,
    disk_available: Option<u64>,
    interfaces: Option<Vec<devices::Interface>>,
    mounts: Option<Vec<devices::Mount>>,
    memory: Memory,
    cpu: Option<Cpu>,
    processes: Vec<Process>,
}

#[derive(Default)]
pub struct Sampler {
    machine: Option<Machine>,
    previous_ticks: Vec<Ticks>,
    previous_times: HashMap<(i32, String), f64>,
    previous_clock: Option<std::time::Instant>,
}

impl Sampler {
    pub fn sample(&mut self) -> Result<Snapshot, &'static str> {
        if self.machine.is_none() {
            self.machine = Some(mac::machine()?);
        }
        let machine = self.machine.as_ref().unwrap().clone();
        let uptime = mac::uptime()?;
        let memory = mac::memory(machine.ram)?;
        let ticks = mac::cpu_ticks()?;
        let cpu = cpu_delta(&self.previous_ticks, &ticks);
        let now = std::time::Instant::now();
        let elapsed = self
            .previous_clock
            .map(|t| now.duration_since(t).as_secs_f64());
        let mut next = HashMap::new();
        let mut processes = Vec::new();
        for (mut process, time) in mac::processes()? {
            // A PID may have been reused since the last sample.
            let key = (process.pid, process.started.clone());
            if let (Some(previous), Some(dt)) = (self.previous_times.get(&key), elapsed) {
                if dt > 0.0 {
                    process.cpu = Some(100. * (time - previous).max(0.) / dt);
                }
            }
            next.insert(key, time);
            processes.push(process);
        }
        self.previous_times = next;
        self.previous_clock = Some(now);
        self.previous_ticks = ticks;
        Ok(Snapshot {
            machine,
            uptime,
            load: mac::load(),
            disk_available: mac::disk_available(),
            interfaces: devices::interfaces(),
            mounts: devices::mounts(),
            memory,
            cpu,
            processes,
        })
    }
}

// Swift calls the sampler on a background queue and owns each returned string
// until it passes the pointer back to sv_free.
static SAMPLER: Mutex<Option<Sampler>> = Mutex::new(None);

#[no_mangle]
pub extern "C" fn sv_sample(reset: bool) -> *mut c_char {
    let json = std::panic::catch_unwind(|| {
        let mut state = SAMPLER.lock().map_err(|_| "Sampler unavailable")?;
        if reset {
            *state = None;
        }
        let sample = state.get_or_insert_with(Sampler::default).sample()?;
        serde_json::to_string(&sample).map_err(|_| "Could not encode sample")
    })
    .unwrap_or(Err("Could not read system counters"))
    .unwrap_or_else(|error| serde_json::json!({"error": error}).to_string());
    CString::new(json).unwrap().into_raw()
}

/// # Safety
/// `data` must have been returned by sv_sample and must be released only once.
#[no_mangle]
pub unsafe extern "C" fn sv_free(data: *mut c_char) {
    drop(CString::from_raw(data));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weighted_user_system_and_per_core() {
        let c = cpu_delta(&[[0; 4]; 2], &[[25, 5, 60, 10], [0, 20, 80, 0]]).unwrap();
        assert_eq!((c.user, c.system), (17.5, 12.5));
        assert_eq!(c.cores, [40., 20.]);
    }

    #[test]
    fn handles_rollover_and_empty_intervals() {
        let c = cpu_delta(&[[u32::MAX, 1, 1, 2]], &[[1, 1, 3, 2]]).unwrap();
        assert_eq!(c.user, 50.);
        assert!(cpu_delta(&[], &[[0; 4]]).is_none());
        assert!(cpu_delta(&[[1; 4]], &[[1; 4]]).is_none());
    }

    #[test]
    fn memory_accounts_for_reclaimable_pages() {
        let mut vm: libc::vm_statistics64 = unsafe { std::mem::zeroed() };
        vm.internal_page_count = 60;
        vm.purgeable_count = 5;
        vm.wire_count = 20;
        vm.compressor_page_count = 10;
        vm.swapouts = 42;
        let m = Memory::from_pages(200, &vm, 2);
        assert_eq!(m.swapout_bytes, 84);
        assert_eq!(
            (m.apps, m.wired, m.compressed, m.available),
            (110, 40, 20, 30)
        );
    }

    #[test]
    fn real_mac_snapshot_is_consistent() {
        let mut sampler = Sampler::default();
        let first = sampler.sample().unwrap();
        assert!(first.cpu.is_none());
        std::thread::sleep(std::time::Duration::from_millis(150));
        let second = sampler.sample().unwrap();
        assert!(second.disk_available.is_some());
        assert!(second.memory.swapout_bytes >= first.memory.swapout_bytes);
        let m = second.memory;
        assert_eq!(
            m.apps + m.wired + m.compressed + m.available,
            second.machine.ram
        );
        let cpu = second.cpu.unwrap();
        assert!(cpu.user + cpu.system <= 100.00001);
        assert!(!cpu.cores.is_empty() && cpu.cores.iter().all(|v| (0.0..=100.).contains(v)));
        assert!(second
            .processes
            .iter()
            .any(|p| p.pid == std::process::id() as i32 && p.cpu.is_some()));
    }
}
