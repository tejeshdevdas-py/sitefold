import SwiftUI
import RoomPlan
import WebKit
import AVFoundation

@main
struct SitefoldApp: App {
    init() { PhotoCapture.cleanUpPreviousSession() }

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
        case "sitefoldNearby":
            guard let nearby = editor.nearby else {
                replyHandler(nil, "Nearby scanning is unavailable.")
                return
            }
            nearby.handle(message.body, reply: replyHandler)
        case "sitefoldAssistant":
            Task { @MainActor in replyHandler(await AssistantModel.handle(message.body), nil) }
        case "sitefoldFurnitureMasks":
            guard let body = message.body as? [String: Any],
                  let jpeg = body["base64"] as? String, jpeg.utf8.count <= 2 * 1024 * 1024 else {
                replyHandler(nil, "Invalid room photo.")
                return
            }
            Task { @MainActor in
                do {
                    let result = try await Task.detached(priority: .userInitiated) {
                        try FurnitureRemoval.analyze(base64: jpeg)
                    }.value
                    replyHandler(result, nil)
                } catch { replyHandler(nil, error.localizedDescription) }
            }
        case "sitefoldTraining":
            guard let body = message.body as? [String: Any],
                  let key = body["id"] as? String, let id = UUID(uuidString: key),
                  let index = body["index"] as? Int, let edge = body["edge"] as? Int else {
                replyHandler(nil, "Invalid training request.")
                return
            }
            Task { @MainActor in
                do {
                    let result = try await Task.detached(priority: .userInitiated) {
                        try SurveyTraining.read(id: id, index: index, edge: edge)
                    }.value
                    replyHandler(result, nil)
                } catch { replyHandler(nil, error.localizedDescription) }
            }
        case "sitefoldScan":
            let token = (message.body as? [String: Any])?["livePreviewToken"] as? String
            let valid = token?.utf8.count == 32 && token?.allSatisfy(\.isHexDigit) == true
            editor.startScan(web: web, token: valid ? token : nil, reply: replyHandler)
        case "sitefoldCameraRoom": editor.startCameraRoom(reply: replyHandler)
        case "sitefoldRenovationAR": editor.startRenovationAR(message.body, reply: replyHandler)
        case "sitefoldPhotos": editor.startPhotos(reply: replyHandler)
        case "sitefoldPhotoRead": editor.readPhotos(message.body, reply: replyHandler)
        case "sitefoldDetail": editor.detailStatus(message.body, reply: replyHandler)
        case "sitefoldShare": editor.shareExport(message.body, reply: replyHandler)
        case "sitefoldPrint": editor.printEditor(web, reply: replyHandler)
        default: replyHandler(nil, "Unknown request.")
        }
    }
}

