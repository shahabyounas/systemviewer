import Foundation
import IOKit
import IOKit.ps
import Metal
import SystemConfiguration

typealias Fields = [String: Any]

private func services(_ type: String, visit: (io_service_t) -> Void) {
    var iterator: io_iterator_t = 0
    guard IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching(type), &iterator) == KERN_SUCCESS else { return }
    defer { IOObjectRelease(iterator) }
    while case let service = IOIteratorNext(iterator), service != 0 {
        visit(service)
        IOObjectRelease(service)
    }
}

private func property(_ service: io_service_t, _ name: String) -> Any? {
    IORegistryEntryCreateCFProperty(service, name as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue()
}

// Read only the counters a driver publishes. Absence is distinct from 0%.
private func graphics() -> [Fields] {
    var rows: [Fields] = []
    var metal = MTLCopyAllDevices()
    services("IOAccelerator") { service in
        var id: UInt64 = 0
        guard IORegistryEntryGetRegistryEntryID(service, &id) == KERN_SUCCESS else { return }
        let stats = property(service, "PerformanceStatistics") as? Fields ?? [:]
        let model = property(service, "model") as? String
        let index = metal.firstIndex { $0.registryID == id }
            ?? metal.firstIndex { $0.name == model }
        let gpu = index.map { metal.remove(at: $0) }
        var row: Fields = ["id": String(id), "name": gpu?.name ?? model ?? "Graphics accelerator"]
        row["cores"] = property(service, "gpu-core-count") as? NSNumber
        row["unified"] = gpu?.hasUnifiedMemory
        row["removable"] = gpu?.isRemovable
        row["usage"] = (stats["Device Utilization %"] ?? stats["GPU Activity(%)"]) as? NSNumber
        row["renderer"] = stats["Renderer Utilization %"] as? NSNumber
        row["tiler"] = stats["Tiler Utilization %"] as? NSNumber
        row["used"] = (stats["In use system memory"] ?? stats["vramUsedBytes"]) as? NSNumber
        row["allocated"] = stats["Alloc system memory"] as? NSNumber
        rows.append(row)
    }
    for gpu in metal {
        rows.append(["id": String(gpu.registryID), "name": gpu.name, "unified": gpu.hasUnifiedMemory,
                     "removable": gpu.isRemovable])
    }
    return rows
}

private func storageCounters() -> [String: Fields] {
    var result: [String: Fields] = [:]
    services("IOBlockStorageDriver") { driver in
        guard let stats = property(driver, "Statistics") as? Fields else { return }
        var child: io_registry_entry_t = 0
        guard IORegistryEntryGetChildEntry(driver, kIOServicePlane, &child) == KERN_SUCCESS else { return }
        defer { IOObjectRelease(child) }
        guard let name = property(child, "BSD Name") as? String else { return }
        var id: UInt64 = 0
        IORegistryEntryGetRegistryEntryID(driver, &id)
        var values: Fields = ["id": String(id)]
        for (field, label) in [("read","Bytes (Read)"), ("write","Bytes (Write)"),
                               ("readErrors","Errors (Read)"), ("writeErrors","Errors (Write)"),
                               ("reads","Operations (Read)"), ("writes","Operations (Write)")] {
            values[field] = stats[label] as? NSNumber
        }
        result[name] = values
    }
    return result
}

private func battery() -> Fields? {
    guard let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(),
          let sources = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef] else { return nil }
    for item in sources {
        guard let data = IOPSGetPowerSourceDescription(info, item)?.takeUnretainedValue() as? Fields,
              data[kIOPSTypeKey] as? String == kIOPSInternalBatteryType,
              let current = data[kIOPSCurrentCapacityKey] as? Int,
              let maximum = data[kIOPSMaxCapacityKey] as? Int, maximum > 0 else { continue }
        return ["percent": Int((100 * Double(current) / Double(maximum)).rounded()),
                "onBattery": data[kIOPSPowerSourceStateKey] as? String == kIOPSBatteryPowerValue,
                "charging": data[kIOPSIsChargingKey] as? Bool == true]
    }
    return nil
}

private func networkState() -> Fields {
    var result: Fields = [:]
    for family in ["IPv4","IPv6"] {
        let key = "State:/Network/Global/" + family
        if let data = SCDynamicStoreCopyValue(nil, key as CFString) as? Fields,
           let primary = data["PrimaryInterface"] as? String {
            result["primary"] = primary
            break
        }
    }
    let keys = ["State:/Network/Interface/[^/]+/Link"] as CFArray
    if let links = SCDynamicStoreCopyMultiple(nil, nil, keys) as? [String: Fields] {
        var states: [String: Bool] = [:]
        for (path, fields) in links {
            if let name = path.split(separator: "/").dropLast().last {
                states[String(name)] = fields["Active"] as? Bool
            }
        }
        result["links"] = states
    }
    return result
}

func deviceSnapshot() -> Fields {
    var result: Fields = ["gpus": graphics(), "io": storageCounters(), "network": networkState()]
    result["power"] = battery()
    return result
}

func networkPorts() -> [String: String] {
    var names: [String: String] = [:]
    for interface in SCNetworkInterfaceCopyAll() as? [SCNetworkInterface] ?? [] {
        if let id = SCNetworkInterfaceGetBSDName(interface) as String?,
           let name = SCNetworkInterfaceGetLocalizedDisplayName(interface) as String? {
            names[id] = name
        }
    }
    return names
}
