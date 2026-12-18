import Foundation

// Substitute the process runner. This test never contacts a server or starts a model.
typealias Fields = [String:Any]
var prompts = 0
func output(_ executable: String, _ arguments:[String], timeout:Double=8, input:Data?=nil,
            accept: Set<Int32> = [0], started: ((Process) -> Void)? = nil) -> Data? {
    precondition(executable == "/usr/bin/curl" && arguments.prefix(3) == ["-q","--noproxy","*"])
    if arguments.last == "http://127.0.0.1:11434/api/ps" {
        return Data(#"{"models":[{"name":"local","size":500},{"name":"online:cloud","size":1240},{"name":"forward","size":25,"remote_host":"example.invalid"}]}"#.utf8)
    }
    precondition(arguments.last == "http://127.0.0.1:11434/api/chat")
    let payload = try! JSONSerialization.jsonObject(with: input!) as! Fields
    let messages = payload["messages"] as! [Fields]
    precondition(messages.count == 2 && payload["model"] as? String == "local" && payload["tools"] == nil)
    precondition(!arguments.contains("Test prompt"))
    prompts += 1
    return Data(#"{"message":{"role":"assistant","content":"Response"}}"#.utf8)
}
for model in ["unknown","online:cloud","forward"] {
    precondition(modelReply(["model":model,"role":"draft","note":"Test prompt"]) == nil)
}
precondition(modelReply(["model":"local","role":"draft","note":"Test prompt"]) == "Response")
precondition(modelReply(["model":"local","role":"review","note":"Test prompt","draft":"Response"]) == "Response")
precondition(prompts == 2)
// A cancelled request never reaches the model.
precondition(modelReply(["model":"local","role":"draft","note":"Test prompt"], allowed: { false }) == nil)
precondition(prompts == 2)
let control = ChatControl()
let first = control.next()
precondition(control.allowed(first))
control.cancel()
precondition(!control.allowed(first) && control.allowed(control.next()))
let data = Data("p11\nf7\nn127.0.0.1:12->127.0.0.1:13\np23\nf3\nn[::1]:13->[::1]:14\np20\nn192.0.2.1:75->192.0.2.2:553\n".utf8)
let rows = connectionList(data,pids:[11,23])
precondition(rows.count == 2 && rows[1]["remote"] as? String == "[::1]:14")
print("Verified TCP filtering and local model selection using test fixtures.")
