@preconcurrency import MultipeerConnectivity
import UIKit
import WebKit

/// One explicitly invited peer. Only the local editor can send the shared scan
/// protocol through this bridge. Each letter of the pairing code is ephemeral.
@MainActor
final class LiveNearby: NSObject {
    private static let service = "sitefold-live"
    private static let frameLimit = 12 * 1024
    private static let textLimit = 8 * 1024

    private weak var webView: WKWebView?
    private weak var presenter: UIViewController?
    private var token: String?
    private var session: MCSession?
    private var advertiser: MCNearbyServiceAdvertiser?
    private weak var browser: MCBrowserViewController?
    private weak var invitation: UIAlertController?
    private var invitationReply: ((Bool, MCSession?) -> Void)?
    private var pendingPeer: MCPeerID?
    private var connectedPeer: MCPeerID?

    init(webView: WKWebView, presenter: UIViewController) {
        self.webView = webView
        self.presenter = presenter
        super.init()
    }

    func handle(_ body: Any, reply: (Any?, String?) -> Void) {
        guard let fields = body as? [String: Any],
              let action = fields["action"] as? String,
              let token = fields["token"] as? String,
              token.utf8.count == 32,
              token.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
        else { return reply(nil, "Invalid nearby session request.") }

        switch action {
        case "host", "browse":
            guard let presenter, presenter.presentedViewController == nil,
                  presenter.viewIfLoaded?.window != nil else {
                return reply(nil, "Return to the editor before starting nearby pairing.")
            }
            end()
            let code = String(token.suffix(6)).uppercased()
            let peer = MCPeerID(displayName: "Sitefold " + code)
            let session = MCSession(peer: peer, securityIdentity: nil, encryptionPreference: .required)
            self.session = session
            self.token = token
            session.delegate = self
            if action == "host" {
                let advertiser = MCNearbyServiceAdvertiser(
                    peer: peer, discoveryInfo: nil, serviceType: Self.service
                )
                self.advertiser = advertiser
                advertiser.delegate = self
                advertiser.startAdvertisingPeer()
            } else {
                let browser = MCBrowserViewController(serviceType: Self.service, session: session)
                browser.minimumNumberOfPeers = 2
                browser.maximumNumberOfPeers = 2
                browser.title = "Nearby • " + code
                browser.delegate = self
                self.browser = browser
                presenter.present(browser, animated: true)
            }
            reply(true, nil)
        case "end":
            if self.token == token { end() }
            reply(true, nil)
        case "send":
            guard self.token == token, let session, let peer = connectedPeer,
                  let binary = fields["binary"] as? Bool,
                  let value = fields["value"] as? String else {
                return reply(nil, "The nearby device disconnected.")
            }
            let payload: Data?
            if binary, value.utf8.count <= Self.frameLimit / 3 * 4 {
                payload = Data(base64Encoded: value)
            } else if !binary, value.utf8.count <= Self.textLimit {
                payload = value.data(using: .utf8)
            } else {
                payload = nil
            }
            guard let payload, !payload.isEmpty, payload.count <= Self.frameLimit else {
                return reply(nil, "Invalid nearby scan message.")
            }
            var message = Data([binary ? 1 : 0])
            message.append(payload)
            do {
                try session.send(message, toPeers: [peer], with: .reliable)
                reply(true, nil)
            } catch {
                reply(nil, "The nearby device could not receive the scan.")
            }
        default:
            reply(nil, "Unknown nearby session request.")
        }
    }

    func end() {
        token = nil
        advertiser?.stopAdvertisingPeer()
        advertiser?.delegate = nil
        advertiser = nil
        session?.delegate = nil
        session?.disconnect()
        session = nil
        pendingPeer = nil
        connectedPeer = nil
        invitationReply?(false, nil)
        invitationReply = nil
        invitation?.dismiss(animated: true)
        invitation = nil
        browser?.dismiss(animated: true)
        browser = nil
    }

    private func emit(_ type: String, fields: [String: Any] = [:]) {
        guard let webView, let token else { return }
        let event = fields.merging(["type": type, "token": token]) { _, value in value }
        webView.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('sitefold-nearby', { detail: event }))",
            arguments: ["event": event], in: nil, in: .page,
            completionHandler: nil
        )
    }

    private func fail(_ message: String) {
        emit("error", fields: ["message": message])
        end()
    }

    private func left() {
        emit("close")
        end()
    }
}