final class EditorController: UIViewController, WKNavigationDelegate {
    #if SWIFT_PACKAGE
    private let document = Bundle.module.url(forResource: "Sitefold", withExtension: "html")
        ?? Bundle.main.url(forResource: "Sitefold", withExtension: "html")
    #else
    private let document = Bundle.main.url(forResource: "Sitefold", withExtension: "html")
    #endif
    private var scanReply: ((Any?, String?) -> Void)?
    private weak var scanner: UIViewController?
    private var transfer: PhotoTransfer?
    fileprivate var nearby: LiveNearby?
    private var request: UUID?
    var pendingExport: Task<Void, Never>?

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
        for name in ["sitefoldScan", "sitefoldCameraRoom", "sitefoldRenovationAR", "sitefoldShare",
                     "sitefoldPrint", "sitefoldPhotos", "sitefoldPhotoRead", "sitefoldDetail",
                     "sitefoldTraining", "sitefoldFurnitureMasks", "sitefoldAssistant", "sitefoldNearby"] {
            config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: name)
        }
        let web = WKWebView(frame: .zero, configuration: config)
        nearby = LiveNearby(webView: web, presenter: self)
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
        nearby?.end()
        pendingExport?.cancel()
        transfer = nil
        if scanReply != nil { finishScan(nil, error: "Editor closed.") }
        if let document { webView.loadFileURL(document, allowingReadAccessTo: document) }
    }

    fileprivate func startPhotos(reply: @escaping (Any?, String?) -> Void) {
        guard scanReply == nil, viewIfLoaded?.window != nil, presentedViewController == nil else {
            return reply(nil, "Close the current sheet before reconstructing.")
        }
        let id = UUID()
        request = id
        scanReply = reply
        transfer = nil
        let capture = PhotoCapture { [weak self] result in
            guard let self, self.request == id else { return }
            switch result {
            case .success(nil): self.finishScan(nil)
            case .success(let json?):
                guard let payload = PhotoTransfer(json) else {
                    return self.finishScan(nil, error: "The mesh is too large for this device. Try a smaller set.")
                }
                self.transfer = payload
                let token = payload.token
                Task { @MainActor [weak self] in
                    try? await Task.sleep(nanoseconds: 120_000_000_000)
                    if self?.transfer?.token == token { self?.transfer = nil }
                }
                self.finishScan(payload.descriptor)
            case .failure(let error):
                self.finishScan(nil, error: error.localizedDescription)
            }
        }
        let host = UIHostingController(rootView: capture)
        host.modalPresentationStyle = .fullScreen
        scanner = host
        present(host, animated: true)
    }

    fileprivate func readPhotos(_ body: Any, reply: (Any?, String?) -> Void) {
        guard let fields = body as? [String: Any],
              let token = fields["token"] as? String, transfer?.token == token else {
            return reply(nil, "The mesh transfer has expired. Start a new capture.")
        }
        if fields["discard"] as? Bool == true {
            transfer = nil
            return reply(nil, nil)
        }
        guard let offset = fields["offset"] as? Int,
              let chunk = transfer?.next(token: token, offset: offset) else {
            return reply(nil, "Interrupted mesh transfer.")
        }
        if transfer?.offset == transfer?.bytes.count { transfer = nil }
        reply(chunk, nil)
    }

    fileprivate func startRenovationAR(_ body: Any, reply: @escaping (Any?, String?) -> Void) {
        guard scanReply == nil, viewIfLoaded?.window != nil, presentedViewController == nil else {
            return reply(nil, "Close the current sheet before previewing.")
        }
        do {
            let preview = try RenovationPreview.decode(body)
            let id = UUID()
            request = id
            scanReply = reply
            let view = RenovationARView(preview: preview) { [weak self] in
                guard let self, self.request == id else { return }
                self.finishScan(true)
            }
            let host = UIHostingController(rootView: view)
            host.modalPresentationStyle = .fullScreen
            host.isModalInPresentation = true
            scanner = host
            present(host, animated: true)
        } catch { reply(nil, error.localizedDescription) }
    }

    fileprivate func startCameraRoom(reply: @escaping (Any?, String?) -> Void) {
        guard scanReply == nil, viewIfLoaded?.window != nil, presentedViewController == nil else {
            return reply(nil, "Close the current sheet before scanning.")
        }
        let id = UUID()
        request = id
        scanReply = reply
        let capture = CameraRoom { [weak self] rooms in
            guard let self, self.request == id else { return }
            do { self.finishScan(try rooms.map { try Scan.json(scans: $0) }) }
            catch { self.finishScan(nil, error: error.localizedDescription) }
        }
        let host = UIHostingController(rootView: capture)
        host.modalPresentationStyle = .fullScreen
        scanner = host
        present(host, animated: true)
    }

    fileprivate func startScan(web: WKWebView, token: String?, reply: @escaping (Any?, String?) -> Void) {
        guard scanReply == nil, presentedViewController == nil else {
            reply(nil, "Close the current sheet before scanning.")
            return
        }
        guard RoomCaptureSession.isSupported else {
            reply(nil, "This device cannot scan with RoomPlan. Use Scan with camera to measure a room without LiDAR.")
            return
        }
        let id = UUID()
        request = id
        scanReply = reply
        Task { @MainActor in
            let granted = await AVCaptureDevice.requestAccess(for: .video)
            guard request == id else { return }
            guard granted else {
                finishScan(nil, error: "Camera access is off. Allow camera access for Sitefold in Settings and try again.")
                return
            }
            guard view.window != nil, presentedViewController == nil else {
                finishScan(nil, error: "Return to the editor and try again.")
                return
            }
            var preview: (@MainActor ([[Double]]?) -> Void)?
            if let token {
                preview = { [weak self, weak web] walls in
                    guard self?.request == id, let web, self?.isEditor(web.url) == true else { return }
                    let event: [String: Any] = ["token": token, "walls": walls as Any? ?? NSNull()]
                    web.callAsyncJavaScript(
                        "window.dispatchEvent(new CustomEvent('sitefold-live-capture', {detail: event}))",
                        arguments: ["event": event], in: nil, contentWorld: .page, completionHandler: nil)
                }
            }
            let capture = CaptureScanner(onCapture: { [weak self] scans in
                guard self?.request == id else { return }
                do { self?.finishScan(try Scan.json(scans: scans)) }
                catch { self?.finishScan(nil, error: error.localizedDescription) }
            }, onCancel: { [weak self] in
                if self?.request == id { self?.finishScan(nil) }
            }, onPreview: preview)
            let host = UIHostingController(rootView: capture)
            host.modalPresentationStyle = .fullScreen
            scanner = host
            present(host, animated: true)
        }
    }

    private func finishScan(_ value: Any?, error: String? = nil) {
        guard let reply = scanReply else { return }
        scanReply = nil
        request = nil
        let respond = { reply(value, error) }
        if let scanner {
            self.scanner = nil
            scanner.dismiss(animated: true, completion: respond)
        } else {
            respond()
        }
    }
}
