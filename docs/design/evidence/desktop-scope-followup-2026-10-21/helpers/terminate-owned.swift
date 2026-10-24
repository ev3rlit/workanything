// Only normal AppKit termination of the exact fixture PID/executable supplied
// by its spawning runner. No bundle-name broadcast, forceTerminate or privileges.
import AppKit
import Foundation

guard CommandLine.arguments.count == 3,
      let number = Int32(CommandLine.arguments[1]), number > 1,
      let application = NSRunningApplication(processIdentifier: number),
      let executable = application.executableURL,
      executable.standardizedFileURL.path == URL(fileURLWithPath: CommandLine.arguments[2]).standardizedFileURL.path,
      application.bundleURL?.lastPathComponent == "WorkAnything.app" else {
    fputs("Exact owned WorkAnything PID/executable could not be verified\n", stderr)
    exit(2)
}
let requested = application.terminate()
print(requested ? "normal-termination-requested" : "normal-termination-not-accepted")
exit(requested ? 0 : 3)
