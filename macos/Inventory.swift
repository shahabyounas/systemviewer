import Foundation

// Discovery is separate from the fast sampler. Both commands use fixed paths
// and structured output. Only selected hardware fields go to the web view.
// Run a fixed system executable without a shell. `accept` lists exit codes that
// still carry usable output (lsof exits 1 when a listed PID has no match).
// `started` receives the process so a caller can cancel it.
func output(_ executable: String, _ arguments: [String], timeout: Double = 8, input: Data? = nil,
            accept: Set<Int32> = [0], started: ((Process) -> Void)? = nil) -> Data? {
    let process = Process()
    let pipe = Pipe()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = arguments
    process.standardOutput = pipe
    process.standardError = FileHandle.nullDevice
    let stdin = input == nil ? nil : Pipe()
    if let stdin = stdin { process.standardInput = stdin }
    do { try process.run() } catch { return nil }
    started?(process)
    let stop = DispatchWorkItem { if process.isRunning { process.terminate() } }
    DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: stop)
    defer { stop.cancel() }
    if let stdin = stdin, let input = input {
        try? stdin.fileHandleForWriting.write(contentsOf:input)
        try? stdin.fileHandleForWriting.close()
    }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    return process.terminationReason == .exit && accept.contains(process.terminationStatus) ? data : nil
}

private func diskutil(_ args: [String]) -> Fields? {
    guard let data = output("/usr/sbin/diskutil", args) else { return nil }
    return try? PropertyListSerialization.propertyList(from: data, options: [], format: nil) as? Fields
}

private func diskList() -> [Fields]? {
    guard let disks = diskutil(["list", "-plist"])?["AllDisksAndPartitions"] as? [Fields] else { return nil }
    return disks.compactMap { disk -> Fields? in
        guard let id = disk["DeviceIdentifier"] as? String,
              id.range(of: "^disk[0-9]+$", options: .regularExpression) != nil else { return nil }
        let container = disk["APFSVolumes"] != nil
        let info = container ? [:] : diskutil(["info", "-plist", id]) ?? [:]
        var row = disk.filter { ["DeviceIdentifier","Content","Size","OSInternal","VolumeName","MountPoint"].contains($0.key) }
        for key in ["MediaName","BusProtocol","SMARTStatus","Internal","SolidState","Writable",
                    "Removable","Ejectable","VirtualOrPhysical","FilesystemName"] {
            row[key] = info[key]
        }
        row["stores"] = (disk["APFSPhysicalStores"] as? [Fields] ?? []).compactMap { $0["DeviceIdentifier"] as? String }
        row["container"] = container
        let children = (disk["Partitions"] as? [Fields] ?? []) + (disk["APFSVolumes"] as? [Fields] ?? [])
        row["children"] = children.map { item in
            item.filter { ["DeviceIdentifier","Size","Content","VolumeName","CapacityInUse","MountPoint"].contains($0.key) }
        }
        return row
    }
}

private func profile() -> Fields? {
    let types = ["SPDisplaysDataType", "SPUSBDataType", "SPThunderboltDataType", "SPAudioDataType",
                 "SPPowerDataType", "SPCardReaderDataType", "SPCameraDataType", "SPBluetoothDataType",
                 "SPPCIDataType", "SPPrintersDataType", "SPFireWireDataType"]
    guard let data = output("/usr/sbin/system_profiler", ["-json", "-detailLevel", "mini", "-timeout", "5"] + types),
          let report = try? JSONSerialization.jsonObject(with: data) as? [String: [Fields]] else { return nil }
    var hardware: [Fields] = []
    var graphics: [Fields] = []
    var battery: Fields = [:]
    func add(_ category: String, _ name: String, _ parts: [String?]) {
        let detail = parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        hardware.append(["category": category, "name": name, "detail": detail])
    }
    for gpu in report["SPDisplaysDataType"] ?? [] {
        let name = gpu["sppci_model"] as? String ?? gpu["_name"] as? String ?? "GPU"
        var card: Fields = ["name": name]
        card["cores"] = gpu["sppci_cores"].flatMap { Int(String(describing: $0)) }
        card["metal"] = (gpu["spdisplays_mtlgpufamilysupport"] as? String)?
            .replacingOccurrences(of: "spdisplays_metal", with: "Metal ")
        graphics.append(card)
        for screen in gpu["spdisplays_ndrvs"] as? [Fields] ?? [] {
            add("Display", screen["_name"] as? String ?? "Display",
                [screen["_spdisplays_pixels"] as? String ?? screen["_spdisplays_resolution"] as? String,
                 screen["spdisplays_main"] as? String == "spdisplays_yes" ? "Main display" : nil, name])
        }
    }
    for power in report["SPPowerDataType"] ?? [] {
        if let health = power["sppower_battery_health_info"] as? Fields {
            battery["cycles"] = health["sppower_battery_cycle_count"]
            battery["condition"] = health["sppower_battery_health"]
            battery["capacity"] = health["sppower_battery_health_maximum_capacity"]
        }
    }
    for audio in report["SPAudioDataType"] ?? [] {
        for device in audio["_items"] as? [Fields] ?? [] {
            add("Audio", device["_name"] as? String ?? "Audio device", [
                device["coreaudio_device_input"] != nil ? "Input" : nil,
                device["coreaudio_device_output"] != nil ? "Output" : nil,
                device["coreaudio_device_srate"].map { String(describing: $0) + " Hz" },
                device["coreaudio_device_manufacturer"] as? String])
        }
    }
    for bt in report["SPBluetoothDataType"] ?? [] {
        if let radio = bt["controller_properties"] as? Fields {
            add("Bluetooth", "Bluetooth controller", [radio["controller_chipset"] as? String,
                (radio["controller_state"] as? String)?.replacingOccurrences(of: "attrib_", with: "").capitalized])
        }
        for group in bt["device_connected"] as? [Fields] ?? [] {
            for name in group.keys { add("Bluetooth", name, ["Connected"]) }
        }
    }
    func addBusChildren(_ parent: Fields, _ category: String, _ bus: String) {
        for child in parent["_items"] as? [Fields] ?? [] {
            add(category, child["_name"] as? String ?? category + " device",
                [child["manufacturer"] as? String ?? child["vendor_name_key"] as? String, bus])
            addBusChildren(child, category, bus)
        }
    }
    for (type, kind) in [("SPUSBDataType","USB"), ("SPThunderboltDataType","Thunderbolt"),
                         ("SPFireWireDataType","FireWire")] {
        for (i, bus) in (report[type] ?? []).enumerated() {
            let name = kind + " bus " + String(i+1)
            add(kind, name, [bus["host_controller"] as? String ?? bus["device_name_key"] as? String,
                 (bus["receptacle_1_tag"] as? Fields)?["current_speed_key"] as? String])
            addBusChildren(bus, kind, name)
        }
    }
    for (type, kind) in [("SPCameraDataType","Camera"), ("SPCardReaderDataType","Card reader"),
                         ("SPPCIDataType","PCI"), ("SPPrintersDataType","Printer")] {
        for device in report[type] ?? [] {
            let name = device["_name"] as? String ?? kind
            add(kind, name == "spcardreader" ? "Card reader" : name,
                [device["spcamera_model-id"] as? String ?? device["sppci_model"] as? String])
        }
    }
    return ["hardware": hardware, "graphics": graphics, "battery": battery]
}

func deviceInventory() -> Fields {
    var inventory = profile() ?? [:]
    inventory["ports"] = networkPorts()
    inventory["disks"] = diskList()
    return inventory
}
