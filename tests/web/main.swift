import Foundation

// Checks the browser server's request parsing and access rules without opening a port.
func request(_ text: String) -> HTTPRequest? { try? HTTPParser.parse(Data(text.utf8)) }
func raw(_ lines: [String], body: String = "") -> String { lines.joined(separator: "\r\n") + "\r\n\r\n" + body }

let token = String(repeating: "ab", count: 32)
let gate = Gate(port: 47811, token: token)
let body = #"{"body":"sample"}"#
func api(_ extra: [String], host: String = "127.0.0.1:47811") -> HTTPRequest {
    request(raw(["POST /api HTTP/1.1", "Host: \(host)", "Content-Type: application/json",
                 "Content-Length: \(body.utf8.count)"] + extra, body: body))!
}

// Parsing
precondition(request("GET / HTTP/1.1\r\nHost: 127.0.0.1:47811\r\n") == nil, "incomplete head waits")
precondition(request(raw(["POST /api HTTP/1.1", "Host: x", "Content-Length: 10"], body: "abc")) == nil, "incomplete body waits")
precondition((try? HTTPParser.parse(Data(raw(["GET / HTTP/1.1", "Host: a", "Host: b"]).utf8))) == nil, "duplicate Host refused")
precondition((try? HTTPParser.parse(Data(raw(["POST /api HTTP/1.1", "Transfer-Encoding: chunked"]).utf8))) == nil, "chunked refused")
precondition((try? HTTPParser.parse(Data(raw(["GET ../etc HTTP/1.1"]).utf8))) == nil, "path must start with /")
do { _ = try HTTPParser.parse(Data(raw(["POST /api HTTP/1.1", "Content-Length: 999999"]).utf8)); preconditionFailure() }
catch HTTPError.tooLarge {} catch { preconditionFailure("large body should be too large") }
precondition(api([]).body == Data(body.utf8))

// Access rules
precondition(gate.refuse(request(raw(["GET / HTTP/1.1", "Host: 127.0.0.1:47811"]))!) == nil, "page loads")
precondition(gate.refuse(request(raw(["GET / HTTP/1.1", "Host: evil.example:47811"]))!)?.0 == 421, "DNS rebinding refused")
precondition(gate.refuse(api(["X-Viewer-Token: \(token)"])) == nil, "valid API call allowed")
precondition(gate.refuse(api(["X-Viewer-Token: \(token)", "Origin: http://127.0.0.1:47811", "Sec-Fetch-Site: same-origin"])) == nil)
precondition(gate.refuse(api([]))?.0 == 401, "missing key refused")
precondition(gate.refuse(api(["X-Viewer-Token: " + String(repeating: "cd", count: 32)]))?.0 == 401, "wrong key refused")
precondition(gate.refuse(api(["X-Viewer-Token: \(token)", "Origin: https://evil.example"]))?.0 == 403, "other site refused")
precondition(gate.refuse(api(["X-Viewer-Token: \(token)", "Sec-Fetch-Site: cross-site"]))?.0 == 403, "cross-site refused")
precondition(gate.refuse(api(["X-Viewer-Token: \(token)"], host: "localhost:9999"))?.0 == 421, "wrong port refused")
let form = request(raw(["POST /api HTTP/1.1", "Host: 127.0.0.1:47811", "Content-Type: text/plain",
                        "X-Viewer-Token: \(token)", "Content-Length: \(body.utf8.count)"], body: body))!
precondition(gate.refuse(form)?.0 == 415, "simple cross-site form posts refused")
precondition(Gate.newToken().count == 64 && Gate.newToken() != Gate.newToken())

// JSON safety
let safe = jsonSafe(["a": Double.nan, "b": [1, Double.infinity, "x"], "c": true] as [String: Any])
precondition(JSONSerialization.isValidJSONObject(safe))
print("Verified browser request parsing, access rules and JSON safety.")
