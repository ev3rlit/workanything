// Test-only macOS input boundary. Never request permission or edit preferences.
import AppKit
import Carbon.HIToolbox
import ApplicationServices

func property(_ source: TISInputSource, _ name: CFString) -> AnyObject? {
    guard let value = TISGetInputSourceProperty(source, name) else { return nil }
    return Unmanaged<AnyObject>.fromOpaque(value).takeUnretainedValue()
}
func describe(_ source: TISInputSource) -> [String: Any] {
    return [
        "id": property(source, kTISPropertyInputSourceID) as? String ?? "",
        "name": property(source, kTISPropertyLocalizedName) as? String ?? "",
        "category": property(source, kTISPropertyInputSourceCategory) as? String ?? "",
        "enabled": property(source, kTISPropertyInputSourceIsEnabled) as? Bool ?? false,
        "selected": property(source, kTISPropertyInputSourceIsSelected) as? Bool ?? false,
    ]
}
func enabledSources() -> [TISInputSource] {
    let filter = [kTISPropertyInputSourceIsEnabled as String: true] as CFDictionary
    let sources = TISCreateInputSourceList(filter, false).takeRetainedValue()
    return (0..<CFArrayGetCount(sources)).map { index in
        Unmanaged<TISInputSource>.fromOpaque(CFArrayGetValueAtIndex(sources, index)!).takeUnretainedValue()
    }
}
func emit(_ result: [String: Any]) throws {
    let bytes = try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])
    print(String(data: bytes, encoding: .utf8)!)
}
struct Failure: Error { let message: String }
struct OwnedFixture: Decodable {
    let namespace: String
    let pid: Int32
    let executable: String
    let profile: String
    let title: String
    let fieldLabel: String
}
func ax(_ element: AXUIElement, _ key: CFString) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, key, &value) == .success ? value : nil
}
func checkedTarget(_ manifest: URL, requireFocus: Bool) throws -> (OwnedFixture, [String: Any]) {
    let fixture = try JSONDecoder().decode(OwnedFixture.self, from: Data(contentsOf: manifest))
    let profile = URL(fileURLWithPath: fixture.profile).standardizedFileURL.resolvingSymlinksInPath()
    guard fixture.namespace == "workanything.ime-owned-fixture.v1", fixture.pid > 1,
          profile == manifest.deletingLastPathComponent().appendingPathComponent("profile").standardizedFileURL.resolvingSymlinksInPath(),
          FileManager.default.fileExists(atPath: profile.appendingPathComponent("desktop.json").path),
          let app = NSRunningApplication(processIdentifier: fixture.pid), !app.isTerminated,
          app.executableURL?.resolvingSymlinksInPath().path == URL(fileURLWithPath: fixture.executable).resolvingSymlinksInPath().path else {
        throw Failure(message: "OWNED_FIXTURE_IDENTITY: PID/executable/profile mismatch")
    }
    let application = AXUIElementCreateApplication(fixture.pid)
    var fields: [String: String] = [:]
    var title = ""
    if let window = ax(application, kAXFocusedWindowAttribute as CFString) {
        title = ax(window as! AXUIElement, kAXTitleAttribute as CFString) as? String ?? ""
    }
    if let focused = ax(application, kAXFocusedUIElementAttribute as CFString) {
        for name in [kAXRoleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute] {
            fields[name] = ax(focused as! AXUIElement, name as CFString) as? String ?? ""
        }
    }
    let result: [String: Any] = ["pid": fixture.pid, "executable": fixture.executable, "active": app.isActive, "windowTitle": title, "focusedAttributes": fields]
    if requireFocus && (!app.isActive || title != fixture.title || !fields.values.contains(fixture.fieldLabel)) {
        try emit(["targetInspection": result])
        throw Failure(message: "OWNED_FIXTURE_FOCUS: exact owned window/field not focused")
    }
    return (fixture, result)
}
func main() throws {
let args = Array(CommandLine.arguments.dropFirst())
let mode = args.first ?? "inspect"
if mode == "inspect" {
    try emit([
        "mode": "read-only", "pid": ProcessInfo.processInfo.processIdentifier,
        "accessibilityTrusted": AXIsProcessTrusted(), "postEventAccess": CGPreflightPostEventAccess(),
        "current": describe(TISCopyCurrentKeyboardInputSource().takeRetainedValue()),
        "enabledSources": enabledSources().map(describe),
    ])
} else if mode == "target" && args.count == 2 {
    try emit(["mode": "read-only", "target": try checkedTarget(URL(fileURLWithPath: args[1]), requireFocus: false).1])
} else if mode == "focus-owned" && args.count == 2 {
    // Electron's CDP focus can report DOM focus without activating its native
    // process. Activate only the freshly created, identity-checked fixture PID.
    let manifest = URL(fileURLWithPath: args[1])
    let (fixture, before) = try checkedTarget(manifest, requireFocus: false)
    guard let app = NSRunningApplication(processIdentifier: fixture.pid), !app.isTerminated else {
        throw Failure(message: "OWNED_FIXTURE_GONE")
    }
    let activated = app.activate(options: [.activateIgnoringOtherApps])
    usleep(150_000)
    try emit(["mode": "focus-owned", "activated": activated, "before": before,
              "after": try checkedTarget(manifest, requireFocus: false).1])
} else if mode == "restore" && args.count == 2 {
    guard let source = enabledSources().first(where: { property($0, kTISPropertyInputSourceID) as? String == args[1] }) else { throw Failure(message: "SOURCE_NOT_ENABLED") }
    let status = TISSelectInputSource(source)
    try emit(["restoredStatus": status, "current": describe(TISCopyCurrentKeyboardInputSource().takeRetainedValue())])
    if status != noErr { exit(1) }
} else if ["hangul", "hangul-escape"].contains(mode) && args.count == 2 {
    guard AXIsProcessTrusted(), CGPreflightPostEventAccess() else { throw Failure(message: "EXISTING_EVENT_PERMISSION_REQUIRED: no prompt requested") }
    let manifest = URL(fileURLWithPath: args[1])
    let (fixture, target) = try checkedTarget(manifest, requireFocus: true)
    let original = TISCopyCurrentKeyboardInputSource().takeRetainedValue()
    guard let korean = enabledSources().first(where: { property($0, kTISPropertyInputSourceID) as? String == "com.apple.inputmethod.Korean.2SetKorean" }) else { throw Failure(message: "ENABLED_2SET_REQUIRED") }
    var result: [String: Any] = ["mode": mode, "target": target, "before": describe(original), "directUnicodeInsertion": false]
    var failed = false
    do {
        guard TISSelectInputSource(korean) == noErr else { throw Failure(message: "SOURCE_SELECTION_FAILED") }
        usleep(120_000)
        result["selected"] = describe(TISCopyCurrentKeyboardInputSource().takeRetainedValue())
        guard property(TISCopyCurrentKeyboardInputSource().takeRetainedValue(), kTISPropertyInputSourceID) as? String == "com.apple.inputmethod.Korean.2SetKorean" else { throw Failure(message: "SOURCE_VERIFICATION_FAILED") }
        let keys: [CGKeyCode] = mode == "hangul" ? [5, 40, 1, 15, 46, 3, 49] : [5, 40, 1, 53]
        let source = CGEventSource(stateID: .privateState)
        result["hardwareKeyCodes"] = keys.map(Int.init)
        var posted: [[String: Any]] = []
        for key in keys {
            _ = try checkedTarget(manifest, requireFocus: true)
            guard let down = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: true),
                  let up = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: false) else { throw Failure(message: "KEY_EVENT_UNAVAILABLE") }
            down.flags = []; up.flags = []
            var unicodeLength: Int = 0
            var unicode = [UniChar](repeating: 0, count: 16)
            down.keyboardGetUnicodeString(maxStringLength: 16, actualStringLength: &unicodeLength, unicodeString: &unicode)
            posted.append(["key": Int(key), "eventKeyCode": down.getIntegerValueField(.keyboardEventKeycode), "eventUnicodeAtCreation": String(utf16CodeUnits: unicode, count: unicodeLength), "downAtUnixMs": Date().timeIntervalSince1970 * 1000])
            down.postToPid(fixture.pid)
            usleep(55_000)
            up.postToPid(fixture.pid)
            usleep(90_000)
        }
        result["posted"] = posted
    } catch { failed = true; result["error"] = String(describing: error) }
    result["restoreStartedAtUnixMs"] = Date().timeIntervalSince1970 * 1000
    result["restoreStatus"] = TISSelectInputSource(original)
    usleep(80_000)
    result["after"] = describe(TISCopyCurrentKeyboardInputSource().takeRetainedValue())
    try emit(result)
    if failed { exit(1) }
} else {
    throw Failure(message: "Expected inspect, target MANIFEST, focus-owned MANIFEST, hangul MANIFEST, hangul-escape MANIFEST or restore SOURCE_ID")
}
}
do { try main() } catch {
    try? emit(["error": String(describing: error), "noPermissionPromptRequested": true])
    exit(1)
}
