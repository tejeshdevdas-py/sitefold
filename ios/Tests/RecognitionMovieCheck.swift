import AVFoundation
import CoreGraphics
import CoreVideo
import Foundation
import ImageIO

@main
struct RecognitionMovieCheck {
    static func main() async throws {
        let files = FileManager.default
        let directory = files.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory: true)
        try files.createDirectory(at: directory,withIntermediateDirectories: false)
        defer { try? files.removeItem(at: directory) }
        let moving = directory.appendingPathComponent("translated.mov")
        try await writeMovie(moving,type: .mov,moving: true)
        let frames = try await RecognitionMovie.extract(moving,into: directory) { _ in }
        try check((6...64).contains(frames.count),"Moving MOV must supply bounded local keyframes")
        var timestamps = [Int]()
        for frame in frames {
            guard let source = CGImageSourceCreateWithURL(frame as CFURL,nil),
                  let decoded = CGImageSourceCreateImageAtIndex(source,0,nil) else {
                throw NSError(domain: "Extracted frame is not a JPEG",code: 1)
            }
            try check(decoded.width == 192 && decoded.height == 256,"Movie rotation must be applied")
            timestamps.append(try brightness(decoded))
        }
        try check(timestamps.last! > timestamps.first!+30, "The retained frames must reach the end of the clip")
        let still = directory.appendingPathComponent("still.mp4")
        try await writeMovie(still,type: .mp4,moving: false)
        do {
            _ = try await RecognitionMovie.extract(still,into: directory) { _ in }
            throw NSError(domain: "Static MP4 must not produce an apparent multi-view reconstruction",code: 1)
        } catch RecognitionMovie.Failure.coverage {}
        print("Passed MOV/MP4 H.264 decode, orientation, full-duration keyframe selection, and static rejection")
    }

    private static func check(_ condition: Bool, _ message: String) throws {
        guard condition else { throw NSError(domain: message,code: 1) }
    }

    private static func brightness(_ image: CGImage) throws -> Int {
        guard let context = CGContext(data: nil,width: 1,height: 1,bitsPerComponent: 8,bytesPerRow: 1,
                                      space: CGColorSpaceCreateDeviceGray(),bitmapInfo: CGImageAlphaInfo.none.rawValue),
              let data = context.data else { throw NSError(domain: "Could not read extracted frame",code: 1) }
        context.interpolationQuality = .high
        context.draw(image,in: CGRect(x: 0,y: 0,width: 1,height: 1))
        return withExtendedLifetime(context) { Int(data.assumingMemoryBound(to: UInt8.self).pointee) }
    }

    private static func writeMovie(_ url: URL, type: AVFileType, moving: Bool) async throws {
        let width = 256, height = 192
        let writer = try AVAssetWriter(outputURL: url,fileType: type)
        let input = AVAssetWriterInput(mediaType: .video,outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height
        ])
        input.transform = CGAffineTransform(a: 0,b: 1,c: -1,d: 0,tx: CGFloat(height),ty: 0)
        let attributes: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: width,
            kCVPixelBufferHeightKey as String: height
        ]
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input,sourcePixelBufferAttributes: attributes)
        try check(writer.canAdd(input),"Cannot write H.264 test input")
        writer.add(input)
        try check(writer.startWriting(),"Could not start H.264 fixture")
        writer.startSession(atSourceTime: .zero)
        for frame in 0..<72 {
            for _ in 0..<500 where !input.isReadyForMoreMediaData {
                try await Task.sleep(nanoseconds: 2_000_000)
            }
            try check(input.isReadyForMoreMediaData,"Encoder stalled")
            guard let pool = adaptor.pixelBufferPool else { throw NSError(domain: "No encoder buffer pool",code: 1) }
            var buffer: CVPixelBuffer?
            let status = CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault,pool,&buffer)
            guard status == kCVReturnSuccess, let buffer else { throw NSError(domain: "Cannot allocate pixels",code: 1) }
            CVPixelBufferLockBaseAddress(buffer,[])
            guard let raw = CVPixelBufferGetBaseAddress(buffer) else {
                CVPixelBufferUnlockBaseAddress(buffer,[])
                throw NSError(domain: "Cannot draw fixture",code: 1)
            }
            let base = raw.assumingMemoryBound(to: UInt8.self)
            let stride = CVPixelBufferGetBytesPerRow(buffer)
            let motion = moving ? frame*3 : 0
            let exposure = moving && frame >= 50 ? 61 : 0
            for y in 0..<height {
                for x in 0..<width {
                    let a = (x+motion)/11, b = (y+motion/2)/9
                    let texture = ((a*2137) ^ (b*827) ^ (a*b*163)) % 136
                    let value = UInt8(texture+exposure+25)
                    let p = base.advanced(by: y*stride+x*4)
                    p[0] = value
                    p[1] = value
                    p[2] = value
                    p[3] = 255
                }
            }
            CVPixelBufferUnlockBaseAddress(buffer,[])
            try check(adaptor.append(buffer,withPresentationTime: CMTime(value: Int64(frame),timescale: 12)),
                      "Could not write H.264 frame")
        }
        input.markAsFinished()
        await writer.finishWriting()
        if let error = writer.error { throw error }
        try check(writer.status == .completed,"H.264 fixture was not written")
    }
}
