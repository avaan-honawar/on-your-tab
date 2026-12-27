// Opens the page in macOS's own WebKit (Safari's engine), with no window on screen, runs
// small steps in it and saves pictures. Chrome alone is not enough: the two engines work
// out some sizes, and draw some 3D, differently.
//
//   swiftc -O tools/qa/webkit.swift -o /tmp/oyt-webkit
//   /tmp/oyt-webkit <address> <width> <height> <folder/prefix> '[{"js":"…","wait":2,"shot":"name"}]'

import AppKit
import WebKit

struct Step: Decodable { let js: String?; let wait: Double?; let shot: String? }

let arguments = CommandLine.arguments
let address = URL(string: arguments[1])!
let width = Double(arguments[2])!, height = Double(arguments[3])!
let prefix = arguments[4]
let steps = try! JSONDecoder().decode([Step].self, from: Data(arguments[5].utf8))

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let settings = WKWebViewConfiguration()
let listen = "window.__errors=[];addEventListener('error',e=>__errors.push(String(e.message||(e.target&&(e.target.src||e.target.href)))),true);addEventListener('unhandledrejection',e=>__errors.push('promise '+(e.reason&&e.reason.message||e.reason)));"
settings.userContentController.addUserScript(WKUserScript(source: listen, injectionTime: .atDocumentStart, forMainFrameOnly: true))
settings.websiteDataStore = .nonPersistent()
let view = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: settings)
// Keep drawing although the window is far off screen.
let hidden = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
if view.responds(to: hidden) {
  typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
  unsafeBitCast(view.method(for: hidden), to: Setter.self)(view, hidden, false)
}
let window = NSWindow(contentRect: NSRect(x: -6000, y: 0, width: width, height: height), styleMask: .borderless, backing: .buffered, defer: false)
window.contentView = view
window.orderBack(nil)

@MainActor func run(_ script: String) async -> Any? { try? await view.evaluateJavaScript(script) }
@MainActor func pause(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9)) }
@MainActor func shoot(_ name: String) async {
  let settings = WKSnapshotConfiguration()
  settings.snapshotWidth = NSNumber(value: width)
  guard let image = try? await view.takeSnapshot(configuration: settings), let tiff = image.tiffRepresentation,
        let bitmap = NSBitmapImageRep(data: tiff), let jpeg = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.88]) else { return }
  try? jpeg.write(to: URL(fileURLWithPath: "\(prefix)-\(name).jpg"))
}

Task { @MainActor in
  view.load(URLRequest(url: address))
  await pause(1)
  print("engine:", await run("navigator.userAgent") ?? "", await run("innerWidth+'x'+innerHeight+' @'+devicePixelRatio") ?? "")
  for step in steps {
    if let script = step.js, let value = await run(script) { print("\(step.shot ?? "-"):", value) }
    await pause(step.wait ?? 0.3)
    if let name = step.shot { await shoot(name) }
  }
  print("errors:", await run("JSON.stringify(__errors)") ?? "", "| sideways:", await run("document.documentElement.scrollWidth - innerWidth") ?? "")
  exit(0)
}
app.run()
