import AppKit
import ApplicationServices

let args = CommandLine.arguments
let pid = pid_t(args[1])!
let action = args[2]
if action == "windows" {
    let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
    let frames = windows.filter {
        $0["kCGWindowOwnerPID"] as? Int32 == pid && $0["kCGWindowLayer"] as? Int == 0
    }.map { $0["kCGWindowBounds"]! }
    print(String(data: try JSONSerialization.data(withJSONObject: frames), encoding: .utf8)!)
    exit(0)
}
if action == "image" {
    guard let image = NSImage(pasteboard: .general) else { exit(1) }
    print(Int(image.size.width), Int(image.size.height))
    exit(0)
}
guard AXIsProcessTrusted() else { exit(77) }
let app = AXUIElementCreateApplication(pid)
func attr(_ item: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    AXUIElementCopyAttributeValue(item, name as CFString, &value)
    return value
}
func search(_ item: AXUIElement, _ role: String, _ title: String, _ depth: Int = 0) -> AXUIElement? {
    if depth > 18 { return nil }
    if attr(item, "AXRole") as? String == role && (title.isEmpty || attr(item, "AXTitle") as? String == title) { return item }
    for child in attr(item, "AXChildren") as? [AXUIElement] ?? [] {
        if let found = search(child, role, title, depth+1) { return found }
    }
    return nil
}
// Match only the synthetic filename or the stock host's notification
// prompt. Never press a permission button or emit arbitrary AX text.
if ["alert","openAlert","consent","finderFile"].contains(action) {
    let finder = action == "finderFile"
    let identity = finder ? "com.apple.finder" : "com.apple.notificationcenterui"
    guard let target = NSRunningApplication.runningApplications(withBundleIdentifier: identity).first else { exit(1) }
    func match(_ node: AXUIElement, depth: Int) -> Bool {
        if depth > 15 { return false }
        for key in ["AXValue","AXTitle","AXDescription"] {
            guard let label = attr(node,key) as? String else { continue }
            if action == "consent" {
                if label.contains("Electron") && label.localizedCaseInsensitiveContains("notifications") {return true}
            } else if label == "OD-native-landscape.svg" {
                if action == "openAlert" {
                    return AXUIElementPerformAction(node,"AXPress" as CFString) == .success
                }
                if !finder {return true}
                if attr(node,"AXSelected") as? Bool == true {return true}
                if let parent = attr(node,"AXParent") {return attr(parent as! AXUIElement,"AXSelected") as? Bool == true}
            }
        }
        for child in attr(node,"AXChildren") as? [AXUIElement] ?? [] {
            if match(child,depth:depth+1) {return true}
        }
        return false
    }
    exit(match(AXUIElementCreateApplication(target.processIdentifier),depth:0) ? 0 : 1)
}

if action == "manualAX" || action == "right" {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { exit(2) }
    if action == "manualAX" {
        guard AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success else { exit(77) }
        usleep(500000)
    } else {
        guard CGPreflightPostEventAccess() else { exit(77) }
        let point = CGPoint(x: Int(args[3])!, y: Int(args[4])!)
        for type: CGEventType in [.mouseMoved, .rightMouseDown, .rightMouseUp] {
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
                  let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .right)
                  else { exit(2) }
            event.post(tap: .cghidEventTap)
            usleep(100000)
        }
    }
} else if action == "savePanel" {
    // Chromium may present a separate NSSavePanel or attach a sheet.
    // Never send Return to an arbitrary focused control or overwrite prompt.
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { exit(2) }
    for window in attr(app,"AXWindows") as? [AXUIElement] ?? [] {
        let panel = search(window,"AXSheet","") ?? window
        for title in ["Save","存储","保存"] {
            guard let node = search(panel,"AXButton",title), attr(node,"AXEnabled") as? Bool == true else { continue }
            exit(AXUIElementPerformAction(node,"AXPress" as CFString) == .success ? 0 : 1)
        }
    }
    exit(1)
} else if action == "automation" {
    let target = NSAppleEventDescriptor(bundleIdentifier: "com.apple.systemevents")
    let result = AEDeterminePermissionToAutomateTarget(target.aeDesc, AEEventClass(typeWildCard), AEEventID(typeWildCard), false)
    if result != noErr { exit(1) }
} else if action == "path" {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { exit(2) }
    for down in [true,false] {
        let event = CGEvent(keyboardEventSource: nil, virtualKey: 5, keyDown: down)!
        event.flags = [.maskCommand,.maskShift]
        event.postToPid(pid)
    }
    usleep(650000)
    // Use a paste operation so long generated paths are not truncated
    // to the keyboard event's Unicode buffer.
    let pasteboard = NSPasteboard.general
    pasteboard.clearContents()
    guard pasteboard.setString(args[3], forType: .string),
          NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { exit(2) }
    for down in [true,false] {
        let event = CGEvent(keyboardEventSource: nil, virtualKey: 9, keyDown: down)!
        event.flags = .maskCommand
        event.postToPid(pid)
    }
    usleep(500000)
    pasteboard.clearContents()
} else if action == "key" {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { exit(2) }
    for down in [true,false] {
        let event = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(args[3])!, keyDown: down)!
        event.flags = args[4] == "cmd" ? .maskCommand : []
        event.postToPid(pid)
    }
} else if action == "dock" || action == "reopen" {
    guard let dock = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first,
          let tile = search(AXUIElementCreateApplication(dock.processIdentifier), "AXDockItem", "Electron") else { exit(78) }
    if action == "reopen" {
        guard AXUIElementPerformAction(tile, "AXPress" as CFString) == .success else { exit(1) }
    } else {
        guard CGPreflightScreenCaptureAccess(), let p = attr(tile, "AXPosition"), let s = attr(tile,"AXSize") else { exit(78) }
        var point = CGPoint.zero, size = CGSize.zero
        guard AXValueGetValue(p as! AXValue, .cgPoint, &point), AXValueGetValue(s as! AXValue, .cgSize, &size),
              size.width > 20, size.width < 180, size.height > 20, size.height < 180 else { exit(78) }
        print(Int(point.x),Int(point.y),Int(size.width),Int(size.height),separator:",")
    }
} else {
    var roots = [app]
    if args[3].hasPrefix("AXMenu"), let bar = attr(app, "AXMenuBar") {
        roots.insert(bar as! AXUIElement, at: 0)
    }
    if let focus = attr(app, "AXFocusedUIElement") {
        roots.insert(focus as! AXUIElement, at: 0)
    }
    var match: AXUIElement?
    for root in roots {
        if let node = search(root, args[3], args[4]) { match = node; break }
    }
    guard let node = match else { exit(1) }
    if action == "press" && AXUIElementPerformAction(node,"AXPress" as CFString) != .success { exit(1) }
}
