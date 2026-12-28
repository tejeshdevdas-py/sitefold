import ARKit
import Foundation
import RoomPlan
import SwiftUI

/// Presented after the host has checked device support and camera permission.
@MainActor
struct CaptureScanner: View {
    let onCapture: ([Scan]) -> Void
    let onCancel: () -> Void
    let onPreview: (@MainActor ([[Double]]?) -> Void)?

    @Environment(\.scenePhase) private var scenePhase
    @State private var connected = false
    @State private var phase: Phase = .ready
    @State private var capture: CaptureRun?
    @State private var rooms: [CapturedRoom] = []
    @State private var trackingHint = false
    @State private var confirmDiscard = false
    @State private var sharePreview = false

    private enum Phase: Equatable {
        case ready, starting, scanning, processing, review, merging, closed
        case failed(String)
    }

    private let teal = Color(red: 0, green: 125 / 255, blue: 104 / 255)
    private let slate = Color(red: 22 / 255, green: 41 / 255, blue: 47 / 255)

    init(onCapture: @escaping ([Scan]) -> Void, onCancel: @escaping () -> Void,
         onPreview: (@MainActor ([[Double]]?) -> Void)? = nil) {
        self.onCapture = onCapture
        self.onCancel = onCancel
        self.onPreview = onPreview
    }

    private var title: String {
        guard connected else { return "Room scan" }
        switch phase {
        case .starting, .scanning, .processing:
            return rooms.isEmpty ? "Room 1" : "Room \(rooms.count + 1) · \(rooms.count) complete"
        case .review, .merging, .failed:
            if rooms.count == 1 { return "1 room captured" }
            if !rooms.isEmpty { return "\(rooms.count) rooms captured" }
            return "Floor scan"
        default: return "Floor scan"
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(title)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Cancel", action: requestCancel)
                    .frame(minHeight: 44)
                    .disabled(phase == .closed)
                    .accessibilityHint("Closes the scanner and discards this scan.")
                    .confirmationDialog("Discard the captured rooms?", isPresented: $confirmDiscard, titleVisibility: .visible) {
                        Button("Discard scan", role: .destructive, action: cancel)
                        Button("Keep scanning", role: .cancel) {}
                    }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 4)

            if let capture {
                // Preserve this view, its capture session and the AR origin between rooms.
                CaptureSurface(capture: capture)
                    .id(ObjectIdentifier(capture))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipped()
            } else if case .failed(let reason) = phase {
                ContentUnavailableView {
                    Label("Scan stopped", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(reason)
                }
            } else if phase == .review {
                ContentUnavailableView("All rooms captured", systemImage: "checkmark.circle")
            } else if phase == .ready {
                ContentUnavailableView {
                    Label(connected ? "Scan one floor" : "Scan one room", systemImage: "viewfinder")
                } description: {
                    if connected {
                        Text("Capture up to \(Scan.roomLimit) adjoining rooms, one at a time. Stay on this floor and keep the camera uncovered between rooms.")
                    } else {
                        Text("Start facing a corner. Move slowly and follow the prompts to capture each wall, window and doorway.")
                    }
                }
            } else {
                Spacer()
            }

            VStack(spacing: 10) {
                if trackingHint {
                    Text("Hold still facing a well-lit wall, then try again.")
                        .font(.callout)
                }
                controls
            }
            .multilineTextAlignment(.center)
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
            .frame(maxWidth: 520)
            .disabled(scenePhase != .active)
        }
        .foregroundStyle(.white)
        .background(slate.ignoresSafeArea())
        .preferredColorScheme(.dark)
        .interactiveDismissDisabled()
        .accessibilityAction(.escape, requestCancel)
        .onChange(of: scenePhase) { _, next in
            guard next != .active, capture != nil else { return }
            if connected || phase == .starting || phase == .scanning {
                stop(.failed("The camera was interrupted. Start a new scan to add more rooms."))
            }
        }
        .task(id: phase) {
            if phase == .merging { await merge() }
        }
        .onDisappear { stop(.closed) }
    }

