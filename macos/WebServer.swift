import Foundation
import Network
import Security

// Serves the dashboard to a browser on this Mac only. The listener binds to
// 127.0.0.1, accepts only local connections and answers API calls only when
// they carry the per-launch key, come from its own page and name its own host.
// That blocks other computers, other websites and DNS rebinding.

struct HTTPRequest {
    let method: String
    let path: String
    let headers: [String: String]
    let body: Data
}

enum HTTPError: Error { case malformed, tooLarge }

enum HTTPParser {
    static let maxHead = 16_384
    static let maxBody = 65_536

    // Returns nil while the request is incomplete.
    static func parse(_ data: Data) throws -> HTTPRequest? {
        let bytes = [UInt8](data)
        guard let end = find([13, 10, 13, 10], in: bytes) else {
            if bytes.count > maxHead { throw HTTPError.tooLarge }
            return nil
        }
        guard end <= maxHead, let head = String(bytes: bytes[..<end], encoding: .utf8) else { throw HTTPError.malformed }
        var lines = head.components(separatedBy: "\r\n")
        let start = lines.removeFirst().split(separator: " ", omittingEmptySubsequences: false)
        guard start.count == 3, start[2] == "HTTP/1.1" || start[2] == "HTTP/1.0",
              start[1].hasPrefix("/") else { throw HTTPError.malformed }
        var headers: [String: String] = [:]
        for line in lines {
            guard let colon = line.firstIndex(of: ":") else { throw HTTPError.malformed }
            let name = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
            let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            guard !name.isEmpty, name.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" }) else { throw HTTPError.malformed }
            // Repeated security-relevant headers are ambiguous. Refuse them.
            if headers[name] != nil && ["host", "origin", "content-length", "x-viewer-token"].contains(name) {
                throw HTTPError.malformed
            }
            headers[name] = value
        }
        if headers["transfer-encoding"] != nil { throw HTTPError.malformed }
        guard let length = Int(headers["content-length"] ?? "0"), length >= 0 else { throw HTTPError.malformed }
        if length > maxBody { throw HTTPError.tooLarge }
        let bodyStart = end + 4
        guard bytes.count - bodyStart >= length else { return nil }
        return HTTPRequest(method: String(start[0]), path: String(start[1]), headers: headers,
                           body: Data(bytes[bodyStart..<(bodyStart + length)]))
    }

    private static func find(_ needle: [UInt8], in bytes: [UInt8]) -> Int? {
        guard bytes.count >= needle.count else { return nil }
        for i in 0...(bytes.count - needle.count) where bytes[i] == needle[0] {
            if Array(bytes[i..<(i + needle.count)]) == needle { return i }
        }
        return nil
    }
}

// Decides whether a request may proceed. Kept separate so it can be tested.
struct Gate {
    let port: UInt16
    let token: String

    var origins: Set<String> { ["http://127.0.0.1:\(port)", "http://localhost:\(port)"] }

    func refuse(_ request: HTTPRequest) -> (Int, String)? {
        guard let host = request.headers["host"], ["127.0.0.1:\(port)", "localhost:\(port)"].contains(host) else {
            return (421, "This address is not served here.")
        }
        if request.method == "GET" || request.method == "HEAD" { return nil }
        guard request.method == "POST", request.path == "/api" else { return (405, "Method not allowed.") }
        if let origin = request.headers["origin"], !origins.contains(origin) {
            return (403, "Requests from other websites are refused.")
        }
        if let site = request.headers["sec-fetch-site"], site != "same-origin" {
            return (403, "Requests from other websites are refused.")
        }
        guard request.headers["content-type"]?.lowercased().hasPrefix("application/json") == true else {
            return (415, "Expected JSON.")
        }
        guard let given = request.headers["x-viewer-token"], Gate.same(given, token) else {
            return (401, "This browser session has expired. Choose Open in Browser in System Viewer again.")
        }
        return nil
    }

    static func same(_ a: String, _ b: String) -> Bool {
        let x = Array(a.utf8), y = Array(b.utf8)
        guard x.count == y.count else { return false }
        var difference: UInt8 = 0
        for i in 0..<x.count { difference |= x[i] ^ y[i] }
        return difference == 0
    }

    static func newToken() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        if SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) != errSecSuccess {
            for i in 0..<bytes.count { bytes[i] = UInt8.random(in: 0...255) }
        }
        return bytes.map { String(format: "%02x", $0) }.joined()
    }
}

// JSON cannot carry NaN or infinity. Replace them, and anything unknown, with null.
func jsonSafe(_ value: Any?) -> Any {
    guard let value = value else { return NSNull() }
    if value is NSNull || value is String { return value }
    if let number = value as? NSNumber {
        return CFNumberIsFloatType(number) && !number.doubleValue.isFinite ? NSNull() : number
    }
    if let list = value as? [Any] { return list.map { jsonSafe($0) } }
    if let map = value as? [String: Any] { return map.mapValues { jsonSafe($0) } }
    return NSNull()
}

final class WebServer {
    typealias Handler = (Any, @escaping (Any?, String?) -> Void) -> Void

