import UIKit
import WebKit

extension EditorController: WKUIDelegate {
    private var canShowAction: Bool {
        viewIfLoaded?.window != nil && presentedViewController == nil && !isBeingDismissed
            && UIPrintInteractionController.shared.printFormatter == nil
    }

    private var actionAnchor: CGRect {
        let frame = view.safeAreaLayoutGuide.layoutFrame
        return CGRect(x: frame.maxX - 24, y: frame.minY + 22, width: 1, height: 1)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async {
        _ = await showScriptDialog(message, confirm: false)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await showScriptDialog(message, confirm: true)
    }

    private func showScriptDialog(_ message: String, confirm: Bool) async -> Bool {
        guard canShowAction else { return false }
        return await withCheckedContinuation { result in
            let alert = UIAlertController(title: "Sitefold", message: message, preferredStyle: .alert)
            if confirm {
                alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
                    result.resume(returning: false)
                })
            }
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
                result.resume(returning: true)
            })
            present(alert, animated: true)
        }
    }

    func detailStatus(_ body: Any, reply: @escaping (Any?, String?) -> Void) {
        guard let fields = body as? [String: Any] else { return reply(false, nil) }
        if fields["cancel"] as? Bool == true {
            pendingExport?.cancel()
            return reply(true, nil)
        }
        guard let key = fields["id"] as? String, let id = UUID(uuidString: key),
              let directory = try? SurveyArchive.directory(for: id),
              let model = try? SurveyArchive.read(directory) else { return reply(false, nil) }
        reply(model.detail.id == id, nil)
    }

    func shareExport(_ body: Any, reply: @escaping (Any?, String?) -> Void) {
        guard let fields = body as? [String: Any],
              let name = fields["name"] as? String,
              let encoded = fields["base64"] as? String else {
            return reply(nil, "The export needs a file name and data.")
        }
        guard canShowAction, pendingExport == nil else { return reply(nil, "Close the open dialog before sharing.") }
        var placement: SurveyPlacement?
        if let options = fields["detail"] {
            guard JSONSerialization.isValidJSONObject(options),
                  let data = try? JSONSerialization.data(withJSONObject: options),
                  let value = try? JSONDecoder().decode(SurveyPlacement.self, from: data),
                  name.lowercased().hasSuffix(".glb") else {
                return reply(nil, "Invalid detailed model request.")
            }
            placement = value
        }

        pendingExport = Task { @MainActor in
            defer { pendingExport = nil }
            do {
                let file = try await Self.prepareExport(name: name, encoded: encoded, detail: placement)
                let folder = file.deletingLastPathComponent()
                guard canShowAction, !Task.isCancelled else {
                    try? FileManager.default.removeItem(at: folder)
                    return reply(nil, "Return to the editor and try sharing again.")
                }
                let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = view
                sheet.popoverPresentationController?.sourceRect = actionAnchor
                sheet.completionWithItemsHandler = { _, completed, _, error in
                    try? FileManager.default.removeItem(at: folder)
                    if let error { reply(nil, error.localizedDescription) }
                    else { reply(completed, nil) }
                }
                present(sheet, animated: true)
            } catch {
                reply(nil, error.localizedDescription)
            }
        }
    }

    // Keep decoding and disk I/O off the UI actor. Each sheet owns a separate folder.
    private nonisolated static func prepareExport(name: String, encoded: String,
                                                 detail: SurveyPlacement?) async throws -> URL {
        let path = name.replacingOccurrences(of: "\\", with: "/")
        guard !path.isEmpty, !path.hasSuffix("/") else { throw ExportFailure.invalidName }
        let leaf = URL(fileURLWithPath: path, isDirectory: false).lastPathComponent
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !leaf.isEmpty, leaf != ".", leaf != "..", !leaf.contains("/"),
              leaf.rangeOfCharacter(from: .controlCharacters) == nil else {
            throw ExportFailure.invalidName
        }
        let limit = 32 * 1024 * 1024
        guard encoded.utf8.count <= ((limit + 2) / 3) * 4 else { throw ExportFailure.tooLarge }
        guard let data = Data(base64Encoded: encoded), !data.isEmpty else { throw ExportFailure.invalidData }
        guard data.count <= limit else { throw ExportFailure.tooLarge }

        let manager = FileManager.default
        let folder = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try manager.createDirectory(at: folder, withIntermediateDirectories: false)
        let file = folder.appending(component: leaf, directoryHint: .notDirectory)
        do {
            if let detail {
                let archive = try SurveyArchive.directory(for: detail.id)
                return try SurveyExport.build(interior: data, archive: archive, placement: detail, output: file)
            }
            try data.write(to: file, options: .atomic)
            return file
        } catch {
            try? manager.removeItem(at: folder)
            throw error
        }
    }

    func printEditor(_ webView: WKWebView, reply: @escaping (Any?, String?) -> Void) {
        guard canShowAction, UIPrintInteractionController.isPrintingAvailable else {
            return reply(nil, "Printing is unavailable right now.")
        }
        let printer = UIPrintInteractionController.shared
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = webView.title ?? "Sitefold"
        info.outputType = .general
        printer.printInfo = info
        printer.printFormatter = webView.viewPrintFormatter()
        // A failed presentation and its completion must never reply to WebKit twice.
        var pending: ((Any?, String?) -> Void)? = reply
        func finish(_ completed: Bool, _ message: String?) {
            guard let callback = pending else { return }
            pending = nil
            printer.printFormatter = nil
            if let message { callback(nil, message) }
            else { callback(completed, nil) }
        }
        let shown = printer.present(from: actionAnchor, in: view, animated: true) { _, completed, error in
            finish(completed, error?.localizedDescription)
        }
        if !shown { finish(false, "Could not open the print dialog.") }
    }
}

private enum ExportFailure: String, LocalizedError {
    case invalidName = "Choose a valid file name for the export."
    case invalidData = "The exported file is empty or contains invalid Base64 data."
    case tooLarge = "Each export can be at most 32 MB. Reduce the file size and try again."

    var errorDescription: String? { rawValue }
}
