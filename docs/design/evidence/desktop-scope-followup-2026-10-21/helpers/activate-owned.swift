// Bring only the exact spawned fixture application forward for real GPU work.
// No permission/source changes, global bundle-name lookup, or other-app control.
import AppKit
import Foundation
guard CommandLine.arguments.count == 3,
      let pid = Int32(CommandLine.arguments[1]), pid > 1,
      let application = NSRunningApplication(processIdentifier: pid),
      application.executableURL?.standardizedFileURL.path == URL(fileURLWithPath: CommandLine.arguments[2]).standardizedFileURL.path,
      application.bundleURL?.lastPathComponent == "WorkAnything.app" else {
    fputs("Exact owned WorkAnything PID/executable could not be verified\n", stderr)
    exit(2)
}
_ = application.unhide()
let accepted = application.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
print(accepted ? "owned-activation-requested" : "owned-activation-not-accepted")
exit(accepted ? 0 : 3)
