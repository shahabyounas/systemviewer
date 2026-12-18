import AppKit
import WebKit

// Answers requests from the dashboard. The app window and a browser tab on this
// Mac share one service, so they also share samples and caches.
final class Service {
    private let queue = DispatchQueue(label: "local.systemviewer.sampling", qos: .utility)
    private let inventoryQueue = DispatchQueue(label: "local.systemviewer.inventory", qos: .utility)
    private let activityQueue = DispatchQueue(label: "local.systemviewer.activity", qos: .utility)
    private let modelQueue = DispatchQueue(label:"local.systemviewer.playground", qos:.userInitiated)
    private let activity = ActivitySampler()
    private let chat = ChatControl()
    private var icons = [String: String]()
    // Guarded by `queue`. Clients that ask within half a second share a sample,
    // and a client starting up does not reset readings another client relies on.
    private var lastSample: (time: Double, reply: [String: Any])?

    private func icon(_ pid: Int32) -> String? {
        var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        let size = UInt32(path.count)
        let readPath = proc_pidpath(pid, &path, size) > 0
        let executable = readPath ? String(cString: path) : ""
        let bundle: String
        let image: NSImage
        if let end = executable.range(of: ".app/") {
            bundle = String(executable[..<end.upperBound].dropLast())
            if let cached = icons[bundle] { return cached }
            image = NSWorkspace.shared.icon(forFile: bundle)
        } else {
            // macOS sometimes runs the main executable from a signed clone.
            guard let app = NSRunningApplication(processIdentifier: pid),
                  let url = app.bundleURL, let icon = app.icon else { return nil }
            bundle = url.path
            if let cached = icons[bundle] { return cached }
            image = icon
        }
        let sizePx = 56
        guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: sizePx,
            pixelsHigh: sizePx, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
            isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
            let context = NSGraphicsContext(bitmapImageRep: bitmap) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.imageInterpolation = .high
        image.draw(in: NSRect(x: 0, y: 0, width: sizePx, height: sizePx))
        NSGraphicsContext.restoreGraphicsState()
        guard let data = bitmap.representation(using: .png, properties: [:]) else { return nil }
        let url = "data:image/png;base64," + data.base64EncodedString()
        if icons.count >= 256 { icons.removeAll() }
        icons[bundle] = url
        return url
    }

    // Call on the main thread. `reply` is called once, on the main thread.
    func handle(_ body: Any, reply: @escaping (Any?, String?) -> Void) {
        if let command = body as? String, command == "sample" || command == "start" {
            queue.async {
                let now = ProcessInfo.processInfo.systemUptime
                if let last = self.lastSample, now - last.time < 0.5 {
                    return DispatchQueue.main.async { reply(last.reply, nil) }
                }
                let reset = command == "start" && (self.lastSample.map { now - $0.time > 10 } ?? true)
                let data = sv_sample(reset)
                let json = String(cString: data)
                sv_free(data)
                // Use the state reported by macOS instead of estimating temperature.
                let thermal: String
                switch ProcessInfo.processInfo.thermalState {
                case .nominal: thermal = "Nominal"
                case .fair: thermal = "Fair"
                case .serious: thermal = "Serious"
                case .critical: thermal = "Critical"
                @unknown default: thermal = "Unknown"
                }
                let devices = deviceSnapshot()
                let result: [String: Any] = ["sample": json, "thermal": thermal, "devices": devices]
                self.lastSample = (now, result)
                DispatchQueue.main.async { reply(result, nil) }
            }
        } else if let request = body as? [String:String], request["cancel"] == "model" {
            chat.cancel()
            reply(true, nil)
        } else if let request = body as? [String:String], request["model"] != nil {
            let ticket = chat.next()
            modelQueue.async {
                let response = modelReply(request, allowed: { self.chat.allowed(ticket) },
                                          started: { self.chat.started(ticket, $0) })
                self.chat.finished()
                DispatchQueue.main.async { reply(response, response == nil ? "No local model response" : nil) }
            }
        } else if let request = body as? [String: [Int32]], let pids = request["activity"] {
            activityQueue.async {
                let result = self.activity.read(pids, ollama: request["ollama"]?.first, agents: request["agents"] ?? [])
                DispatchQueue.main.async { reply(result, nil) }
            }
        } else if body as? String == "inventory" {
            inventoryQueue.async {
                let inventory = deviceInventory()
                DispatchQueue.main.async { reply(inventory, nil) }
            }
        } else if body as? String == "system-info" {
            let url = URL(fileURLWithPath: "/System/Applications/Utilities/System Information.app")
            reply(NSWorkspace.shared.open(url), nil)
        } else if let pids = body as? [Int32] {
            var result = [String: String]()
            for pid in pids.prefix(128) { result[String(pid)] = icon(pid) }
            reply(result, nil)
        } else {
            reply(nil, "Invalid request")
        }
    }
}

// The app window's connection to the service. Only the window can open the browser.
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    private let service: Service
    private let browser: () -> Void
    init(_ service: Service, browser: @escaping () -> Void) {
        self.service = service
        self.browser = browser
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame else { return reply(nil, "Invalid frame") }
        if message.body as? String == "browser" {
            browser()
            return reply(true, nil)
        }
        service.handle(message.body, reply: reply)
    }
}

