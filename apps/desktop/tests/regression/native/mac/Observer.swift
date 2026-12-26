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
} else if action == "savePanel" || action == "pressSave" {
    // Inspect a single panel at a time. Never mix fields from another window,
    // traverse the editor's web content or select an overwrite prompt.
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { exit(2) }
    func rect(_ node: AXUIElement) -> [Int] {
        var point = CGPoint.zero, size = CGSize.zero
        guard let p = attr(node,"AXPosition"), let s = attr(node,"AXSize"),
              AXValueGetValue(p as! AXValue,.cgPoint,&point), AXValueGetValue(s as! AXValue,.cgSize,&size),
              size.width > 0, size.height > 0 else { return [] }
        return [Int(point.x),Int(point.y),Int(size.width),Int(size.height)]
    }
    for window in attr(app,"AXWindows") as? [AXUIElement] ?? [] {
        let sheet = search(window,"AXSheet","")
        let panel = sheet ?? window
        var button: AXUIElement?
        var directory = "unknown", filename = "unknown"
        var controls = [[Int]]()
        func scan(_ node: AXUIElement, _ depth: Int) {
            guard depth < 14, let role = attr(node,"AXRole") as? String,
                  !["AXWebArea","AXOutline","AXTable","AXBrowser","AXList"].contains(role) else { return }
            let title = attr(node,"AXTitle") as? String ?? ""
            if role == "AXButton", ["Save","存储","保存"].contains(title) {
                button = node
                controls.append(rect(node))
            } else if role == "AXTextField", let value = attr(node,"AXValue") as? String,
                      value.range(of: #"^landscape( [0-9]+| \([0-9]+\))?(\.svg)?$"#, options: .regularExpression) != nil {
                filename = value
                controls.append(rect(node))
            } else if ["AXPopUpButton","AXMenuButton","AXPathControl"].contains(role) {
                let values = [title, attr(node,"AXValue") as? String ?? ""]
                let folder = (attr(node,"AXURL") as? URL)?.lastPathComponent
                if values.contains(args[3]) || folder == args[3] {
                    directory = args[3]
                    if role != "AXPathControl", values.contains(args[3]) { controls.append(rect(node)) }
                } else if directory == "unknown", let value = values.first(where: { ["Downloads","Desktop","Documents"].contains($0) }) {
                    directory = value
                }
            }
            for child in attr(node,"AXChildren") as? [AXUIElement] ?? [] { scan(child,depth+1) }
        }
        scan(panel,0)
        guard let save = button else { continue }
        let enabled = attr(save,"AXEnabled") as? Bool == true
        if action == "pressSave" {
            guard enabled, directory == args[3], filename != "unknown", filename == args[4],
                  NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { exit(1) }
            exit(AXUIElementPerformAction(save,"AXPress" as CFString) == .success ? 0 : 1)
        }
        let result: [String:Any] = ["directory":directory,"filename":filename,"enabled":enabled,
            "kind":sheet == nil ? "window" : "sheet", "bounds":rect(panel),"controls":controls,
            "capture":CGPreflightScreenCaptureAccess()]
        print(String(data:try JSONSerialization.data(withJSONObject:result),encoding:.utf8)!)
        exit(0)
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
