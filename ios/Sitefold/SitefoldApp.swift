import SwiftUI
import RoomPlan
import WebKit
import AVFoundation

@main
struct SitefoldApp: App {
    var body: some Scene {
        WindowGroup { Editor().preferredColorScheme(.light) }
    }
}

private struct Editor: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> EditorController { EditorController() }
    func updateUIViewController(_ controller: EditorController, context: Context) {}
}

// WKUserContentController retains its handlers for the lifetime of the view.
private final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var editor: EditorController?

    @MainActor
    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let editor, message.frameInfo.isMainFrame,
              let web = message.webView, editor.isEditor(web.url) else {
            replyHandler(nil, "Open the bundled editor first.")
            return
        }
        switch message.name {
        case "sitefoldScan": editor.startScan(reply: replyHandler)
        case "sitefoldShare": editor.shareExport(message.body, reply: replyHandler)
        case "sitefoldPrint": editor.printEditor(web, reply: replyHandler)
        default: replyHandler(nil, "Unknown request.")
        }
    }
}

final class EditorController: UIViewController, WKNavigationDelegate {
    private let document = Bundle.main.url(forResource: "Sitefold", withExtension: "html")
    private var scanReply: ((Any?, String?) -> Void)?
    private weak var scanner: UIViewController?

    fileprivate func isEditor(_ url: URL?) -> Bool {
        guard let url, let document else { return false }
        return url.isFileURL && url.standardizedFileURL == document.standardizedFileURL
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white
        guard let document else {
            let message = UILabel(frame: view.bounds)
            message.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            message.numberOfLines = 0
            message.textAlignment = .center
            message.text = "Editor missing. Build Sitefold.html and rebuild the app."
            view.addSubview(message)
            return
        }
        let config = WKWebViewConfiguration()
        let bridge = Bridge()
        bridge.editor = self
        for name in ["sitefoldScan", "sitefoldShare", "sitefoldPrint"] {
            config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: name)
        }
        let web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let guide = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: guide.topAnchor),
            web.bottomAnchor.constraint(equalTo: guide.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: guide.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: guide.trailingAnchor)
        ])
        web.loadFileURL(document, allowingReadAccessTo: document)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        // Never install the camera or file-sharing bridge in remote content.
        isEditor(action.request.url) && action.targetFrame?.isMainFrame == true ? .allow : .cancel
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if scanReply != nil { finishScan(nil, error: "Editor closed.") }
        if let document { webView.loadFileURL(document, allowingReadAccessTo: document) }
    }

    fileprivate func startScan(reply: @escaping (Any?, String?) -> Void) {
        guard scanReply == nil, presentedViewController == nil else {
            reply(nil, "Close the current sheet before scanning.")
            return
        }
        guard RoomCaptureSession.isSupported else {
            reply(nil, "This device cannot scan with RoomPlan. Use a LiDAR-equipped iPhone or iPad, or import a saved scan.")
            return
        }
        scanReply = reply
        Task { @MainActor in
            let granted = await AVCaptureDevice.requestAccess(for: .video)
            guard scanReply != nil else { return }
            guard granted else {
                finishScan(nil, error: "Camera access is off. Allow camera access for Sitefold in Settings and try again.")
                return
            }
            guard view.window != nil, presentedViewController == nil else {
                finishScan(nil, error: "Return to the editor and try again.")
                return
            }
            let capture = CaptureScanner(onCapture: { [weak self] scans in
                do { self?.finishScan(try Scan.json(scans: scans)) }
                catch { self?.finishScan(nil, error: error.localizedDescription) }
            }, onCancel: { [weak self] in self?.finishScan(nil) })
            let host = UIHostingController(rootView: capture)
            host.modalPresentationStyle = .fullScreen
            scanner = host
            present(host, animated: true)
        }
    }

    private func finishScan(_ value: String?, error: String? = nil) {
        guard let reply = scanReply else { return }
        scanReply = nil
        let respond = { reply(value, error) }
        if let scanner {
            self.scanner = nil
            scanner.dismiss(animated: true, completion: respond)
        } else {
            respond()
        }
    }
}