final class ViewerWindow: NSWindow {
    override func sendEvent(_ event: NSEvent) {
        // Drag from the brand, leaving the center navigation interactive.
        let p = event.locationInWindow
        if event.type == .leftMouseDown && p.y > frame.height - 62 &&
            p.x > 86 && p.x < 285 {
            if event.clickCount == 2 { performZoom(nil) } else { performDrag(with: event) }
            return
        }
        super.sendEvent(event)
    }

    func addControls(to view: NSView) {
        let controls: [(NSWindow.ButtonType, Selector)] = [
            (.closeButton, #selector(performClose(_:))),
            (.miniaturizeButton, #selector(performMiniaturize(_:))),
            (.zoomButton, #selector(toggleFullScreen(_:)))
        ]
        for (i, item) in controls.enumerated() {
            standardWindowButton(item.0)?.isHidden = true
            guard let button = NSWindow.standardWindowButton(item.0, for: styleMask) else { continue }
            button.target = self
            button.action = item.1
            button.setFrameOrigin(NSPoint(x: 19 + 20 * CGFloat(i), y: view.bounds.height - 32 - button.frame.height / 2))
            button.autoresizingMask = [.minYMargin, .maxXMargin]
            view.addSubview(button)
        }
    }
}

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, NSMenuItemValidation {
    private var window: ViewerWindow?
    private let service = Service()
    private lazy var server = WebServer(root: page.deletingLastPathComponent()) { [service] body, reply in
        service.handle(body, reply: reply)
    }
    private let arguments = CommandLine.arguments
    private let page = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "ui")!

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let main = menu.addItem(withTitle: "System Viewer", action: nil, keyEquivalent: "")
        main.submenu = NSMenu()
        main.submenu?.addItem(withTitle: "Hide System Viewer", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        main.submenu?.addItem(withTitle: "Quit System Viewer", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = menu.addItem(withTitle: "Edit", action: nil, keyEquivalent: "")
        edit.submenu = NSMenu(title: "Edit")
        for (name, selector, key) in [("Cut", "cut:", "x"), ("Copy", "copy:", "c"),
                                     ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] {
            edit.submenu?.addItem(withTitle: name, action: Selector(selector), keyEquivalent: key)
        }
        let windows = menu.addItem(withTitle: "Window", action: nil, keyEquivalent: "")
        windows.submenu = NSMenu(title: "Window")
        windows.submenu?.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.submenu?.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let browserItem = main.submenu?.insertItem(withTitle: "Open in Browser", action: #selector(openInBrowser),
                                                   keyEquivalent: "b", at: 0)
        browserItem?.target = self
        let stopItem = main.submenu?.insertItem(withTitle: "Stop Browser Access", action: #selector(stopBrowser),
                                                keyEquivalent: "", at: 1)
        stopItem?.target = self
        main.submenu?.insertItem(.separator(), at: 2)
        NSApp.mainMenu = menu

        // --browser runs without a window and opens the dashboard in the default browser.
        // --no-open only prints the address.
        if arguments.contains("--browser") {
            openInBrowser()
            return
        }
        makeWindow()
    }

    private func makeWindow() {

        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1200, height: 880)
        let size = NSSize(width: min(1160, screen.width - 28), height: min(856, screen.height - 20))
        let window = ViewerWindow(contentRect: NSRect(origin: .zero, size: size),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = "System Viewer"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.appearance = NSAppearance(named: .aqua)
        window.minSize = NSSize(width: 820, height: 640)
        window.isReleasedWhenClosed = false
        window.center()
        window.setFrameAutosaveName("SystemViewerMain")

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(Bridge(service) { [weak self] in self?.openInBrowser() },
                                                             contentWorld: .page, name: "viewer")
        let root = window.contentView!
        let web = WKWebView(frame: root.bounds, configuration: config)
        web.navigationDelegate = self
        web.autoresizingMask = [.height, .width]
        root.addSubview(web)
        window.addControls(to: root)
        web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        window.makeKeyAndOrderFront(nil)
        self.window = window
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc func openInBrowser() {
        server.start { [weak self] url in
            guard let self = self else { return }
            guard let url = url else {
                let alert = NSAlert()
                alert.messageText = "Could not start browser access"
                alert.informativeText = "No local port was available. Quit other copies of System Viewer and try again."
                alert.runModal()
                if self.window == nil { NSApp.terminate(nil) }
                return
            }
            // The key travels in the fragment, which browsers never send to a server.
            print("System Viewer is available at \(url.absoluteString)")
            fflush(stdout)
            if !self.arguments.contains("--no-open") { NSWorkspace.shared.open(url) }
        }
    }

    @objc func stopBrowser() {
        server.stop()
        if window == nil { NSApp.terminate(nil) }
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        item.action == #selector(stopBrowser) ? server.isRunning : true
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if let window = window { window.makeKeyAndOrderFront(nil) } else { makeWindow() }
        return true
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url == page ? .allow : .cancel)
    }

    // Keep serving the browser after the window closes. Quit from the Dock or menu.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { !server.isRunning }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
