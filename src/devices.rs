//! Read only this host's interfaces and mounted filesystems. Never probe peers.
use serde::Serialize;
use std::{
    collections::BTreeMap,
    ffi::CStr,
    mem::{size_of, zeroed},
    net::{Ipv4Addr, Ipv6Addr},
    ptr, slice,
};

#[derive(Serialize, Default)]
pub struct Interface {
    name: String,
    index: u32,
    up: bool,
    running: bool,
    mac: Option<String>,
    addresses: Vec<String>,
    counters: Option<Counters>,
}

#[derive(Serialize)]
struct Counters {
    received: u64,
    sent: u64,
    packets_in: u64,
    packets_out: u64,
    errors_in: u64,
    errors_out: u64,
    mtu: u32,
}

fn counters(index: u32) -> Option<Counters> {
    // The AF_LINK getifaddrs totals are only 32 bits. Use the 64-bit MIB.
    let mut mib = [
        libc::CTL_NET,
        libc::PF_LINK,
        libc::NETLINK_GENERIC,
        libc::IFMIB_IFDATA,
        index as i32,
        libc::IFDATA_GENERAL,
    ];
    let mut info: libc::ifmibdata = unsafe { zeroed() };
    let mut len = size_of::<libc::ifmibdata>();
    let result = unsafe {
        libc::sysctl(
            mib.as_mut_ptr(),
            mib.len() as u32,
            ptr::addr_of_mut!(info).cast(),
            &mut len,
            ptr::null_mut(),
            0,
        )
    };
    if result != 0 || len < size_of::<libc::ifmibdata>() {
        return None;
    }
    let data = info.ifmd_data;
    Some(Counters {
        received: data.ifi_ibytes,
        sent: data.ifi_obytes,
        packets_in: data.ifi_ipackets,
        packets_out: data.ifi_opackets,
        errors_in: data.ifi_ierrors,
        errors_out: data.ifi_oerrors,
        mtu: data.ifi_mtu,
    })
}

struct Addresses(*mut libc::ifaddrs);
impl Drop for Addresses {
    fn drop(&mut self) {
        unsafe { libc::freeifaddrs(self.0) };
    }
}

pub fn interfaces() -> Option<Vec<Interface>> {
    let mut head = ptr::null_mut();
    if unsafe { libc::getifaddrs(&mut head) } != 0 || head.is_null() {
        return None;
    }
    let list = Addresses(head);
    let mut rows = BTreeMap::new();
    let mut node = list.0;
    // getifaddrs owns all linked nodes and address buffers until list drops.
    while let Some(ifa) = unsafe { node.as_ref() } {
        node = ifa.ifa_next;
        if ifa.ifa_name.is_null() {
            continue;
        }
        let name = unsafe { CStr::from_ptr(ifa.ifa_name) }
            .to_string_lossy()
            .into_owned();
        let row = rows.entry(name.clone()).or_insert_with(|| {
            let index = unsafe { libc::if_nametoindex(ifa.ifa_name) };
            Interface {
                name,
                index,
                up: ifa.ifa_flags & libc::IFF_UP as u32 != 0,
                running: ifa.ifa_flags & libc::IFF_RUNNING as u32 != 0,
                counters: counters(index),
                ..Default::default()
            }
        });
        let addr = ifa.ifa_addr;
        if addr.is_null() {
            continue;
        }
        let len = unsafe { (*addr).sa_len as usize };
        match unsafe { (*addr).sa_family as i32 } {
            libc::AF_INET if len >= size_of::<libc::sockaddr_in>() => {
                let v = unsafe { ptr::read_unaligned(addr.cast::<libc::sockaddr_in>()) };
                row.addresses
                    .push(Ipv4Addr::from(v.sin_addr.s_addr.to_ne_bytes()).to_string());
            }
            libc::AF_INET6 if len >= size_of::<libc::sockaddr_in6>() => {
                let v = unsafe { ptr::read_unaligned(addr.cast::<libc::sockaddr_in6>()) };
                row.addresses
                    .push(Ipv6Addr::from(v.sin6_addr.s6_addr).to_string());
            }
            libc::AF_LINK if len >= 8 => {
                // sockaddr_dl is variable-length. Skip the interface name and
                // only read the hardware address when it fits in sdl_len.
                let bytes = unsafe { slice::from_raw_parts(addr.cast::<u8>(), len) };
                let start = 8 + usize::from(bytes[5]);
                let end = start + usize::from(bytes[6]);
                if let Some(mac) = bytes.get(start..end).filter(|m| !m.is_empty()) {
                    row.mac = Some(
                        mac.iter()
                            .map(|v| format!("{v:02x}"))
                            .collect::<Vec<_>>()
                            .join(":"),
                    );
                }
            }
            _ => {}
        }
    }
    Some(rows.into_values().collect())
}

#[derive(Serialize)]
pub struct Mount {
    path: String,
    device: Option<String>,
    filesystem: String,
    local: bool,
    readonly: bool,
    size: u64,
    available: u64,
}

fn field(bytes: &[libc::c_char]) -> String {
    let raw = unsafe { slice::from_raw_parts(bytes.as_ptr().cast::<u8>(), bytes.len()) };
    String::from_utf8_lossy(raw.split(|v| *v == 0).next().unwrap_or_default()).into_owned()
}

pub fn mounts() -> Option<Vec<Mount>> {
    // MNT_NOWAIT avoids blocking the sampler on an offline network volume.
    let count = unsafe { libc::getfsstat(ptr::null_mut(), 0, libc::MNT_NOWAIT) };
    if count < 0 {
        return None;
    }
    let mut entries: Vec<libc::statfs> = vec![unsafe { zeroed() }; count as usize + 8];
    let bytes = i32::try_from(std::mem::size_of_val(entries.as_slice())).ok()?;
    let actual = unsafe { libc::getfsstat(entries.as_mut_ptr(), bytes, libc::MNT_NOWAIT) };
    if actual < 0 {
        return None;
    }
    Some(
        entries
            .iter()
            .take(actual as usize)
            .map(|item| {
                let block = u64::from(item.f_bsize);
                // Remote source strings can contain credentials. Only retain a local device ID.
                let device = field(&item.f_mntfromname)
                    .strip_prefix("/dev/")
                    .map(String::from);
                Mount {
                    path: field(&item.f_mntonname),
                    device,
                    filesystem: field(&item.f_fstypename),
                    local: item.f_flags & libc::MNT_LOCAL as u32 != 0,
                    readonly: item.f_flags & libc::MNT_RDONLY as u32 != 0,
                    size: item.f_blocks.saturating_mul(block),
                    available: item.f_bavail.saturating_mul(block),
                }
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loopback_is_grouped_and_has_64_bit_counters() {
        let rows = interfaces().unwrap();
        let local: Vec<_> = rows.iter().filter(|i| i.name == "lo0").collect();
        assert_eq!(local.len(), 1);
        assert!(local[0].addresses.contains(&"127.0.0.1".to_owned()));
        assert!(local[0].counters.is_some());
    }

    #[test]
    fn system_volume_is_listed_with_valid_capacity() {
        let mounts = mounts().unwrap();
        let data = mounts
            .iter()
            .find(|m| m.path == "/System/Volumes/Data")
            .unwrap();
        assert!(data.local && data.size > 0 && data.available <= data.size);
        assert!(data.device.as_ref().is_some_and(|s| s.starts_with("disk")));
    }
}
