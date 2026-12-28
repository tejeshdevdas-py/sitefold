import AVFoundation
import ImageIO
import Metal
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The system picker grants access only to selected photos. Capture never
/// writes to the photo library or asks for microphone access.
@MainActor
struct PhotoCapture: View {
    let onFinish: (Result<String?, Error>) -> Void

    static func cleanUpPreviousSession() {
        PhotoFiles.removeAbandoned()
    }

    private var canReconstruct: Bool {
        #if targetEnvironment(simulator) && DEBUG
        // Exercise the existing transfer fixture even on a Metal simulator.
        if ProcessInfo.processInfo.environment["SITEFOLD_TEST_USDZ"] != nil { return false }
        #endif
        return MTLCreateSystemDefaultDevice() != nil
    }

    var body: some View {
        if canReconstruct {
            ExteriorInput(onFinish: onFinish)
        } else {
            VStack(spacing: 18) {
                Image(systemName: "camera.viewfinder").font(.largeTitle)
                Text("On-device reconstruction unavailable")
                    .font(.title2.bold())
                Text("Reconstruction requires Metal graphics. You can still open existing projects in Sitefold.")
                    .foregroundStyle(.secondary)
                Button("Close") { onFinish(.success(nil)) }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                #if targetEnvironment(simulator) && DEBUG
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
}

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
                  size > 0, size <= 512 * 1024 * 1024 else {
                throw PhotoFailure("Choose individual image files up to 512 MB each.")
            }
            return try Data(contentsOf: url, options: .mappedIfSafe)
        }
    }
}

