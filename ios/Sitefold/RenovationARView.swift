import ARKit
import AVFoundation
import SceneKit
import SwiftUI
import UIKit
import simd

@MainActor
struct RenovationARView: View {
    let preview: RenovationPreview
    let onClose: () -> Void

    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @StateObject private var ar: RenovationARSession

    static var isSupported: Bool { ARWorldTrackingConfiguration.isSupported }

    init(preview: RenovationPreview, onClose: @escaping () -> Void) {
        self.preview = preview
        self.onClose = onClose
        _ar = StateObject(wrappedValue: RenovationARSession(preview: preview))
    }

    var body: some View {
        ZStack {
            ZStack {
                Color(red: 0.055, green: 0.09, blue: 0.087)
                if Self.isSupported, ar.phase.showsCamera {
                    RenovationARSurface(session: ar)
                        .accessibilityHidden(true)
                }
                if ar.phase == .scanning || ar.phase == .ready {
                    Image(systemName: "plus.circle")
                        .font(.system(size: 43, weight: .light))
                        .foregroundStyle(ar.phase == .ready ? Color.mint : .white)
                        .shadow(color: .black, radius: 5)
                        .accessibilityHidden(true)
                }
            }
            .ignoresSafeArea()
            VStack(spacing: 8) {
                header
                Spacer(minLength: 4)
                controls
                    .frame(maxWidth: 480)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, verticalSizeClass == .compact ? 4 : 10)
        }
        .preferredColorScheme(.dark)
        .onAppear { ar.setActive(scenePhase == .active) }
        .onChange(of: scenePhase) { _, phase in ar.setActive(phase == .active) }
        .onDisappear { ar.setActive(false) }
    }

    private var header: some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 3) {
                Text(preview.current.name.isEmpty ? "Room preview" : preview.current.name)
                    .font(.headline)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                Text("Actual size · 1:1")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 4)
            Button {
                ar.setActive(false)
                onClose()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 44, height: 44)
                    .background(.white.opacity(0.13), in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close AR preview")
        }
        .padding(.leading, 14)
        .padding(.trailing, 7)
        .padding(.vertical, 6)
        .background(.black.opacity(0.74), in: RoundedRectangle(cornerRadius: 20))
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: 9) {
            switch ar.phase {
            case .placed:
                if preview.baseline != nil {
                    Picker("Layout", selection: Binding(get: { ar.layout }, set: { ar.select($0) })) {
                        Text("Current").tag(RenovationARSession.Layout.current)
                        Text("Saved").tag(RenovationARSession.Layout.saved)
                    }
                    .pickerStyle(.segmented)
                }
                if ar.layout == .saved, let name = preview.baseline?.name, !name.isEmpty {
                    Text(name)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                HStack(spacing: 10) {
                    Image(systemName: "rotate.3d")
                        .accessibilityHidden(true)
                    Slider(value: Binding(get: { ar.rotation }, set: { ar.rotate($0) }), in: -180...180, step: 1) {
                        Text("Room rotation")
                    }
                    .accessibilityValue(Text(rotationText))
                    Text(rotationText)
                        .font(.footnote.monospacedDigit())
                        .frame(minWidth: 36, alignment: .trailing)
                        .accessibilityHidden(true)
                    Button("Reset", systemImage: "arrow.counterclockwise", action: ar.resetPlacement)
                        .labelStyle(.iconOnly)
                        .buttonStyle(.bordered)
                        .frame(minWidth: 44, minHeight: 44)
                        .accessibilityLabel("Reset placement")
                }
                if let notice = ar.trackingNotice {
                    Text(notice)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            case .ready, .scanning:
                Text(ar.phase == .ready ? "Aim at the floor where you want the room." : "Point at the floor and slowly move your device.")
                    .font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
                primaryButton("Place room", icon: "scope", action: ar.place)
                    .disabled(ar.phase != .ready)
            case .starting, .interrupted:
                HStack(spacing: 10) {
                    ProgressView().accessibilityHidden(true)
                    Text(ar.phase == .interrupted ? "Resuming camera tracking…" : "Starting camera…")
                        .font(.subheadline)
                }
            case .permission:
                Text("Allow camera access to preview the room on your floor.")
                    .font(.subheadline)
                primaryButton("Open Settings", icon: "gearshape") {
                    if let settings = URL(string: UIApplication.openSettingsURLString) { openURL(settings) }
                }
            case .restricted:
                Text("Camera access is restricted on this device.")
                    .font(.subheadline)
            case .unsupported:
                Text("Room preview requires an iPhone or iPad with ARKit world tracking.")
                    .font(.subheadline)
            case .failed:
                Text("Camera tracking stopped. Aim at the floor to try again.")
                    .font(.subheadline)
                primaryButton("Try again", icon: "arrow.clockwise", action: ar.restart)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.black.opacity(0.80), in: RoundedRectangle(cornerRadius: 20))
        .tint(.mint)
    }

    private var rotationText: String { "\(Int(ar.rotation))°" }

    private func primaryButton(_ title: String, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: icon)
                .font(.headline)
                .frame(maxWidth: .infinity, minHeight: 30)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
    }
}