    @ViewBuilder
    private var controls: some View {
        switch phase {
        case .failed where !rooms.isEmpty:
            Text("Finish with the completed rooms or cancel to start over.").font(.callout)
            if rooms.count > 1 {
                Button("Remove last room") {
                    if rooms.count > 1 { rooms.removeLast() }
                }
                .frame(minHeight: 44)
            }
            action("Finish floor", icon: "checkmark", perform: finishFloor)
        case .ready, .failed:
            Picker("Scan mode", selection: $connected) {
                Text("Single room").tag(false)
                Text("Connected rooms").tag(true)
            }
            .pickerStyle(.segmented)
            if onPreview != nil {
                Toggle("Share live wall preview", isOn: $sharePreview)
                    .accessibilityHint("Shows unfinished wall positions to the paired device.")
            }
            action(phase == .ready ? "Start scan" : "Try again", icon: "viewfinder", perform: start)
        case .scanning:
            if sharePreview {
                Button("Stop sharing live preview") {
                    sharePreview = false
                    onPreview?(nil)
                }
                .frame(minHeight: 44)
                .accessibilityHint("Capture continues privately. Added scans still go to the paired device.")
            }
            action(connected ? "Finish room" : "Finish scan", icon: "checkmark", perform: finishRoom)
        case .review:
            if rooms.count < Scan.roomLimit {
                Text("Keep the camera on. Walk slowly into the adjoining room, then tap Next room.")
                    .font(.callout)
                HStack {
                    Button(action: finishFloor) {
                        Text("Finish floor")
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: 48)
                    }
                    .buttonStyle(.bordered)
                    action("Next room", icon: "arrow.right", perform: nextRoom)
                }
            } else {
                Text("You’ve reached the \(Scan.roomLimit)-room limit.").font(.callout)
                action("Finish floor", icon: "checkmark", perform: finishFloor)
            }
        case .starting, .processing, .merging:
            HStack(spacing: 12) {
                ProgressView().tint(.white)
                if phase == .merging { Text("Aligning rooms…") }
                else if phase == .starting { Text("Starting camera…") }
                else { Text("Building room…") }
            }
            .frame(minHeight: 48)
            .accessibilityElement(children: .combine)
        case .closed:
            EmptyView()
        }
    }

    private func action(_ title: String, icon: String, perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            Label(title, systemImage: icon)
                .font(.headline)
                .frame(maxWidth: .infinity, minHeight: 48)
        }
        .buttonStyle(.borderedProminent)
        .tint(teal)
    }

    private func start() {
        guard capture == nil, rooms.isEmpty, phase != .closed, scenePhase == .active else { return }
        phase = .starting
        var preview: (@MainActor ([[Double]]?) -> Void)?
        if sharePreview, let onPreview {
            let enabled = $sharePreview
            preview = { walls in
                if enabled.wrappedValue { onPreview(walls) }
            }
        }
        capture = CaptureRun(connected: connected, preview: preview, receive: receive)
    }

    private func nextRoom() {
        guard phase == .review, let capture, rooms.count < Scan.roomLimit,
              scenePhase == .active, checkTracking(capture) else { return }
        phase = .starting
        capture.startRoom()
    }

    private func finishRoom() {
        guard phase == .scanning, let capture, scenePhase == .active, checkTracking(capture) else { return }
        phase = .processing
        capture.finishRoom()
    }

    private func checkTracking(_ capture: CaptureRun) -> Bool {
        guard connected else { return true }
        switch capture.tracking {
        case .lost:
            stop(.failed("Tracking was lost. Start a new scan to add more rooms."))
            return false
        case .limited:
            trackingHint = true
            return false
        case .normal:
            trackingHint = false
            return true
        }
    }

    private func finishFloor() {
        guard !rooms.isEmpty, phase != .closed, phase != .merging else { return }
        stop(.merging)
    }

    private func merge() async {
        guard !Task.isCancelled else { return }
        let completed = rooms
        do {
            let result: [CapturedRoom]
            if completed.count == 1 {
                result = completed
            } else {
                // StructureBuilder checks world-space compatibility. Never fall
                // back to concatenating unrelated coordinates when it fails.
                let builder = StructureBuilder(options: [.beautifyObjects])
                let floor = try await builder.capturedStructure(from: completed)
                guard !Task.isCancelled, phase == .merging else { return }
                guard floor.rooms.count == completed.count, floor.rooms.allSatisfy({ !$0.walls.isEmpty }) else {
                    phase = .failed("RoomPlan couldn’t keep every room. Remove the last room or retry.")
                    return
                }
                guard Set(floor.rooms.map(\.story)).count == 1 else {
                    phase = .failed("RoomPlan detected multiple levels. Capture one floor at a time.")
                    return
                }
                result = floor.rooms
            }
            let scans = try result.map { try Scan(room: $0) }
            guard !Task.isCancelled, phase == .merging else { return }
            phase = .closed
            onCapture(scans)
        } catch {
            guard !Task.isCancelled, phase == .merging else { return }
            phase = .failed("Couldn’t combine these rooms. \(error.localizedDescription)")
        }
    }

    private func requestCancel() {
        if rooms.isEmpty { cancel() }
        else { confirmDiscard = true }
    }

    private func cancel() {
        guard phase != .closed else { return }
        stop(.closed)
        onCancel()
    }

    private func stop(_ next: Phase) {
        let previous = capture
        capture = nil
        trackingHint = false
        phase = next
        previous?.stop()
    }

    private func receive(_ source: CaptureRun, _ event: ScanAttempt.Event) {
        guard source === capture else { return }
        switch event {
        case .started:
            if phase == .starting { phase = .scanning }
        case .ended:
            if phase != .processing {
                stop(.failed("The scan ended early. Try again in a well-lit room."))
            }
        case .failed(let message):
            stop(.failed(message))
        case .processed(let room):
            guard phase == .processing else { return }
            guard !room.walls.isEmpty else {
                stop(.failed("No walls were detected. Move slowly and include the corners of the room."))
                return
            }
            do {
                // Reject unsupported outlines before adding them to a floor.
                let scan = try Scan(room: room)
                if connected {
                    rooms.append(room)
                    if rooms.count == Scan.roomLimit { stop(.review) }
                    else { phase = .review }
                } else {
                    stop(.closed)
                    onCapture([scan])
                }
            } catch {
                stop(.failed(error.localizedDescription))
            }
        }
    }
}

