import AppKit
import ApplicationServices

let args = CommandLine.arguments
let action = args[1]
let bundle = "/Applications/OpenDesign.app"
func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
func attr(_ e: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    AXUIElementCopyAttributeValue(e, key as CFString, &value)
    return value
}
func str(_ e: AXUIElement, _ key: String) -> String {
    attr(e, key) as? String ?? ""
}
func list(_ e: AXUIElement, _ key: String = "AXChildren") -> [AXUIElement] {
    attr(e, key) as? [AXUIElement] ?? []
}
func find(_ node: AXUIElement, _ depth: Int = 24, _ match: (AXUIElement) -> Bool) -> AXUIElement? {
    if match(node) { return node }
    if depth > 0 {
        for child in list(node) {
            if let result = find(child, depth - 1, match) { return result }
        }
    }
    return nil
}
func press(_ e: AXUIElement?) {
    guard let e = e, AXUIElementPerformAction(e, "AXPress" as CFString) == .success else { fail("AXPress failed") }
}
func key(_ code: CGKeyCode, _ flags: CGEventFlags = [], text: String = "") {
    for down in [true, false] {
        let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)!
        event.flags = flags
        if !text.isEmpty {
            let units = Array(text.utf16)
            event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        }
        event.post(tap: .cghidEventTap)
        usleep(40000)
    }
}
let appID = "io.open-design.desktop.next.test"
let running = NSWorkspace.shared.runningApplications.filter { !$0.isTerminated }
let apps = running.filter { $0.bundleIdentifier == appID }
let agents = running.filter {
    let id = $0.bundleIdentifier?.lowercased() ?? ""
    return id.contains("coreservicesuiagent") || id.contains("coreservices.uiagent") ||
        $0.executableURL?.lastPathComponent == "CoreServicesUIAgent"
}
if action == "stop" {
    for app in apps { app.forceTerminate() }
    exit(0)
}
if action == "inventory" {
    let rows = CGWindowListCopyWindowInfo(.optionAll, kCGNullWindowID) as? [[String: Any]] ?? []
    for row in rows {
        print("window", row["kCGWindowNumber"] ?? "-", row["kCGWindowOwnerPID"] ?? "-",
              row["kCGWindowOwnerName"] ?? "-", row["kCGWindowName"] ?? "-", row["kCGWindowIsOnscreen"] ?? false)
    }
    for item in running {
        print("process", item.processIdentifier, item.bundleIdentifier ?? "-", item.bundleURL?.path ?? "-", item.executableURL?.path ?? "-")
    }
    exit(0)
}
guard AXIsProcessTrusted() else { fail("Runner lacks Accessibility access") }
if action == "finderCopy" || action == "finderMove" {
    guard NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.apple.finder" else { fail("Finder is not active") }
    if action == "finderCopy" {
        key(8, .maskCommand)
        usleep(500000)
        let files = NSPasteboard.general.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]
        guard files?.count == 1, files?.first?.standardizedFileURL.path == args[2] else { fail("Unexpected Finder selection") }
    } else {
        key(9, [.maskCommand, .maskAlternate])
    }
    exit(0)
}
if ["gatekeeper", "inspect", "approve"].contains(action) {
    for agent in agents {
        let agentRoot = AXUIElementCreateApplication(agent.processIdentifier)
        AXUIElementSetMessagingTimeout(agentRoot, 1)
        if action == "inspect" { print("agent", agent.processIdentifier, agent.bundleIdentifier ?? "-") }
        for panel in list(agentRoot, "AXWindows") {
            var openButton: AXUIElement?
            var labels: [String] = []
            _ = find(panel, 12) { element in
                let role = str(element, "AXRole")
                let texts = ["AXTitle", "AXDescription", "AXValue"].map { str(element, $0) }.filter { !$0.isEmpty }
                labels.append(contentsOf: texts)
                if action == "inspect" { print(role, texts) }
                if role == "AXButton" && texts.contains(where: { ["Open", "打开"].contains($0) }) { openButton = element }
                return false
            }
            let message = labels.joined(separator: " ").lowercased()
            guard message.contains("opendesign") else { continue }
            if ["damaged", "cannot be opened", "can’t be opened", "contains malware", "已损坏", "无法打开"].contains(where: { message.contains($0) }) {
                fail("Gatekeeper rejected OpenDesign")
            }
            if let button = openButton {
                if action == "approve" { press(button) }
                print("Open")
                exit(0)
            }
        }
    }
    exit(0)
}
guard apps.count == 1, let app = apps.first else { exit(2) }
guard app.bundleURL?.path == bundle && app.executableURL?.path == bundle + "/Contents/MacOS/OpenDesign" else {
    fail((app.bundleURL?.path.contains("/AppTranslocation/") == true) ? "AppTranslocation detected" : "Unexpected installed bundle or executable path")
}
let pid = app.processIdentifier
let root = AXUIElementCreateApplication(pid)
// Launch Services can publish the process before it services AX requests.
// Return to polling the system prompt instead of blocking behind that process.
if action == "pid" {
    guard app.isFinishedLaunching else { exit(2) }
    AXUIElementSetMessagingTimeout(root, 1)
}
AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue)
guard let window = list(root, "AXWindows").first else { exit(2) }
func has(_ text: String) -> Bool {
    find(window) { node in
        ["AXValue","AXTitle","AXDescription"].contains { str(node, $0).contains(text) }
    } != nil
}
switch action {
case "pid": print(pid)
case "menu", "setting":
    app.activate(options: [])
    usleep(200000)
    guard let bar = attr(root, "AXMenuBar") else { fail("Missing menu bar") }
    let items = list(bar as! AXUIElement)
    guard let top = items.first(where: { str($0, "AXTitle") == args[2] }) else { fail("Missing menu") }
    press(top)
    usleep(250000)
    var parent = top
    if ["Automatically check for updates", "Automatically check for updates at startup"].contains(args[3]) {
        guard let options = find(top, 2, { str($0, "AXTitle") == "Desktop Options" }) else { fail("Missing Desktop Options") }
        AXUIElementPerformAction(options, "AXShowMenu" as CFString)
        usleep(300000)
        parent = options
    }
    guard let entry = find(parent, 2, { str($0, "AXTitle") == args[3] }) else { fail("Missing menu item") }
    if action == "setting" {
        print(str(entry, "AXMenuItemMarkChar").isEmpty ? "off" : "on")
        key(53)
        key(53)
    } else { press(entry) }
case "has": if !has(args[2]) { exit(2) }
case "button":
    press(find(window) { str($0, "AXRole") == "AXButton" && str($0, "AXTitle") == args[2] })
case "focusCreate":
    // The OCR driver supplies the center of the visible Create placeholder.
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
          let x = Double(args[2]), let y = Double(args[3]), x > 0, x < 1, y > 0, y < 1 else { exit(2) }
    let screen = CGDisplayBounds(CGMainDisplayID())
    let point = CGPoint(x: screen.width * x, y: screen.height * y)
    for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
        CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
        usleep(80000)
    }
