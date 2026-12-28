import Foundation
import CoreGraphics
import ImageIO
import Metal
import simd

/// Feed image files alone into the same solver as the phone. Reference
/// extrinsics are used *after* estimation to score relative rotation and
/// baseline errors. The test never injects a camera into reconstruction.
@main
struct SurveyUnposed {
    static func main() async throws {
        let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let photos = (1...40).map { root.appendingPathComponent(String(format: "photos/IMG_%04d.jpg", $0)) }
        let solver = SurveyPoses()
        do {
            _ = try await solver.solve(images: Array(repeating: photos[0], count: 6)) { _ in }
            preconditionFailure("Accepted six copies of one viewpoint")
        } catch PoseError.disconnected {}
        do {
            let repeated = [0, 1, 19, 0, 1, 19].map { photos[$0] }
            _ = try await solver.solve(images: repeated) { _ in }
            preconditionFailure("Accepted three repeated viewpoints")
        } catch PoseError.disconnected {}
        let solved = try await solver.solve(images: photos) { _ in }
        let cameras = solved.cameras
        print("Recovered \(cameras.count) unposed views, RMS \(solved.reprojection) px")
        precondition(cameras.map(\.url) == photos && solved.reprojection < 0.9)
        try check(cameras)
        let cpu = MTLCreateSystemDefaultDevice() == nil
        _ = try await SurveyReconstruction.reconstruct(cameras: cameras, photos: photos.count,
            warnings: solved.warnings, work: root, forceCPU: cpu, reprojection: solved.reprojection,
            store: { _ in }) { label, _ in print(label) }
        let archive = root.appendingPathComponent("Master", isDirectory: true)
        let manifest = try SurveyArchive.read(archive)
        precondition(manifest.detail.views == 40)
        let source = CGImageSourceCreateWithURL(root.appendingPathComponent("preview.jpg") as CFURL, nil)!
        let atlas = CGImageSourceCreateImageAtIndex(source, 0, nil)!
        let format = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
        let context = CGContext(data: nil, width: 1536, height: 1536, bitsPerComponent: 8,
                                bytesPerRow: 6144, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: format)!
        context.draw(atlas, in: CGRect(x: 0, y: 0, width: 1536, height: 1536))
        try Data(bytes: context.data!, count: 1536 * 6144).write(to: root.appendingPathComponent("atlas.rgba"))
    }

    static func check(_ cameras: [SurveyCamera]) throws {
        let file = URL(fileURLWithPath: "ios/Tests/SurveyRowanCameras.json")
        let reference = try JSONDecoder().decode([[Float]].self, from: Data(contentsOf: file))
        func truth(_ index: Int) -> (simd_float3x3, SIMD3<Float>) {
            let values = reference[index]
            func xyz(_ j: Int) -> SIMD3<Float> { SIMD3(values[j], values[j+1], values[j+2]) }
            let r = simd_float3x3(rows: [xyz(3), xyz(6), xyz(9)])
            return (r, r.transpose * (-xyz(0)))
        }
        // Orthogonal fit and scale for reporting ONLY, never for export.
        let (r0, p0) = truth(0)
        let Q = r0.transpose * cameras[0].rotation
        let scale = simd_distance(truth(10).1, p0) / simd_distance(cameras[10].center, cameras[0].center)
        var worst: Float = 0, angle: Float = 0
        for (i, c) in cameras.enumerated() {
            let (r, p) = truth(i)
            let measured = Q * (c.center - cameras[0].center) * scale
            worst = max(worst, simd_distance(measured, p - p0))
            let rotation = r * Q * c.rotation.transpose
            let trace = rotation.columns.0.x + rotation.columns.1.y + rotation.columns.2.z
            angle = max(angle, acos(max(-1, min(1, (trace - 1) / 2))) * 180 / .pi)
            precondition(abs(c.fx/1310 - 1) < 0.025 && abs(c.radial) < 0.05)
        }
        print("Withheld cameras: estimated focal \(cameras[0].fx) vs 1310 px, worst relative rotation \(angle) degrees, position \(worst) m")
        precondition(worst < 0.65 && angle < 1.5)
    }
}
