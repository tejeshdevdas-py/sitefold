import SwiftUI

/// The bundled editor asks for one exterior. The system picker grants access
/// only to the user's selection. The resulting mesh stays on this device.
@MainActor
struct PhotoCapture: View {
    let onFinish: (Result<String?, Error>) -> Void

    static func cleanUpPreviousSession() {
        #if !targetEnvironment(simulator)
        PhotoFiles.removeAbandoned()
        #endif
    }

    var body: some View {
        #if targetEnvironment(simulator)
        unavailable
        #else
        if PhotogrammetrySession.isSupported, PhotogrammetrySession.limits.maximumNumberOfInputImages >= 6 {
            ExteriorInput(onFinish: onFinish)
        } else {
            unavailable
        }
        #endif
    }

    private var unavailable: some View {
        VStack(spacing: 18) {
            Image(systemName: "camera.viewfinder").font(.largeTitle)
            Text("On-device reconstruction unavailable")
                .font(.title2.bold())
            Text("Use a physical iPhone or iPad that supports RealityKit Object Capture. You can still open existing models in Sitefold.")
                .foregroundStyle(.secondary)
            Button("Close") { onFinish(.success(nil)) }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
            #if targetEnvironment(simulator) && DEBUG
            // Only the UI test runner supplies a model. Start at the USDZ
            // boundary so the native decoder, reply and WebKit worker all run.
            if let fixture = ProcessInfo.processInfo.environment["SITEFOLD_TEST_USDZ"],
               let archive = Data(base64Encoded: fixture) {
                Button("Use test model") {
                    let url = FileManager.default.temporaryDirectory
                        .appendingPathComponent(UUID().uuidString).appendingPathExtension("usdz")
                    defer { try? FileManager.default.removeItem(at: url) }
                    onFinish(Result {
                        try archive.write(to: url)
                        return try PhotoMesh.convert(url: url, photoCount: 12, notices: ["Synthetic exterior."])
                    })
                }
            }
            #endif
        }
        .multilineTextAlignment(.center)
        .padding(28)
    }
}

#if !targetEnvironment(simulator)
import AVFoundation
import ImageIO
import PhotosUI
import RealityKit
import UniformTypeIdentifiers
import UIKit

private struct PhotoFailure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

// Hold the directory until both the camera and the worker have let it go.
// Every capture, including a retry after cancellation, gets a fresh directory.
private final class PhotoFiles: Sendable {
    private static let parent = FileManager.default.temporaryDirectory
        .appendingPathComponent("SitefoldPhotoCapture", isDirectory: true)

    static func removeAbandoned() {
        // Snapshot only the previous process's UUIDs, before a new scene
        // can start recording. A force quit may have bypassed deinit.
        let urls = (try? FileManager.default.contentsOfDirectory(
            at: parent, includingPropertiesForKeys: nil)) ?? []
        DispatchQueue.global(qos: .utility).async {
            for url in urls where UUID(uuidString: url.lastPathComponent) != nil {
                try? FileManager.default.removeItem(at: url)
            }
        }
    }

    let root: URL
    var images: URL { root.appendingPathComponent("Images", isDirectory: true) }
    var checkpoints: URL { root.appendingPathComponent("Checkpoints", isDirectory: true) }
    var model: URL { root.appendingPathComponent("Exterior.usdz") }

    init() throws {
        let directory = Self.parent.appendingPathComponent(UUID().uuidString, isDirectory: true)
        root = directory
        try FileManager.default.createDirectory(at: images, withIntermediateDirectories: true)
    }

    deinit {
        let directory = root
        DispatchQueue.global(qos: .utility).async { try? FileManager.default.removeItem(at: directory) }
    }
}

private struct PhotoProgress: Sendable {
    let label: String
    var fraction: Double? = nil
}

private enum PhotoInput: Sendable {
    case photo(PhotosPickerItem)
    case file(URL)

    func load() async throws -> Data? {
        switch self {
        case .photo(let item):
            return try await item.loadTransferable(type: Data.self)
        case .file(let url):
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let metadata = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            guard metadata.isRegularFile == true, let size = metadata.fileSize,
                  size > 0, size <= 64 * 1024 * 1024 else {
                throw PhotoFailure("Choose individual image files up to 64 MB each.")
            }
            return try Data(contentsOf: url)
        }
    }
}