// The interior and exterior pickers share the same bounded, orientation-aware
// image preparation. Keep the temporary directory alive across the solve.
actor RoomImages {
    private let files: PhotoFiles
    private let processor = PhotoProcessor()
    private var images: [URL] = []

    init() throws { files = try PhotoFiles() }

    func add(_ data: Data) async throws {
        guard images.count < 100 else { throw RoomIssue("Use up to 100 room photos.") }
        let url = try await processor.prepare(data, index: images.count, files: files, fullResolution: false)
        try Task.checkCancellation()
        images.append(url)
    }

    func solve(picks: [PhotosPickerItem], urls: [URL], movie: URL? = nil,
               update: @escaping @Sendable (String,Double) async -> Void) async throws -> RecognizedRoom {
        if let movie {
            guard images.isEmpty, picks.isEmpty, urls.isEmpty else {
                throw RoomIssue("Choose one room video or a set of photos.")
            }
            let frames = try await RecognitionMovie.extract(movie, into: files.images) { fraction in
                await update("Selecting clear video frames", 0.12*fraction)
            }
            return try await RoomPhotos().reconstructForReview(images: frames, isMovie: true) { stage, progress in
                await update(stage, 0.12+0.88*progress)
            }
        }
        let items = picks.map(PhotoInput.photo) + urls.map(PhotoInput.file)
        guard (6...100).contains(images.count + items.count) else { throw RoomPhotos.Failure.count }
        for (i,item) in items.enumerated() {
            try Task.checkCancellation()
            await update("Opening photo \(i+1) of \(items.count)", 0.06 * Double(i)/Double(items.count))
            guard let data = try await item.load() else {
                throw RoomIssue("Save the photos locally before importing.")
            }
            try await add(data)
        }
        return try await RoomPhotos().reconstructForReview(images: images, isMovie: false) { stage, progress in
            await update(stage,0.06+progress*0.94)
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
    // Start conservatively on older hardware. Both modes are available.
    @State private var fullResolution = ProcessInfo.processInfo.physicalMemory >= 6_000_000_000
    @State private var processor = PhotoProcessor()
    @State private var camera: LiveCamera?
    @State private var shots: [URL] = []
    @State private var files: PhotoFiles?
    @State private var job: Task<Void, Never>?
    @State private var progress: PhotoProgress?
    @State private var finished = false
    @State private var restoreIdleTimer: Bool?

    private let limit = 400

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Exterior scan").font(.headline).accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Cancel") { close(.success(nil)) }.frame(minHeight: 44)
            }
            .padding(.horizontal)
            Divider()
            if let camera {
                LiveCameraView(camera: camera, count: shots.count, limit: limit,
                               save: saveShot, finish: finishCamera, failed: fail)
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
                VStack(alignment: .leading, spacing: 10) {
                    Picker("Reconstruction", selection: $fullResolution) {
                        Text("Original resolution").tag(true)
                        Text("Compact").tag(false)
                    }
                    .pickerStyle(.segmented)
                    Text(fullResolution
                         ? "Match the original pixels for fine rooflines, balconies and facade details. Use up to 64 MP per image."
                         : "Resize photos to at most 1,600 pixels on the long side before matching. Uses less memory and storage, with less detail in the mesh and textures.")
                    Text(fullResolution
                         ? "40 photos at 12 MP need at least 3.6 GB of working space. Try Compact on older devices."
                         : "Recommended on older devices. For a first scan, try 20–40 overlapping views.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                .font(.subheadline)
                Text("Choose 6–\(limit) views in capture order. Keep Sitefold open while it works.")
                    .font(.subheadline.weight(.medium))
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
                        reconstruct(items: items.map(PhotoInput.photo))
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
                            let ordered = urls.sorted {
                                $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending
                            }
                            reconstruct(items: ordered.map(PhotoInput.file))
                        case .failure(let error):
                            if (error as NSError).code != NSUserCancelledError {
                                fail(PhotoFailure("Could not open the selected files. Save them locally and try again."))
                            }
                        }
                    }
                    if LiveCamera.available {
                        Button(action: startCamera) {
                            Label("Take photos", systemImage: "camera.viewfinder")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                    }
                }
                .controlSize(.large)
                Text("Photos uses your selection order. Files uses filename order, such as 1, 2, 10. For offline use, choose images already on this device.")
                    .font(.footnote).foregroundStyle(.secondary)
                Text("The project keeps a preview. Detailed models and image textures stay on this device until deleted. Camera originals are temporary and won’t appear in Photos.")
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
                files = try PhotoFiles()
                camera = try LiveCamera()
                progress = nil
            } catch { fail(error) }
        }
    }

    private func saveShot(_ data: Data) async throws {
        guard let files, camera != nil, !finished else { throw CancellationError() }
        let url = try await processor.prepare(data, index: shots.count, files: files,
                                              fullResolution: fullResolution)
        try Task.checkCancellation()
        guard camera != nil, !finished else { throw CancellationError() }
        shots.append(url)
    }

    private func finishCamera() {
        guard let camera, !finished else { return }
        camera.stop()
        self.camera = nil
        reconstruct(items: [])
    }

    private func reconstruct(items: [PhotoInput]) {
        let count = items.isEmpty ? shots.count : items.count
        guard !finished else { return }
        guard (6...limit).contains(count) else {
            return fail(PhotoFailure("Select 6–\(limit) overlapping building photos."))
        }
        keepAwake()
        progress = PhotoProgress(label: "Preparing \(count) photos")
        job = Task {
            do {
                let workspace = try files ?? PhotoFiles()
                let result = try await processor.build(files: workspace, items: items, shots: shots,
                                                       fullResolution: fullResolution) { step in
                    // A second seed may register the same views again.
                    // Ignore delayed callbacks from an earlier phase too.
                    guard !finished, (step.fraction ?? 0) >= (progress?.fraction ?? 0) else { return }
                    progress = step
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
        camera?.stop()
        camera = nil
        files = nil
        if let restoreIdleTimer { UIApplication.shared.isIdleTimerDisabled = restoreIdleTimer }
        onFinish(result)
    }
}

// Prepare just one camera frame or imported image at a time off the UI actor.
// Live shots already have their final working dimensions when Finish is tapped.
private actor PhotoProcessor {
    typealias Update = @MainActor @Sendable (PhotoProgress) -> Void

    func build(files: PhotoFiles, items: [PhotoInput], shots: [URL], fullResolution: Bool,
               update: @escaping Update) async throws -> String {
        var images = shots
        for (index, item) in items.enumerated() {
            try Task.checkCancellation()
            await update(PhotoProgress(label: "Preparing photo \(index + 1) of \(items.count)",
                                       fraction: 0.05 * Double(index) / Double(items.count)))
            guard let data = try await item.load() else {
                throw PhotoFailure("Photo \(index + 1) is unavailable. Download the original to this device and retry.")
            }
            images.append(try prepare(data, index: index, files: files, fullResolution: fullResolution))
        }
        try Task.checkCancellation()
        await update(PhotoProgress(label: "Matching camera views", fraction: 0.05))
        let solution = try await SurveyPoses().solve(images: images) { progress in
            let label = progress < 0.30 ? "Finding image features"
                : progress < 0.77 ? "Matching overlapping views" : "Refining camera positions and lenses"
            await update(PhotoProgress(label: label, fraction: 0.05 + progress * 0.15))
        }
        try Task.checkCancellation()
        return try await SurveyReconstruction.reconstruct(cameras: solution.cameras, photos: images.count,
            warnings: solution.warnings, work: files.root, compact: !fullResolution,
            reprojection: solution.reprojection) { label, fraction in
                await update(PhotoProgress(label: label, fraction: fraction))
            }
    }

    func prepare(_ data: Data, index: Int, files: PhotoFiles, fullResolution: Bool) throws -> URL {
        try Task.checkCancellation()
        return try autoreleasepool {
            guard let source = CGImageSourceCreateWithData(data as CFData,
                        [kCGImageSourceShouldCache: false] as CFDictionary),
                  let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                  let width = properties[kCGImagePropertyPixelWidth] as? Int,
                  let height = properties[kCGImagePropertyPixelHeight] as? Int,
                  min(width, height) >= 128, max(width, height) <= 16_384, width * height <= 64_000_000 else {
                throw PhotoFailure("Photo \(index + 1) is unreadable or outside the supported range. Use up to 64 MP and 128–16,384 pixels per side.")
            }
            let base = files.images.appendingPathComponent(String(format: "%04d", index))
            if fullResolution || max(width, height) <= 1600 {
                let target = base.appendingPathExtension("image")
                try data.write(to: target, options: .atomic)
                return target
            }

            // Bake orientation into the resized pixels. Preserve the optical
            // focal lengths, without copying GPS, timestamps or device IDs.
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 1600
            ]
            let target = base.appendingPathExtension("jpg")
            guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
                  max(image.width, image.height) <= 1600, min(image.width, image.height) >= 128,
                  let writer = CGImageDestinationCreateWithURL(target as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
                throw PhotoFailure("Could not resize photo \(index + 1). Try a less panoramic view.")
            }
            var output: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: 0.96]
            if let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any] {
                var focal: [CFString: Any] = [:]
                focal[kCGImagePropertyExifFocalLength] = exif[kCGImagePropertyExifFocalLength]
                focal[kCGImagePropertyExifFocalLenIn35mmFilm] = exif[kCGImagePropertyExifFocalLenIn35mmFilm]
                output[kCGImagePropertyExifDictionary] = focal
            }
            try Task.checkCancellation()
            CGImageDestinationAddImage(writer, image, output as CFDictionary)
            guard CGImageDestinationFinalize(writer) else {
                throw PhotoFailure("Could not save an input image. Check free space and retry.")
            }
            return target
        }
    }
}