@MainActor
private struct RenovationARSurface: UIViewRepresentable {
    let session: RenovationARSession

    func makeUIView(context: Context) -> ARSCNView { session.camera }
    func updateUIView(_ uiView: ARSCNView, context: Context) {}
}

@MainActor
private final class RenovationARSession: NSObject, ObservableObject, ARSessionDelegate, ARSCNViewDelegate {
    enum Phase: Equatable {
        case starting, scanning, ready, placed, interrupted, permission, restricted, unsupported, failed

        var showsCamera: Bool {
            switch self {
            case .starting, .scanning, .ready, .placed, .interrupted: true
            case .permission, .restricted, .unsupported, .failed: false
            }
        }
    }

    enum Layout: Hashable { case current, saved }

    @Published private(set) var phase: Phase = .starting
    @Published private(set) var layout: Layout = .current
    @Published private(set) var rotation = 0.0
    @Published private(set) var trackingNotice: String?

    private let preview: RenovationPreview
    private let placement = SCNNode()
    private var models: [Layout: SCNNode] = [:]
    private var anchor: ARAnchor?
    private var heading: Float = 0
    private var active = false
    private var running = false
    private var started = false
    private var askingPermission = false
    private var polling: Task<Void, Never>?

    lazy var camera: ARSCNView = {
        let view = ARSCNView(frame: .zero)
        view.scene = SCNScene()
        view.delegate = self
        view.session.delegate = self
        view.autoenablesDefaultLighting = true
        view.automaticallyUpdatesLighting = true
        view.preferredFramesPerSecond = 30
        return view
    }()

    init(preview: RenovationPreview) { self.preview = preview }

    func setActive(_ active: Bool) {
        self.active = active
        guard active else { pause(); return }
        guard ARWorldTrackingConfiguration.isSupported else { phase = .unsupported; return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            if !running { run(reset: !started) }
        case .notDetermined:
            guard !askingPermission else { return }
            askingPermission = true
            Task { @MainActor [weak self] in
                let granted = await AVCaptureDevice.requestAccess(for: .video)
                guard let self else { return }
                self.askingPermission = false
                guard self.active else { return }
                if granted { self.run(reset: true) } else { self.phase = .permission }
            }
        case .denied:
            phase = .permission
        case .restricted:
            phase = .restricted
        @unknown default:
            phase = .restricted
        }
    }

    func restart() {
        guard active, AVCaptureDevice.authorizationStatus(for: .video) == .authorized else { return }
        run(reset: true)
    }

    private func run(reset: Bool) {
        if reset { clearPlacement() }
        let config = ARWorldTrackingConfiguration()
        config.planeDetection = [.horizontal]
        camera.session.run(config, options: reset ? [.resetTracking, .removeExistingAnchors] : [])
        running = true
        started = true
        phase = anchor == nil ? .scanning : .placed
        polling?.cancel()
        polling = Task { @MainActor [weak self] in
            while !Task.isCancelled, self?.running == true {
                self?.updateTracking()
                try? await Task.sleep(nanoseconds: 160_000_000)
            }
        }
    }

