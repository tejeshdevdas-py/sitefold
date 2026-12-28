@preconcurrency import AVFoundation
import SwiftUI
import UIKit

private struct CameraFailure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

// The preview layer and rotation coordinator belong to the main actor. A
// single serial queue owns the session configuration and one pending photo.
final class LiveCamera: NSObject, AVCapturePhotoCaptureDelegate, @unchecked Sendable {
    typealias Shot = @MainActor @Sendable (Result<Data, Error>) -> Void
    private let queue = DispatchQueue(label: "Sitefold.LiveCamera", qos: .userInitiated)
    private let session = AVCaptureSession()
    private let output = AVCapturePhotoOutput()
    private let device: AVCaptureDevice
    private var stopped = false
    private var pending: Shot?
    private var frame: Data?
    @MainActor private weak var previewLayer: AVCaptureVideoPreviewLayer?
    @MainActor private var rotation: AVCaptureDevice.RotationCoordinator?
    @MainActor private var observation: NSKeyValueObservation?

    @MainActor static var available: Bool {
        UIImagePickerController.isCameraDeviceAvailable(.rear)
    }

    init(device: AVCaptureDevice? = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)) throws {
        guard let device else { throw CameraFailure("No rear camera is available. Choose existing photos.") }
        self.device = device
        super.init()
    }

    @MainActor fileprivate func connect(_ layer: AVCaptureVideoPreviewLayer,
                                        ready: @escaping @MainActor @Sendable (Error?) -> Void) {
        layer.videoGravity = .resizeAspect
        layer.session = session
        previewLayer = layer
        let coordinator = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: layer)
        rotation = coordinator
        observation = coordinator.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.new]) {
            [weak self] _, _ in
            guard let self else { return }
            DispatchQueue.main.async { self.orient() }
        }
        queue.async { [self] in
            guard !stopped else { return }
            do {
                try configure()
                session.startRunning()
                guard session.isRunning else {
                    throw CameraFailure("Could not start the camera. Close other camera apps and try again.")
                }
                DispatchQueue.main.async {
                    self.orient()
                    ready(nil)
                }
            } catch {
                DispatchQueue.main.async { ready(error) }
            }
        }
    }

    @MainActor private func orient() {
        guard let connection = previewLayer?.connection,
              let angle = rotation?.videoRotationAngleForHorizonLevelPreview,
              connection.isVideoRotationAngleSupported(angle) else { return }
        connection.videoRotationAngle = angle
    }

    private func configure() throws {
        let input = try AVCaptureDeviceInput(device: device)
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        if session.canSetSessionPreset(.photo) { session.sessionPreset = .photo }
        let unavailable = CameraFailure("The rear camera is unavailable. Choose existing photos.")
        guard session.canAddInput(input) else { throw unavailable }
        session.addInput(input)
        guard session.canAddOutput(output) else { throw unavailable }
        session.addOutput(output)
    }

    @MainActor func takePhoto(_ reply: @escaping Shot) {
        let angle = rotation?.videoRotationAngleForHorizonLevelCapture
        queue.async { [self] in
            guard !stopped else { return }
            guard pending == nil, session.isRunning, !session.isInterrupted,
                  let connection = output.connection(with: .video), connection.isActive else {
                DispatchQueue.main.async { reply(.failure(CameraFailure("Camera paused. Try again when the view returns."))) }
                return
            }
            if let angle, connection.isVideoRotationAngleSupported(angle) {
                connection.videoRotationAngle = angle
            }
            pending = reply
            frame = nil
            let settings = AVCapturePhotoSettings()
            output.capturePhoto(with: settings, delegate: self)
        }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto,
                     error: Error?) {
        let data = error == nil ? photo.fileDataRepresentation() : nil
        queue.async { [self] in
            if !stopped { frame = data }
        }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor resolvedSettings: AVCaptureResolvedPhotoSettings,
                     error: Error?) {
        queue.async { [self] in
            guard let reply = pending else { return }
            pending = nil
            let data = frame
            frame = nil
            DispatchQueue.main.async {
                if let data, error == nil { reply(.success(data)) }
                else { reply(.failure(error ?? CameraFailure("Could not take this photo. Try the shot again."))) }
            }
        }
    }

    @MainActor func stop() {
        observation = nil
        rotation = nil
        previewLayer = nil
        queue.async { [self] in
            guard !stopped else { return }
            stopped = true
            pending = nil
            frame = nil
            if session.isRunning { session.stopRunning() }
        }
    }
}

private struct Viewfinder: UIViewRepresentable {
    let camera: LiveCamera
    let ready: @MainActor @Sendable (Error?) -> Void

    final class Surface: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    }

    func makeUIView(context: Context) -> Surface {
        let surface = Surface()
        surface.backgroundColor = .black
        camera.connect(surface.layer as! AVCaptureVideoPreviewLayer) { error in ready(error) }
        return surface
    }

    func updateUIView(_ uiView: Surface, context: Context) {}
}

@MainActor
struct LiveCameraView: View {
    let camera: LiveCamera
    let count: Int
    let limit: Int
    let save: (Data) async throws -> Void
    let finish: () -> Void
    let failed: (Error) -> Void
    var interior = false
    @Environment(\.verticalSizeClass) private var vertical
    @State private var ready = false
    @State private var shooting = false
    @State private var closed = false
    @State private var problem: String?
    @State private var writing: Task<Void, Never>?

    var body: some View {
        let compact = vertical == .compact
        let layout = compact ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
        layout {
            Viewfinder(camera: camera) { error in
                guard !closed else { return }
                if let error { failed(error) }
                else { ready = true }
            }
            .overlay {
                if !ready { ProgressView("Opening camera").tint(.white).foregroundStyle(.white) }
            }
            VStack(spacing: 12) {
                Text("\(count) of \(limit) photos").font(.headline.monospacedDigit())
                Text(problem ?? hint).font(.subheadline)
                HStack {
                    Button(action: shoot) {
                        Label(shooting ? "Saving" : "Take photo", systemImage: "camera.fill")
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(!ready || shooting || count >= limit)
                    Button("Finish and build", action: finish)
                        .buttonStyle(.bordered)
                        .disabled(shooting || count < 6)
                }
                .controlSize(.large)
            }
            .multilineTextAlignment(.center)
            .padding()
            .frame(maxWidth: compact ? 300 : .infinity)
        }
        .onDisappear {
            closed = true
            writing?.cancel()
            camera.stop()
        }
    }

    private var hint: String {
        if count == limit { return "Photo limit reached. Finish to build the model." }
        if count < 6 { return "Take at least six photos. Move between shots and overlap about three quarters of each view." }
        if interior { return "Walk a loop. Include the floor, ceiling and both walls at each corner. Aim for 30–60 photos." }
        return "Connect views around corners. Include doors, windows and the roof from multiple angles."
    }

    private func shoot() {
        guard ready, !shooting, !closed, count < limit else { return }
        problem = nil
        shooting = true
        camera.takePhoto { result in
            guard !closed else { return }
            writing = Task {
                defer { shooting = false }
                do {
                    try Task.checkCancellation()
                    try await save(result.get())
                } catch is CancellationError {
                    return
                } catch {
                    problem = error.localizedDescription
                }
            }
        }
    }
}