private struct CaptureSurface: UIViewRepresentable {
    let capture: CaptureRun

    func makeCoordinator() -> CaptureRun { capture }
    func makeUIView(context: Context) -> RoomCaptureView { capture.makeView() }
    func updateUIView(_ uiView: RoomCaptureView, context: Context) {}

    static func dismantleUIView(_ uiView: RoomCaptureView, coordinator: CaptureRun) {
        coordinator.stop()
    }
}

/// One world-tracking session for the entire floor. A new run can only begin
/// with an empty list of rooms. We never try to resume a broken world map.
@MainActor
private final class CaptureRun: NSObject, ARSessionDelegate {
    enum Tracking { case normal, limited, lost }

    private let connected: Bool
    private let preview: (@MainActor ([[Double]]?) -> Void)?
    private let receive: @MainActor (CaptureRun, ScanAttempt.Event) -> Void
    private weak var view: RoomCaptureView?
    private var world: ARSession?
    private var origin: UUID?
    private var attempt: ScanAttempt?
    private var stopped = false

    init(connected: Bool, preview: (@MainActor ([[Double]]?) -> Void)?,
         receive: @escaping @MainActor (CaptureRun, ScanAttempt.Event) -> Void) {
        self.connected = connected
        self.preview = preview
        self.receive = receive
        super.init()
    }

    func makeView() -> RoomCaptureView {
        guard !stopped else { return RoomCaptureView(frame: .zero) }
        let surface: RoomCaptureView
        if connected {
            let session = ARSession()
            world = session
            session.delegate = self
            session.run(ARWorldTrackingConfiguration())
            surface = RoomCaptureView(frame: .zero, arSession: session)
        } else {
            surface = RoomCaptureView(frame: .zero)
        }
        view = surface
        startRoom()
        return surface
    }

    func startRoom() {
        guard !stopped, attempt == nil, let view else { return }
        let next = ScanAttempt(preview: preview) { [weak self] source, event in
            guard let self, source === self.attempt else { return }
            if case .processed = event { self.attempt = nil }
            self.receive(self, event)
        }
        attempt = next
        next.run(in: view)
    }

    var tracking: Tracking {
        guard let world, view?.captureSession?.arSession === world else { return .lost }
        if let origin, origin != world.identifier { return .lost }
        guard let frame = world.currentFrame else { return .limited }
        switch frame.camera.trackingState {
        case .normal: return .normal
        case .limited(.relocalizing), .notAvailable: return .lost
        default: return .limited
        }
    }

    func finishRoom() {
        if connected, origin == nil { origin = world?.identifier }
        attempt?.finish(keepTracking: connected)
        preview?(nil)
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        attempt?.cancel()
        attempt = nil
        preview?(nil)
        view?.captureSession?.delegate = nil
        view?.delegate = nil
        // Between rooms there is no running RoomCaptureSession left to stop.
        // Pause ARKit explicitly on every exit, including a cancelled merge.
        world?.pause()
        world = nil
        view = nil
    }

    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        interrupt("The camera was interrupted. Start a new scan to add more rooms.")
    }

    nonisolated func session(_ session: ARSession, didFailWithError error: Error) {
        interrupt(error.localizedDescription)
    }

    nonisolated func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
        if case .limited(.relocalizing) = camera.trackingState {
            interrupt("Tracking was lost. Start a new scan to add more rooms.")
        }
    }

    private nonisolated func interrupt(_ reason: String) {
        Task { @MainActor [weak self] in
            guard let self, !self.stopped else { return }
            self.receive(self, .failed(reason))
        }
    }
}

