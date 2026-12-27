import Foundation
import RoomPlan
import SwiftUI

/// Presented after the host has checked device support and camera permission.
@MainActor
struct CaptureScanner: View {
    let onCapture: (CapturedRoom) -> Void
    let onCancel: () -> Void

    @Environment(\.scenePhase) private var scenePhase
    @State private var phase: Phase = .ready
    @State private var attempt: ScanAttempt?

    private enum Phase: Equatable {
        case ready, starting, scanning, processing, closed
        case failed(String)
    }

    private let teal = Color(red: 0, green: 125 / 255, blue: 104 / 255)
    private let slate = Color(red: 22 / 255, green: 41 / 255, blue: 47 / 255)

    init(onCapture: @escaping (CapturedRoom) -> Void, onCancel: @escaping () -> Void) {
        self.onCapture = onCapture
        self.onCancel = onCancel
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Room scan")
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Cancel", action: cancel)
                    .frame(minHeight: 44)
                    .disabled(phase == .closed)
                    .accessibilityHint("Closes the scanner and discards this scan.")
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 4)

            if let attempt {
                // Leave RoomPlan's coaching and miniature model unobstructed.
                CaptureSurface(attempt: attempt)
                    .id(ObjectIdentifier(attempt))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipped()
            } else if case .failed(let reason) = phase {
                ContentUnavailableView {
                    Label("Scan stopped", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(reason)
                }
            } else if phase == .ready {
                ContentUnavailableView {
                    Label("Scan one room", systemImage: "viewfinder")
                } description: {
                    Text("Start facing a corner. Move slowly and follow the prompts to capture each wall, window and doorway.")
                }
            } else {
                Spacer()
            }

            controls
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
        }
        .foregroundStyle(.white)
        .background(slate.ignoresSafeArea())
        .preferredColorScheme(.dark)
        .interactiveDismissDisabled()
        .accessibilityAction(.escape, cancel)
        .onChange(of: scenePhase) { _, next in
            guard next != .active, phase == .starting || phase == .scanning else { return }
            closeAttempt(.failed("The camera was interrupted. Start a new scan when you’re ready."))
        }
        .onDisappear { closeAttempt(.closed) }
    }

    @ViewBuilder
    private var controls: some View {
        switch phase {
        case .ready, .failed:
            action(phase == .ready ? "Start scan" : "Try again", icon: "viewfinder", perform: start)
        case .scanning:
            action("Finish scan", icon: "checkmark", perform: finish)
        case .starting, .processing:
            HStack(spacing: 12) {
                ProgressView().tint(.white)
                Text(phase == .starting ? "Starting camera…" : "Building room…")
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
        .disabled(scenePhase != .active)
        .frame(maxWidth: 460)
    }

    private func start() {
        guard attempt == nil, phase != .closed, scenePhase == .active else { return }
        phase = .starting
        attempt = ScanAttempt(receive: receive)
    }

    private func finish() {
        guard phase == .scanning, let attempt else { return }
        phase = .processing
        attempt.finish()
    }

    private func cancel() {
        guard phase != .closed else { return }
        closeAttempt(.closed)
        onCancel()
    }

    private func closeAttempt(_ next: Phase) {
        let previous = attempt
        attempt = nil
        phase = next
        previous?.cancel()
    }

    private func receive(_ source: ScanAttempt, _ event: ScanAttempt.Event) {
        // A stopped session can deliver its callbacks after a retry has begun.
        guard source === attempt else { return }
        switch event {
        case .started:
            if phase == .starting { phase = .scanning }
        case .ended:
            if phase != .processing {
                closeAttempt(.failed("The scan ended early. Try again in a well-lit room."))
            }
        case .failed(let message):
            closeAttempt(.failed(message))
        case .processed(let room):
            guard phase == .processing else { return }
            guard !room.walls.isEmpty else {
                closeAttempt(.failed("No walls were detected. Move slowly and include the corners of the room."))
                return
            }
            closeAttempt(.closed)
            onCapture(room)
        }
    }
}

private struct CaptureSurface: UIViewRepresentable {
    let attempt: ScanAttempt

    func makeCoordinator() -> ScanAttempt { attempt }

    func makeUIView(context: Context) -> RoomCaptureView {
        let view = RoomCaptureView(frame: .zero)
        context.coordinator.run(in: view)
        return view
    }

    func updateUIView(_ uiView: RoomCaptureView, context: Context) {}

    static func dismantleUIView(_ uiView: RoomCaptureView, coordinator: ScanAttempt) {
        coordinator.cancel()
        uiView.captureSession?.delegate = nil
        uiView.delegate = nil
    }
}

/// One delegate per attempt. RoomPlan owns post-processing. The session
/// delegate reports lifecycle events only and never builds a second room.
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
    private let lock = NSLock()
    private var processNextResult = false
    private var decided = false

    init(receive: @escaping @MainActor (ScanAttempt, Event) -> Void) {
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
    func finish() {
        guard running else { return }
        running = false
        lock.withLock { processNextResult = true }
        view?.captureSession?.stop(pauseARSession: true)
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
