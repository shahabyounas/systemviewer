import Foundation

// Runs on its own serial queue only while AI Activity is visible. Ask nettop
// for totals. Collect established TCP endpoints separately for agent PIDs only.
func trafficTotals(_ data: Data, pids: Set<Int32>) -> [String: [UInt64]] {
    var totals: [String: [UInt64]] = [:]
    for line in String(decoding: data, as: UTF8.self).split(separator: "\n") {
        let fields = line.split(separator: ",", omittingEmptySubsequences: false)
        guard fields.count >= 3, let suffix = fields[0].split(separator: ".").last,
              let pid = Int32(suffix), pids.contains(pid),
              let received = UInt64(fields[1]), let sent = UInt64(fields[2]) else { continue }
        totals[String(pid)] = [received, sent]
    }
    return totals
}

private func loadedModels() -> [Fields]? {
    // Fixed loopback address only. No proxy, curl configuration or redirects.
    let arguments = ["-q", "--noproxy", "*", "--max-time", "0.65", "--max-filesize", "262144",
                     "--fail", "--silent", "http://127.0.0.1:11434/api/ps"]
    guard let data = output("/usr/bin/curl", arguments, timeout: 1),
          let json = try? JSONSerialization.jsonObject(with: data) as? Fields,
          let models = json["models"] as? [Fields] else { return nil }
    return models.compactMap { model -> Fields? in
        guard let name = (model["name"] ?? model["model"]) as? String else { return nil }
        var row: Fields = ["name": String(name.prefix(160))]
        row["size"] = model["size"] as? NSNumber
        row["local"] = ((model["size"] as? NSNumber)?.int64Value ?? 0) > 0 &&
            model["remote_model"] == nil && model["remote_host"] == nil &&
            !name.lowercased().contains("cloud") && name.count <= 160
        return row
    }
}

// Match both ends of a local connection in the UI. Never resolve host names,
// inspect packets or attempt to connect to peers.
func connectionList(_ bytes: Data, pids: Set<Int32>) -> [Fields] {
    var owner: Int32?
    var entries: [Fields] = []
    for line in String(decoding: bytes, as: UTF8.self).split(separator: "\n") {
        if line.first == "p" { owner = Int32(line.dropFirst()) }
        guard let pid = owner, pids.contains(pid), line.first == "n" else { continue }
        let pair = line.dropFirst().components(separatedBy: "->")
        guard pair.count == 2, pair.allSatisfy({ $0.contains(":") }) else { continue }
        entries.append(["pid":pid, "local":pair[0], "remote":pair[1]])
    }
    return entries
}

private func executable(_ pid: Int32) -> String? {
    var buffer = [CChar](repeating:0, count:4 * Int(MAXPATHLEN))
    let size = UInt32(buffer.count)
    guard proc_pidpath(pid, &buffer, size) > 0 else { return nil }
    return (String(cString:buffer) as NSString).abbreviatingWithTildeInPath
}

// Slow scans (lsof and the Ollama model list) run on their own queue and the
// sampler returns the latest finished result, so a slow scan never delays the
// main refresh. Each result says whether it is ready, pending or unavailable.
final class ActivitySampler {
    private let scans = DispatchQueue(label: "local.systemviewer.scans", qos: .utility)
    private let lock = NSLock()
    // Guarded by lock.
    private var sockets: [Fields]?
    private var socketStatus = "pending"
    private var socketTime = -Double.infinity
    private var socketBusy = false
    private var models: [Fields]?
    private var modelOwner: Int32?
    private var modelTime = -Double.infinity
    private var modelBusy = false

    private func scanSockets(_ monitored: Set<Int32>, now: Double) {
        lock.lock()
        let due = !socketBusy && now - socketTime >= 2
        if due { socketBusy = true }
        lock.unlock()
        guard due else { return }
        let ids = monitored.sorted().map(String.init).joined(separator: ",")
        let args = ["-nP", "-a", "-p", ids, "-iTCP", "-sTCP:ESTABLISHED", "-Fpn"]
        let timeout = min(3, 0.8 + 0.02 * Double(monitored.count))
        scans.async {
            // Exit status 1 only means some listed PIDs had no established TCP socket.
            let data = output("/usr/sbin/lsof", args, timeout: timeout, accept: [0, 1])
            let rows = data.map { connectionList($0, pids: monitored) }
            self.lock.lock()
            self.sockets = rows
            self.socketStatus = rows == nil ? "unavailable" : "ok"
            self.socketTime = ProcessInfo.processInfo.systemUptime
            self.socketBusy = false
            self.lock.unlock()
        }
    }