/// One delegate per attempt. RoomPlan owns post-processing. The session
/// delegate reports lifecycle events and provisional wall positions.
@objc(SitefoldScanAttempt)
private final class ScanAttempt: NSObject, RoomCaptureViewDelegate, RoomCaptureSessionDelegate {
    enum Event {
        case started, ended
        case failed(String)
        case processed(CapturedRoom)
    }

    @MainActor private weak var view: RoomCaptureView?
    @MainActor private var running = false
    @MainActor private var retired = false
    private let receive: @MainActor (ScanAttempt, Event) -> Void
    private let preview: (@MainActor ([[Double]]?) -> Void)?
    private let lock = NSLock()
    private var processNextResult = false
    private var decided = false
    private var lastPreview = -Double.infinity

    init(preview: (@MainActor ([[Double]]?) -> Void)?,
         receive: @escaping @MainActor (ScanAttempt, Event) -> Void) {
        self.preview = preview
        self.receive = receive
        super.init()
    }

    // RoomCaptureViewDelegate inherits NSCoding. Live sessions are transient.
    required init?(coder: NSCoder) { return nil }
    func encode(with coder: NSCoder) {}

    @MainActor
    func run(in view: RoomCaptureView) {
        guard !retired, !running else { return }
        guard let session = view.captureSession else {
            send(.failed("The camera couldn’t start. Close the scanner and try again."))
            return
        }
        self.view = view
        view.delegate = self
        session.delegate = self
        view.isModelEnabled = true
        var configuration = RoomCaptureSession.Configuration()
        configuration.isCoachingEnabled = true
        running = true
        session.run(configuration: configuration)
    }

    @MainActor
    func finish(keepTracking: Bool) {
        guard running else { return }
        running = false
        lock.withLock { processNextResult = true }
        view?.captureSession?.stop(pauseARSession: !keepTracking)
    }

    @MainActor
    func cancel() {
        retired = true
        lock.withLock { processNextResult = false }
        if running {
            running = false
            view?.captureSession?.stop(pauseARSession: true)
        }
        view = nil
    }

    private func send(_ event: Event) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            if case .ended = event { self.running = false }
            if case .failed = event { self.running = false }
            self.receive(self, event)
        }
    }

    func captureSession(_ session: RoomCaptureSession, didStartWith configuration: RoomCaptureSession.Configuration) {
        send(.started)
    }

    func captureSession(_ session: RoomCaptureSession, didUpdate room: CapturedRoom) {
        guard let preview else { return }
        let now = ProcessInfo.processInfo.systemUptime
        let due = lock.withLock {
            guard now - lastPreview >= 0.5 else { return false }
            lastPreview = now
            return true
        }
        guard due else { return }
        let walls = room.walls.prefix(64).compactMap { wall -> [Double]? in
            guard wall.curve == nil, wall.dimensions.x.isFinite, wall.dimensions.x >= 0.1 else { return nil }
            let span = Scan.Span(wall.transform.columns, width: wall.dimensions.x)
            let coordinates = [span.a.x, span.a.y, span.b.x, span.b.y]
            guard coordinates.allSatisfy({ $0.isFinite && abs($0) <= 10000 }) else { return nil }
            return coordinates.map { Double($0) }
        }
        Task { @MainActor [weak self] in
            guard let self, self.running, !self.retired else { return }
            preview(walls)
        }
    }

    func captureSession(_ session: RoomCaptureSession, didEndWith data: CapturedRoomData, error: Error?) {
        if let error { send(.failed(error.localizedDescription)) }
        else { send(.ended) }
    }

    func captureView(shouldPresent roomDataForProcessing: CapturedRoomData, error: Error?) -> Bool {
        // This synchronous decision can't wait for an asynchronous main-actor hop.
        let requested: Bool? = lock.withLock {
            guard !decided else { return nil }
            decided = true
            return processNextResult
        }
        guard let requested else { return false }
        if let error {
            send(.failed(error.localizedDescription))
            return false
        }
        // A Finish tap can arrive before the main actor receives the early end.
        // Returning false means there will be no processed result to wait for.
        if !requested {
            send(.failed("The scan ended early. Try again in a well-lit room."))
        }
        return requested
    }

    func captureView(didPresent processedResult: CapturedRoom, error: Error?) {
        if let error { send(.failed(error.localizedDescription)) }
        else { send(.processed(processedResult)) }
    }
}
