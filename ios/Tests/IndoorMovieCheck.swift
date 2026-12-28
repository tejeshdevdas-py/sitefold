import AVFoundation
import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import Metal

@main
struct IndoorMovieCheck {
    static func main() async throws {
        guard (2...3).contains(CommandLine.arguments.count) else {
            throw RoomIssue("Pass the directory of rendered indoor BMPs")
        }
        let files = FileManager.default
        let source = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let views = try files.contentsOfDirectory(at: source, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "bmp" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        try check(views.count == 64, "Expected 64 rendered room views, got \(views.count)")

        let work = files.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try files.createDirectory(at: work, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: work) }
        let movie = work.appendingPathComponent("indoor.mp4")
        try await writeMovie(views, to: movie)
        let frames = try await RecognitionMovie.extract(movie, into: work) { _ in }
        try check(frames.count == views.count, "Expected all \(views.count) room views, extracted \(frames.count)")
        print("Extracted \(frames.count) keyframes from the indoor H.264 movie")

        let worker = RoomPhotos(forceCPU: MTLCreateSystemDefaultDevice() == nil)
        let room = try await worker.reconstructForReview(images: frames, isMovie: true) { stage, progress in
            if progress > 0.4 { print(stage) }
        }
        try check(room.recognition.isMovie, "The room review must identify its movie source")
        let lengths = room.fit.lengths
        guard lengths.count == 4, let reference = lengths.indices.max(by: { lengths[$0] < lengths[$1] }) else {
            throw RoomIssue("Expected four supported walls, got \(lengths)")
        }
        let scale = try room.fit.factor(reference: reference, metres: 5.2, photos: true)
        let measured = lengths.map { $0 * scale }.sorted()
        print("After a 5.2 m reference, movie walls measured \(measured) m")
        for (estimate, truth) in zip(measured, [4.0, 4.0, 5.2, 5.2]) {
            try check(abs(estimate - truth) <= 0.18, "Movie wall lengths \(measured) exceed 0.18 m tolerance")
        }
        if CommandLine.arguments.count == 3 {
            let folder = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
            var scan = try room.fit.scan(photos: true, reference: reference, metres: 5.2)
            scan.name = "Studio Video"
            scan.camera?.capture = "video"
            try Data(scan.json().utf8).write(to: folder.appendingPathComponent("Studio-Video.sitefold-room.json"))
            try files.copyItem(at: movie, to: folder.appendingPathComponent("Studio-Video.mp4"))
        }
    }

    private static func check(_ condition: Bool, _ message: String) throws {
        guard condition else { throw RoomIssue(message) }
    }

    private static func writeMovie(_ views: [URL], to url: URL) async throws {
        let width = 800, height = 600
        let framesPerSecond: Int32 = 6
        let repeats = Int(framesPerSecond / 2)
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: width,
            AVVideoHeightKey: height,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: 16_000_000,
                AVVideoExpectedSourceFrameRateKey: framesPerSecond,
                AVVideoMaxKeyFrameIntervalKey: repeats,
                AVVideoAllowFrameReorderingKey: false
            ]
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: width,
            kCVPixelBufferHeightKey as String: height
        ])
        try check(writer.canAdd(input), "Cannot write indoor H.264 input")
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? RoomIssue("Cannot start indoor H.264 writer") }
        writer.startSession(atSourceTime: .zero)
        guard let pool = adaptor.pixelBufferPool else { throw RoomIssue("No H.264 encoder buffer pool") }

        for (i, view) in views.enumerated() {
            let buffer = try autoreleasepool { try pixels(view, width: width, height: height, pool: pool) }
            for repeatIndex in 0..<repeats {
                for _ in 0..<500 where !input.isReadyForMoreMediaData {
                    if let error = writer.error { throw error }
                    try await Task.sleep(nanoseconds: 2_000_000)
                }
                try check(input.isReadyForMoreMediaData, "Indoor H.264 encoder stalled")
                let time = CMTime(value: Int64(i * repeats + repeatIndex), timescale: framesPerSecond)
                guard adaptor.append(buffer, withPresentationTime: time) else {
                    throw writer.error ?? RoomIssue("Cannot write indoor H.264 frame")
                }
            }
        }
        writer.endSession(atSourceTime: CMTime(value: Int64(views.count * repeats), timescale: framesPerSecond))
        input.markAsFinished()
        await writer.finishWriting()
        if let error = writer.error { throw error }
        try check(writer.status == .completed, "Indoor H.264 fixture was not written")
    }

    private static func pixels(_ view: URL, width: Int, height: Int, pool: CVPixelBufferPool) throws -> CVPixelBuffer {
        guard let source = CGImageSourceCreateWithURL(view as CFURL, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              image.width == width, image.height == height else {
            throw RoomIssue("Cannot decode indoor view \(view.lastPathComponent) at \(width)×\(height)")
        }
        var pixelBuffer: CVPixelBuffer?
        let result = CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &pixelBuffer)
        guard result == kCVReturnSuccess, let buffer = pixelBuffer else {
            throw RoomIssue("Cannot allocate indoor H.264 frame")
        }
        guard CVPixelBufferLockBaseAddress(buffer, []) == kCVReturnSuccess else {
            throw RoomIssue("Cannot access indoor H.264 pixels")
        }
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        guard let base = CVPixelBufferGetBaseAddress(buffer),
              let context = CGContext(data: base, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue |
                                          CGImageAlphaInfo.noneSkipFirst.rawValue) else {
            throw RoomIssue("Cannot draw indoor H.264 frame")
        }
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return buffer
    }
}