    private func refreshModels(_ pid: Int32, now: Double) {
        lock.lock()
        let due = !modelBusy && (pid != modelOwner || now - modelTime >= 5)
        if due { modelBusy = true }
        lock.unlock()
        guard due else { return }
        scans.async {
            let list = loadedModels()
            self.lock.lock()
            self.models = list
            self.modelOwner = pid
            self.modelTime = ProcessInfo.processInfo.systemUptime
            self.modelBusy = false
            self.lock.unlock()
        }
    }

    func read(_ pids: [Int32], ollama: Int32?, agents: [Int32]) -> Fields {
        let selected = Set(pids)
        let now = ProcessInfo.processInfo.systemUptime
        var result: Fields = [:]
        if !selected.isEmpty,
           let data = output("/usr/bin/nettop", ["-n", "-P", "-L", "1", "-x", "-J", "bytes_in,bytes_out"], timeout: 0.7) {
            result["traffic"] = trafficTotals(data, pids: selected)
        }
        let monitored = Set(agents.filter { $0 > 1 && selected.contains($0) })
        if !monitored.isEmpty {
            var paths: [String:String] = [:]
            for pid in monitored { paths[String(pid)] = executable(pid) }
            result["paths"] = paths
            scanSockets(monitored, now: now)
            lock.lock()
            if let rows = sockets {
                result["connections"] = rows.filter { monitored.contains(($0["pid"] as? Int32) ?? -1) }
            }
            result["connectionStatus"] = socketStatus
            lock.unlock()
        }
        if let pid = ollama, selected.contains(pid) {
            refreshModels(pid, now: now)
            lock.lock()
            if modelOwner == pid { result["models"] = models }
            lock.unlock()
        } else {
            lock.lock()
            if !modelBusy { modelOwner = nil; models = nil }
            lock.unlock()
        }
        return result
    }
}

// Lets the playground cancel a chat request. Requests are numbered on the main
// thread. Cancelling skips every request numbered so far and stops a running one.
final class ChatControl {
    private let lock = NSLock()
    private var issued = 0
    private var cancelledThrough = 0
    private var running: Process?

    func next() -> Int { lock.lock(); defer { lock.unlock() }; issued += 1; return issued }
    func allowed(_ ticket: Int) -> Bool { lock.lock(); defer { lock.unlock() }; return ticket > cancelledThrough }
    func started(_ ticket: Int, _ process: Process) {
        lock.lock(); defer { lock.unlock() }
        if ticket <= cancelledThrough { process.terminate() } else { running = process }
    }
    func finished() { lock.lock(); running = nil; lock.unlock() }
    func cancel() {
        lock.lock(); defer { lock.unlock() }
        cancelledThrough = issued
        if running?.isRunning == true { running?.terminate() }
        running = nil
    }
}

// Explicit playground requests only. The model must already be loaded locally.
// Keep user text out of process arguments. No tools, automatic downloads or
// redirections to third-party endpoints are offered.
func modelReply(_ request: [String:String], allowed: () -> Bool = { true },
                started: ((Process) -> Void)? = nil) -> String? {
    guard let model = request["model"], let note = request["note"], !note.isEmpty,
          note.utf8.count <= 1600, let role = request["role"], ["draft","review"].contains(role),
          loadedModels()?.contains(where: {
              $0["name"] as? String == model && $0["local"] as? Bool == true
          }) == true else { return nil }
    let review = role == "review"
    let instruction = review
        ? "Review the proposed answer against the request. Give the user a short improved answer. Never claim to have run tools."
        : "Propose a concise answer for a reviewer. You have no tools. Keep it under 80 words."
    var text = note
    if review {
        guard let draft = request["draft"], !draft.isEmpty else { return nil }
        text = "Request:\n" + note + "\nProposed answer:\n" + String(draft.prefix(2000))
    }
    let payload: Fields = ["model":model, "stream":false, "options":["num_predict":240],
        "messages":[["role":"system","content":instruction],["role":"user","content":text]]]
    guard let body = try? JSONSerialization.data(withJSONObject:payload), body.count <= 14000 else { return nil }
    let args = ["-q","--noproxy","*","--silent","--fail","--max-time","60","--max-filesize","262144",
                "-H","Content-Type: application/json","--data-binary","@-","http://127.0.0.1:11434/api/chat"]
    guard allowed(), let data = output("/usr/bin/curl",args,timeout:62,input:body,started:started),
          let object = try? JSONSerialization.jsonObject(with:data) as? Fields,
          let reply = object["message"] as? Fields, let result = reply["content"] as? String,
          !result.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else { return nil }
    return String(result.prefix(4000))
}