extension LiveNearby: MCNearbyServiceAdvertiserDelegate {
    nonisolated func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didReceiveInvitationFromPeer peerID: MCPeerID,
                                withContext context: Data?, invitationHandler: @escaping (Bool, MCSession?) -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.advertiser === advertiser, let presenter = self.presenter,
                  presenter.presentedViewController == nil, self.pendingPeer == nil,
                  self.connectedPeer == nil, let session = self.session else {
                invitationHandler(false, nil)
                return
            }
            let title = "Connect to " + String(peerID.displayName.prefix(35)) + "?"
            let alert = UIAlertController(
                title: title,
                message: "Check the pairing code on the other device before sharing room scans.",
                preferredStyle: .alert
            )
            self.pendingPeer = peerID
            self.invitation = alert
            self.invitationReply = invitationHandler
            alert.addAction(UIAlertAction(title: "Decline", style: .cancel) { [weak self] _ in
                self?.pendingPeer = nil
                self?.invitationReply?(false, nil)
                self?.invitationReply = nil
            })
            alert.addAction(UIAlertAction(title: "Connect", style: .default) { [weak self] _ in
                guard let self, self.session === session else { return }
                self.invitationReply?(true, session)
                self.invitationReply = nil
            })
            presenter.present(alert, animated: true)
        }
    }

    nonisolated func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didNotStartAdvertisingPeer error: Error) {
        DispatchQueue.main.async { [weak self] in
            guard self?.advertiser === advertiser else { return }
            self?.fail("Nearby pairing could not start. Check Sitefold’s Local Network permission.")
        }
    }
}

extension LiveNearby: MCBrowserViewControllerDelegate {
    nonisolated func browserViewControllerDidFinish(_ browserViewController: MCBrowserViewController) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.browser === browserViewController else { return }
            if self.connectedPeer == nil { self.left() }
            else { browserViewController.dismiss(animated: true) }
        }
    }

    nonisolated func browserViewControllerWasCancelled(_ browserViewController: MCBrowserViewController) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.browser === browserViewController else { return }
            self.left()
        }
    }
}

extension LiveNearby: MCSessionDelegate {
    nonisolated func session(_ session: MCSession, peer peerID: MCPeerID, didChange state: MCSessionState) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.session === session else { return }
            switch state {
            case .connected:
                guard self.connectedPeer == nil else { return }
                self.connectedPeer = peerID
                self.pendingPeer = nil
                self.advertiser?.stopAdvertisingPeer()
                self.browser?.dismiss(animated: true)
                self.browser = nil
                self.emit("open")
            case .notConnected:
                if self.connectedPeer == peerID { self.left() }
                else if self.pendingPeer == peerID { self.pendingPeer = nil }
            case .connecting:
                break
            @unknown default:
                break
            }
        }
    }

    nonisolated func session(_ session: MCSession, didReceive data: Data, fromPeer peerID: MCPeerID) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.session === session, self.connectedPeer == peerID else { return }
            guard data.count > 1, data.count <= Self.frameLimit + 1, let marker = data.first else {
                self.fail("Invalid nearby scan message.")
                return
            }
            let payload = data.dropFirst()
            let value: String
            switch marker {
            case 0:
                guard payload.count <= Self.textLimit, let text = String(data: payload, encoding: .utf8) else {
                    self.fail("Invalid nearby scan message.")
                    return
                }
                value = text
            case 1:
                value = payload.base64EncodedString()
            default:
                self.fail("Invalid nearby scan message.")
                return
            }
            self.emit("data", fields: ["binary": marker == 1, "value": value])
        }
    }

    nonisolated func session(_ session: MCSession, didReceive stream: InputStream,
                            withName streamName: String, fromPeer peerID: MCPeerID) {
        stream.close()
    }

    nonisolated func session(_ session: MCSession, didStartReceivingResourceWithName resourceName: String,
                            fromPeer peerID: MCPeerID, with progress: Progress) {
        progress.cancel()
    }

    nonisolated func session(_ session: MCSession, didFinishReceivingResourceWithName resourceName: String,
                            fromPeer peerID: MCPeerID, at localURL: URL?, withError error: Error?) {}
}
