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
guard AXIsProcessTrusted() else { fail("Runner lacks Accessibility access") }
if action == "gatekeeper" {
    for agent in NSWorkspace.shared.runningApplications where agent.bundleIdentifier == "com.apple.CoreServicesUIAgent" {
        for panel in list(AXUIElementCreateApplication(agent.processIdentifier), "AXWindows") {
            if find(panel, 8, { str($0, "AXValue").contains("OpenDesign") }) != nil,
               let button = find(panel, 8, { str($0, "AXRole") == "AXButton" && str($0, "AXTitle") == "Open" }) {
                press(button)
                exit(0)
            }
        }
    }
    exit(0)
}
let apps = NSWorkspace.shared.runningApplications.filter { $0.bundleURL?.path == bundle && !$0.isTerminated }
guard apps.count == 1, let app = apps.first else { exit(2) }
let pid = app.processIdentifier
let root = AXUIElementCreateApplication(pid)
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
    if args[3] == "Automatically check for updates" {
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