    let token = Gate.newToken()
    private(set) var port: UInt16 = 0
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "local.systemviewer.web", qos: .userInitiated)
    private let root: URL
    private let files: Set<String>
    private let handle: Handler

    var isRunning: Bool { port != 0 }
    var address: URL? { port == 0 ? nil : URL(string: "http://127.0.0.1:\(port)/#token=\(token)") }

    init(root: URL, handle: @escaping Handler) {
        self.root = root
        self.handle = handle
        // Only files that ship in the bundle's ui folder can be requested.
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        files = Set(names.filter { name in
            var folder: ObjCBool = false
            return !name.hasPrefix(".") && FileManager.default.fileExists(atPath: root.appendingPathComponent(name).path,
                                                                          isDirectory: &folder) && !folder.boolValue
        })
    }

    // Tries a fixed port first so a bookmark keeps working, then any free port.
    func start(_ done: @escaping (URL?) -> Void) {
        if isRunning { return done(address) }
        attempt(Array(47811...47815) + [0], done)
    }

    func stop() {
        listener?.cancel()
        listener = nil
        port = 0
    }

    private func attempt(_ ports: [UInt16], _ done: @escaping (URL?) -> Void) {
        guard let next = ports.first else { return DispatchQueue.main.async { done(nil) } }
        let parameters = NWParameters.tcp
        parameters.acceptLocalOnly = true
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: next) ?? .any)
        guard let listener = try? NWListener(using: parameters) else { return attempt(Array(ports.dropFirst()), done) }
        listener.newConnectionHandler = { [weak self] connection in self?.serve(connection) }
        listener.stateUpdateHandler = { [weak self] state in
            guard let self = self else { return }
            switch state {
            case .ready:
                self.port = listener.port?.rawValue ?? 0
                self.listener = listener
                DispatchQueue.main.async { done(self.address) }
            case .failed:
                listener.cancel()
                self.attempt(Array(ports.dropFirst()), done)
            default: break
            }
        }
        listener.start(queue: queue)
    }

    private func serve(_ connection: NWConnection) {
        connection.start(queue: queue)
        let timeout = DispatchWorkItem { connection.cancel() }
        queue.asyncAfter(deadline: .now() + 15, execute: timeout)
        var buffer = Data()
        func read() {
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, complete, error in
                guard let self = self else { return connection.cancel() }
                if let data = data { buffer.append(data) }
                do {
                    if let request = try HTTPParser.parse(buffer) {
                        timeout.cancel()
                        return self.respond(request, connection)
                    }
                } catch HTTPError.tooLarge {
                    return self.send(connection, 413, text: "Request too large.")
                } catch {
                    return self.send(connection, 400, text: "Bad request.")
                }
                if complete || error != nil { return connection.cancel() }
                read()
            }
        }
        read()
    }

    private func respond(_ request: HTTPRequest, _ connection: NWConnection) {
        let gate = Gate(port: port, token: token)
        if let (status, message) = gate.refuse(request) {
            return request.path == "/api" ? sendJSON(connection, status, ["error": message])
                                          : send(connection, status, text: message)
        }
        if request.method == "POST" {
            guard let object = try? JSONSerialization.jsonObject(with: request.body) as? [String: Any],
                  let body = object["body"] else { return sendJSON(connection, 400, ["error": "Bad request."]) }
            DispatchQueue.main.async {
                var answered = false
                self.handle(body) { result, error in
                    guard !answered else { return }
                    answered = true
                    let payload: [String: Any] = error.map { ["error": $0] } ?? ["result": jsonSafe(result)]
                    self.queue.async { self.sendJSON(connection, 200, payload) }
                }
            }
            return
        }
        let path = String(request.path.split(separator: "?", maxSplits: 1).first ?? "/")
        let name = path == "/" ? "index.html" : String(path.dropFirst())
        guard files.contains(name), let data = try? Data(contentsOf: root.appendingPathComponent(name)) else {
            return send(connection, 404, text: "Not found.")
        }
        let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8",
                     "css": "text/css; charset=utf-8", "svg": "image/svg+xml", "png": "image/png", "json": "application/json"]
        let type = types[(name as NSString).pathExtension.lowercased()] ?? "application/octet-stream"
        send(connection, 200, type: type, body: request.method == "HEAD" ? Data() : data, length: data.count)
    }

    private func sendJSON(_ connection: NWConnection, _ status: Int, _ object: [String: Any]) {
        let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data(#"{"error":"Could not encode the reply."}"#.utf8)
        send(connection, status, type: "application/json", body: data)
    }

    private func send(_ connection: NWConnection, _ status: Int, text: String) {
        send(connection, status, type: "text/plain; charset=utf-8", body: Data(text.utf8))
    }

    private func send(_ connection: NWConnection, _ status: Int, type: String, body: Data, length: Int? = nil) {
        let reasons = [200: "OK", 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found",
                       405: "Method Not Allowed", 413: "Payload Too Large", 415: "Unsupported Media Type",
                       421: "Misdirected Request"]
        let headers = [
            "HTTP/1.1 \(status) \(reasons[status] ?? "Error")",
            "Content-Type: \(type)",
            "Content-Length: \(length ?? body.count)",
            "Cache-Control: no-store",
            "Connection: close",
            "X-Content-Type-Options: nosniff",
            "X-Frame-Options: DENY",
            "Referrer-Policy: no-referrer",
            "Cross-Origin-Opener-Policy: same-origin",
            "Cross-Origin-Resource-Policy: same-origin",
            "Content-Security-Policy: default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
                "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        ]
        var data = Data((headers.joined(separator: "\r\n") + "\r\n\r\n").utf8)
        data.append(body)
        connection.send(content: data, completion: .contentProcessed { _ in connection.cancel() })
    }
}