case "quit", "reload":
    app.activate(options: [])
    usleep(200000)
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { fail("App not active") }
    key(action == "quit" ? 12 : 15, .maskCommand)
case "escape": key(53)
case "close": key(13, .maskCommand)
case "capture":
    let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    guard let w = windows.first(where: { ($0["kCGWindowOwnerPID"] as? Int32) == pid && ($0["kCGWindowLayer"] as? Int) == 0 }),
          let id = w["kCGWindowNumber"] as? Int else { fail("No visible app window") }
    print(id)
case "input", "clear", "value":
    guard let field = find(window, 40, { node in
        let role = str(node, "AXRole")
        let hint = ["AXDescription","AXPlaceholderValue","AXTitle"].map { str(node,$0) }.joined().lowercased()
        return (role == "AXTextArea" || (role == "AXTextField" && hint.contains("creat"))) &&
            !hint.contains("search") && str(node, "AXSubrole") != "AXSecureTextField"
    }) else { exit(2) }
    app.activate(options: [])
    guard AXUIElementSetAttributeValue(field, "AXFocused" as CFString, kCFBooleanTrue) == .success else { fail("Cannot focus Create") }
    usleep(250000)
    guard attr(field, "AXFocused") as? Bool == true else { fail("Create did not receive focus") }
    // A contenteditable can expose a line break or a rotating hint as AXValue.
    // Compare only selectable text from this focused field, never the page.
    func selection() -> String {
        let board = NSPasteboard.general
        board.clearContents()
        key(0, .maskCommand)
        key(8, .maskCommand)
        usleep(300000)
        let text = board.string(forType: .string) ?? ""
        board.clearContents()
        return text
    }
    let text = selection()
    if action == "value" {
        key(124)
        if text == args[2] { exit(0) }
        FileHandle.standardError.write(Data("Create selection length: \(text.utf16.count)\n".utf8))
        exit(2)
    }
    if action == "input" {
        guard text.isEmpty else { fail("Expected empty Create") }
        for c in args[2] { key(0, text: String(c)) }
    } else {
        guard text == args[2] else { fail("Unexpected editor text") }
        key(51)
    }
default: fail("Unknown action")
}