    private func pause() {
        polling?.cancel()
        polling = nil
        if running { camera.session.pause() }
        running = false
    }

    private func updateTracking() {
        guard running, phase != .interrupted else { return }
        let normal = camera.session.currentFrame.map { frame in
            if case .normal = frame.camera.trackingState { return true }
            return false
        } ?? false
        if phase == .placed {
            let notice = normal ? nil : "Tracking is limited. Move slowly toward a well-lit area."
            if trackingNotice != notice { trackingNotice = notice }
        } else {
            let next: Phase = normal && floorHit() != nil ? .ready : .scanning
            if phase != next { phase = next }
        }
    }

    private func floorHit() -> ARRaycastResult? {
        guard let frame = camera.session.currentFrame, case .normal = frame.camera.trackingState,
              camera.bounds.width > 0, camera.bounds.height > 0,
              let query = camera.raycastQuery(from: CGPoint(x: camera.bounds.midX, y: camera.bounds.midY),
                                              allowing: .existingPlaneGeometry, alignment: .horizontal)
        else { return nil }
        let cameraY = frame.camera.transform.columns.3.y
        var fallback: ARRaycastResult?
        for result in camera.session.raycast(query) {
            guard let plane = result.anchor as? ARPlaneAnchor else { continue }
            let drop = cameraY - result.worldTransform.columns.3.y
            if plane.classification == .floor && drop > 0.15 { return result }
            if fallback == nil, case .none(_) = plane.classification, (0.65...2.3).contains(drop) {
                fallback = result
            }
        }
        return fallback
    }

    func place() {
        guard running, phase == .ready, let hit = floorHit(),
              let cameraTransform = camera.session.currentFrame?.camera.transform else { return }
        let cameraBack = cameraTransform.columns.2
        let cameraRight = cameraTransform.columns.0
        heading = hypot(cameraBack.x, cameraBack.z) > 0.1
            ? atan2(cameraBack.x, cameraBack.z)
            : atan2(-cameraRight.z, cameraRight.x)
        var world = matrix_identity_float4x4
        world.columns.3 = hit.worldTransform.columns.3
        let newAnchor = ARAnchor(name: "Sitefold room", transform: world)
        anchor = newAnchor
        updateModel()
        rotate(0)
        camera.session.add(anchor: newAnchor)
        phase = .placed
    }

    func rotate(_ degrees: Double) {
        rotation = degrees
        placement.eulerAngles.y = heading - Float(degrees * .pi / 180)
    }

    func select(_ layout: Layout) {
        self.layout = layout
        updateModel()
    }

    private func updateModel() {
        if models[layout] == nil {
            let room = layout == .saved ? preview.baseline?.room ?? preview.current : preview.current
            models[layout] = RenovationScene.makeRoom(room, relativeTo: preview.current.bounds.origin)
        }
        for child in placement.childNodes { child.removeFromParentNode() }
        if let model = models[layout] { placement.addChildNode(model) }
    }

    func resetPlacement() {
        clearPlacement()
        phase = .scanning
    }

    private func clearPlacement() {
        placement.removeFromParentNode()
        if let anchor { camera.session.remove(anchor: anchor) }
        anchor = nil
        heading = 0
        rotate(0)
        trackingNotice = nil
    }

    nonisolated func renderer(_ renderer: SCNSceneRenderer, didAdd node: SCNNode, for anchor: ARAnchor) {
        guard anchor.name == "Sitefold room" else { return }
        let id = anchor.identifier
        Task { @MainActor [weak self] in
            guard let self, self.anchor?.identifier == id else { return }
            node.addChildNode(self.placement)
        }
    }

    nonisolated func session(_ session: ARSession, didFailWithError error: Error) {
        Task { @MainActor [weak self] in
            guard let self, self.running else { return }
            self.pause()
            self.phase = .failed
        }
    }

    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        Task { @MainActor [weak self] in
            guard let self, self.running else { return }
            self.phase = .interrupted
        }
    }

    nonisolated func sessionInterruptionEnded(_ session: ARSession) {
        Task { @MainActor [weak self] in
            guard let self, self.active, self.phase == .interrupted else { return }
            self.restart()
        }
    }
}