@MainActor
private struct ExteriorInput: View {
    let onFinish: (Result<String?, Error>) -> Void
    @Environment(\.scenePhase) private var scenePhase
    @State private var selected: [PhotosPickerItem] = []
    @State private var choosingFiles = false
    @State private var showingStorage = false
    @State private var savedPreview: String?
    @State private var fullResolution: Bool = {
        if #available(iOS 26, *) { return true }
        return false
    }()
    @State private var processor = PhotoProcessor()
    @State private var camera: ObjectCaptureSession?
    @State private var files: PhotoFiles?
    @State private var job: Task<Void, Never>?
    @State private var progress: PhotoProgress?
    @State private var finished = false
    @State private var restoreIdleTimer: Bool?

    private var cameraLimit: Int { min(120, PhotogrammetrySession.limits.maximumNumberOfInputImages) }
    private var limit: Int { fullResolution ? 400 : cameraLimit }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Exterior scan").font(.headline).accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Cancel") { close(.success(nil)) }.frame(minHeight: 44)
            }
            .padding(.horizontal)
            Divider()
            if #available(iOS 18.0, *), let camera {
                AreaScan(session: camera, limit: cameraLimit, completed: captured, failed: fail)
            } else if let progress {
                VStack(spacing: 18) {
                    if let fraction = progress.fraction {
                        ProgressView(value: fraction)
                            .accessibilityLabel(progress.label)
                        Text(fraction, format: .percent.precision(.fractionLength(0)))
                            .font(.title.monospacedDigit())
                    } else {
                        ProgressView().controlSize(.large)
                    }
                    Text(progress.label).font(.headline)
                    Text("Keep Sitefold open while it processes the photos on this device.")
                        .foregroundStyle(.secondary)
                }
                .multilineTextAlignment(.center)
                .padding(28)
                .frame(maxWidth: 480, maxHeight: .infinity)
            } else {
                instructions
            }
        }
        .interactiveDismissDisabled()
        .sheet(isPresented: $showingStorage, onDismiss: {
            // Return through the normal transfer and alignment review only
            // after the storage sheet has left the presentation stack.
            guard let payload = savedPreview else { return }
            savedPreview = nil
            close(.success(payload))
        }) {
            SurveyStorage(selection: $savedPreview)
        }
        .tint(Color(red: 0, green: 0.47, blue: 0.39))
        .onChange(of: scenePhase) { _, phase in
            if phase == .background, progress != nil || camera != nil {
                fail(PhotoFailure("Reconstruction stopped when Sitefold entered the background. Keep the app open during capture and processing."))
            }
        }
        .onDisappear {
            if progress != nil || camera != nil { close(.success(nil)) }
        }
    }

    private var instructions: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Text("Capture the whole building")
                    .font(.title.bold())
                if #available(iOS 26, *) {
                    VStack(alignment: .leading, spacing: 10) {
                        Picker("Reconstruction", selection: $fullResolution) {
                            Text("Original resolution").tag(true)
                            Text("Quick").tag(false)
                        }
                        .pickerStyle(.segmented)
                        Text(fullResolution
                             ? "Sitefold matches original pixels for rooflines, balconies and large facades. Use photos in capture order. Large sets can take significant time and storage."
                             : "RealityKit makes a smaller model at reduced detail for a faster preview.")
                            .font(.subheadline)
                        if fullResolution {
                            Text("Up to 64 MP per image. Keep the app open and connect power. A 40-photo set at 12 MP needs at least 3.6 GB of working space.")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                } else {
                    Text("Quick reconstruction uses reduced detail. Original resolution needs iOS or iPadOS 26.")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                Label("Move between shots. Keep roughly three quarters of each view in the next photo.", systemImage: "square.on.square")
                Label("Connect all sides at corners. Include the ground, doors and windows to align with the interior.", systemImage: "building.2")
                Label("Include elevated views of the roof and both sides of projecting features.", systemImage: "house")
                VStack(spacing: 12) {
                    PhotosPicker(selection: $selected, maxSelectionCount: limit,
                                 selectionBehavior: .ordered, matching: .images,
                                 preferredItemEncoding: .current) {
                        Label("Choose photos", systemImage: "photo.on.rectangle")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .onChange(of: selected) { _, items in
                        guard !items.isEmpty else { return }
                        selected = []
                        reconstruct(items: items.map(PhotoInput.photo), count: items.count)
                    }
                    Button { choosingFiles = true } label: {
                        Label("Choose from Files", systemImage: "folder")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .fileImporter(isPresented: $choosingFiles, allowedContentTypes: [.image],
                                  allowsMultipleSelection: true) { selection in
                        switch selection {
                        case .success(let urls):
                            guard !urls.isEmpty else { return }
                            reconstruct(items: urls.map(PhotoInput.file), count: urls.count)
                        case .failure(let error):
                            if (error as NSError).code != NSUserCancelledError {
                                fail(PhotoFailure("Could not open the selected files. Save them locally and try again."))
                            }
                        }
                    }
                    if #available(iOS 18.0, *), ObjectCaptureSession.isSupported {
                        Button(action: startCamera) {
                            Label("Capture an area", systemImage: "camera.viewfinder")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        Text("Area capture works best at close range. Use photos for distant facades and rooflines.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .controlSize(.large)
                Text("Choose 6–\(limit) overlapping photos. Use photos already on this device to work offline. Hidden roof surfaces cannot be recovered.")
                    .font(.subheadline).foregroundStyle(.secondary)
                Text(fullResolution
                     ? "Your project includes a preview. Detailed geometry and full image textures stay in this app on this device until you delete them."
                     : "Temporary captures are discarded after processing or cancellation. The project keeps the fitted mesh and its textures.")
                    .font(.footnote).foregroundStyle(.secondary)
                Button("Manage detailed models") { showingStorage = true }
            }
            .frame(maxWidth: 520, alignment: .leading)
            .padding(24)
        }
    }

    private func keepAwake() {
        if restoreIdleTimer == nil { restoreIdleTimer = UIApplication.shared.isIdleTimerDisabled }
        UIApplication.shared.isIdleTimerDisabled = true
    }

    @available(iOS 18.0, *)
    private func startCamera() {
        guard progress == nil, !finished else { return }
        progress = PhotoProgress(label: "Preparing the camera")
        job = Task {
            let allowed = await AVCaptureDevice.requestAccess(for: .video)
            guard !Task.isCancelled, !finished else { return }
            guard allowed else {
                return fail(PhotoFailure("Allow camera access in Settings or choose existing photos."))
            }
            do {
                keepAwake()
                let workspace = try PhotoFiles()
                files = workspace
                var configuration = ObjectCaptureSession.Configuration()
                configuration.checkpointDirectory = workspace.checkpoints
                configuration.isOverCaptureEnabled = false
                let session = ObjectCaptureSession()
                camera = session
                session.start(imagesDirectory: workspace.images, configuration: configuration)
            } catch { fail(error) }
        }
    }

    private func captured(_ count: Int) {
        guard camera != nil, files != nil, !finished else { return }
        camera = nil
        reconstruct(items: [], count: count)
    }

    private func reconstruct(items: [PhotoInput], count: Int) {
        guard !finished else { return }
        guard (6...limit).contains(count) else {
            return fail(PhotoFailure("Select 6–\(limit) overlapping building photos."))
        }
        keepAwake()
        progress = PhotoProgress(label: "Preparing \(count) photos")
        job = Task {
            do {
                let workspace = try files ?? PhotoFiles()
                let result = try await processor.build(files: workspace, items: items, count: count,
                                                       fullResolution: fullResolution) { step in
                    if !finished { progress = step }
                }
                try Task.checkCancellation()
                close(.success(result))
            } catch is CancellationError {
                close(.success(nil))
            } catch { fail(error) }
        }
    }

    private func fail(_ error: Error) { close(.failure(error)) }

    private func close(_ result: Result<String?, Error>) {
        guard !finished else { return }
        finished = true
        job?.cancel()
        job = nil
        camera?.cancel()
        camera = nil
        Task { await processor.cancel() }
        files = nil
        if let restoreIdleTimer { UIApplication.shared.isIdleTimerDisabled = restoreIdleTimer }
        onFinish(result)
    }
}

@available(iOS 18.0, *)
@MainActor
private struct AreaScan: View {
    let session: ObjectCaptureSession
    let limit: Int
    let completed: (Int) -> Void
    let failed: (Error) -> Void
    @State private var finishing = false

    private var maximum: Int { min(limit, session.maximumNumberOfInputImages) }

    private var hint: String {
        if session.feedback.contains(.environmentTooDark) { return "Find more light before continuing." }
        if session.feedback.contains(.movingTooFast) { return "Slow down to keep the images sharp." }
        if session.feedback.contains(.objectTooClose) { return "Step farther from the surface." }
        if session.feedback.contains(.objectTooFar) { return "Move closer to the surface." }
        return "Move slowly across the facade. Overlap corners to connect adjacent sides."
    }

    var body: some View {
        VStack(spacing: 0) {
            ObjectCaptureView(session: session).hideObjectReticle()
            VStack(spacing: 12) {
                switch session.state {
                case .ready:
                    Text("Frame a textured section of wall. The camera will take overlapping shots as you move.")
                    // Starting directly from .ready opts into area capture.
                    Button("Start area capture") { session.startCapturing() }
                        .buttonStyle(.borderedProminent)
                case .capturing:
                    Text(hint).font(.subheadline)
                    Text("\(session.numberOfShotsTaken) of \(maximum) photos").monospacedDigit()
                    HStack {
                        Button("Take photo") { session.requestImageCapture() }
                            .buttonStyle(.bordered)
                            .disabled(!session.canRequestImageCapture || finishing)
                        Button("Finish and build") { finish() }
                            .buttonStyle(.borderedProminent)
                            .disabled(session.numberOfShotsTaken < 6 || finishing)
                    }
                case .finishing, .completed:
                    ProgressView("Saving photographs")
                default:
                    ProgressView("Preparing the camera")
                }
            }
            .multilineTextAlignment(.center)
            .controlSize(.large)
            .padding()
        }
        .onChange(of: session.numberOfShotsTaken) { _, count in
            if count >= maximum { finish() }
        }
        .onChange(of: session.state, initial: true) { _, state in
            switch state {
            case .completed: completed(session.numberOfShotsTaken)
            case .failed(let error): failed(error)
            default: break
            }
        }
    }

    private func finish() {
        guard !finishing, session.state == .capturing else { return }
        finishing = true
        session.finish()
    }
}

// I/O, image preparation, RealityKit and mesh conversion stay off the UI actor.
// Process picker items one at a time to bound memory even for a long sequence.
private actor PhotoProcessor {
    typealias Update = @MainActor @Sendable (PhotoProgress) -> Void
    private var active: PhotogrammetrySession?

    func cancel() { active?.cancel() }

    func build(files: PhotoFiles, items: [PhotoInput], count: Int, fullResolution: Bool,
               update: @escaping Update) async throws -> String {
        if fullResolution {
            guard #available(iOS 26, *) else { throw PoseError.unsupported }
            return try await detailed(files: files, items: items, count: count, update: update)
        }
        var notices: [String] = []
        if !items.isEmpty {
            var resized = 0
            let maximum = PhotogrammetrySession.limits.maximumInputImageDimension
            for (index, item) in items.enumerated() {
                try Task.checkCancellation()
                await update(PhotoProgress(label: "Preparing photo \(index + 1) of \(count)",
                                           fraction: Double(index) / Double(count)))
                let base = files.images.appendingPathComponent(String(format: "%04d", index))
                guard let data = try await item.load() else {
                    throw PhotoFailure("Photo \(index + 1) is unavailable. Download the original to this device and retry.")
                }
                try Task.checkCancellation()
                let converted = try autoreleasepool {
                    try Self.prepare(data, at: base, limit: maximum)
                }
                if converted { resized += 1 }
            }
            if resized > 0 {
                notices.append("Converted \(resized) photos to fit the image formats and dimensions supported by this device.")
            }
        }
        try Task.checkCancellation()
        await update(PhotoProgress(label: "Matching camera views"))
        let report = try await solve(files: files, useCheckpoints: items.isEmpty, update: update)
        try Task.checkCancellation()
        guard count - report.skipped >= 3 else {
            throw PhotoFailure("Too few usable camera views. Capture more overlapping photos from different positions.")
        }
        if report.skipped > 0 {
            notices.append("RealityKit skipped \(report.skipped) photos. Check for missing surfaces.")
        }
        if report.reduced {
            notices.append("RealityKit reduced image resolution to fit this device.")
        }
        if report.incomplete {
            notices.append("Some views did not stitch together. Check the entire exterior for gaps.")
        }
        await update(PhotoProgress(label: "Preparing the textured mesh"))
        try Task.checkCancellation()
        return try PhotoMesh.convert(url: files.model, photoCount: count, skipped: report.skipped, notices: notices)
    }

    @available(iOS 26, *)
    private func detailed(files: PhotoFiles, items: [PhotoInput], count: Int,
                          update: @escaping Update) async throws -> String {
        var originals = [URL]()
        if items.isEmpty {
            let entries = try FileManager.default.contentsOfDirectory(at: files.images,
                includingPropertiesForKeys: nil, options: .skipsHiddenFiles)
            originals = entries.filter {
                ["jpg", "jpeg", "heic", "heif", "png", "tiff", "tif"].contains($0.pathExtension.lowercased())
            }.sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
            guard originals.count == count else {
                throw PhotoFailure("Some captured originals are missing. Finish saving the photos and try again.")
            }
        } else {
            for (index, item) in items.enumerated() {
                try Task.checkCancellation()
                await update(PhotoProgress(label: "Saving original \(index+1) of \(count)",
                                           fraction: 0.05 * Double(index) / Double(count)))
                guard let data = try await item.load() else { throw PoseError.image }
                let url = files.images.appendingPathComponent(String(format: "%04d.image", index))
                try data.write(to: url, options: .atomic)
                originals.append(url)
            }
        }
        let solver = SurveyPoses()
        let solution = try await withTaskCancellationHandler {
            try await solver.solve(images: originals, work: files.root) { progress in
                await update(PhotoProgress(label: "Calibrating overlapping views", fraction: 0.05 + progress * 0.15))
            }
        } onCancel: { Task { await solver.cancel() } }
        try Task.checkCancellation()
        return try await SurveyReconstruction.reconstruct(cameras: solution.cameras, photos: count,
            warnings: solution.warnings, work: files.root) { label, fraction in
                await update(PhotoProgress(label: label, fraction: fraction))
            }
    }

    private func solve(files: PhotoFiles, useCheckpoints: Bool, update: Update) async throws
        -> (skipped: Int, reduced: Bool, incomplete: Bool) {
        var settings = PhotogrammetrySession.Configuration()
        if useCheckpoints { settings.checkpointDirectory = files.checkpoints }
        settings.isObjectMaskingEnabled = false
        if #available(iOS 18.0, *) { settings.ignoreBoundingBox = true }
        let session = try PhotogrammetrySession(input: files.images, configuration: settings)
        active = session
        defer {
            if session.isProcessing { session.cancel() }
            active = nil
        }
        try Task.checkCancellation()
        try session.process(requests: [.modelFile(url: files.model, detail: .reduced)])
        var rejected = Set<Int>()
        var reduced = false
        var incomplete = false
        var written = false
        for try await output in session.outputs {
            try Task.checkCancellation()
            switch output {
            case .invalidSample(let id, _), .skippedSample(let id):
                rejected.insert(id)
            case .automaticDownsampling:
                reduced = true
            case .stitchingIncomplete:
                incomplete = true
            case .requestProgress(_, let fraction):
                await update(PhotoProgress(label: "Reconstructing the exterior", fraction: min(1, max(0, fraction))))
            case .requestError(_, let error):
                throw PhotoFailure("Reconstruction failed. \(error.localizedDescription) Try clearer, overlapping views.")
            case .requestComplete:
                written = true
            case .processingCancelled:
                throw CancellationError()
            case .processingComplete:
                guard written, FileManager.default.fileExists(atPath: files.model.path) else {
                    throw PhotoFailure("No exterior was reconstructed. Include adjoining sides and more shared detail.")
                }
                return (rejected.count, reduced, incomplete)
            default:
                break
            }
        }
        throw PhotoFailure("Reconstruction ended before a model was written.")
    }

    // Keep originals, including their calibration data, whenever possible.
    // RealityKit rejects inputs exceeding its device-specific dimension limit.
    private static func prepare(_ data: Data, at base: URL, limit: Int) throws -> Bool {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              min(width, height) >= 128, let type = CGImageSourceGetType(source) else {
            throw PhotoFailure("One of the selected photos is unreadable or too small.")
        }
        let extensions = ["public.jpeg": "jpg", "public.heic": "heic", "public.heif": "heif", "public.png": "png"]
        if let suffix = extensions[type as String], max(width, height) <= limit {
            try data.write(to: base.appendingPathExtension(suffix), options: .atomic)
            return false
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: limit
        ]
        let target = base.appendingPathExtension("jpg")
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let writer = CGImageDestinationCreateWithURL(target as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw PhotoFailure("Could not resize a photo for reconstruction.")
        }
        CGImageDestinationAddImage(writer, image, [kCGImageDestinationLossyCompressionQuality: 0.95] as CFDictionary)
        guard CGImageDestinationFinalize(writer) else {
            throw PhotoFailure("Could not save an input image. Check free space and retry.")
        }
        return true
    }
}
#endif
