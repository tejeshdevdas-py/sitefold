import CoreGraphics
import Foundation
import ImageIO
import Vision
import simd

struct RoomPhotoFrame: Sendable {
    let origin, right, up, back: SIMD3<Float>
    let floor, radius, scale: Float

    func point(_ world: SIMD3<Float>) -> RecognitionPoint {
        let p = (world-origin)/radius
        let q = SIMD3(simd_dot(right,p), simd_dot(up,p)-floor, simd_dot(back,p))*scale
        return RecognitionPoint(Double(q.x), Double(q.y), Double(q.z))
    }

    func direction(_ world: SIMD3<Float>) -> RecognitionPoint {
        RecognitionPoint(Double(simd_dot(right,world)), Double(simd_dot(up,world)), Double(simd_dot(back,world)))
    }

    func world(_ room: RecognitionPoint) -> SIMD3<Float> {
        let p = SIMD3(Float(room.x), Float(room.y), Float(room.z))/scale
        return origin + radius*(right*p.x + up*(p.y+floor) + back*p.z)
    }
}

enum RecognitionVision {
    static func analyze(cameras: [SurveyCamera], frame: RoomPhotoFrame, surfaces: [RoomRecognition.Surface],
                        fit: RoomPlanFit,
                        update: @escaping @Sendable (String, Double) async -> Void) async throws -> RoomRecognition {
        let centers = cameras.map { frame.point($0.center) }
        let footprints = try RoomRecognition.footprints(surfaces, walls: fit.corners, ceiling: fit.height)
        var observations = [RoomRecognition.Opening]()
        var marker = [[RecognitionRay]]()
        var classified = [[RoomRecognition.FurnitureVote]](repeating: [], count: footprints.count)
        // Run box classification on a bounded set spanning the whole capture.
        // Read every calibrated view for the small printable marker.
        let count = min(36, cameras.count)
        let reviewed = Set((0..<count).map { $0*(cameras.count-1)/max(1,count-1) })
        for (i, camera) in cameras.enumerated() {
            try Task.checkCancellation()
            await update("Checking objects and scale · \(i+1) of \(cameras.count)", Double(i)/Double(cameras.count))
            autoreleasepool {
                guard let image = try? image(camera) else { return }
                let handler = VNImageRequestHandler(cgImage: image, options: [:])
                let decoder = VNDetectBarcodesRequest()
                decoder.symbologies = [.qr]
                if (try? handler.perform([decoder])) != nil {
                    let tags = (decoder.results ?? []).filter { $0.payloadStringValue == RoomRecognition.Marker.payload }
                    if tags.count == 1, let tag = tags.first {
                        let corners = quad(tag)
                        let lengths = corners.indices.map { j in
                            let a = corners[j], b = corners[(j+1)%4]
                            return hypot((a.x-b.x)*CGFloat(camera.width), (a.y-b.y)*CGFloat(camera.height))
                        }
                        if let shortest = lengths.min(), shortest >= 32 {
                            marker.append(corners.map { ray($0, camera: camera, frame: frame) })
                        }
                    }
                }
                guard reviewed.contains(i) else { return }
                let rectangles = VNDetectRectanglesRequest()
                rectangles.maximumObservations = 6
                rectangles.minimumAspectRatio = 0.25
                rectangles.minimumConfidence = 0.70
                rectangles.minimumSize = 0.13
                rectangles.quadratureTolerance = 23
                if (try? handler.perform([rectangles])) != nil {
                    for rectangle in rectangles.results ?? [] {
                        guard let span = opening(quad(rectangle), view: i, camera: camera, frame: frame, walls: fit.corners)
                        else { continue }
                        let label = classify(image, region: rectangle.boundingBox, furniture: false)
                        observations.append(RoomRecognition.Opening(wall: span.wall, left: span.left, right: span.right,
                            bottom: span.bottom, top: span.top, view: i, category: label))
                    }
                }
                for (j, footprint) in footprints.enumerated() {
                    guard let region = project(footprint: footprint, camera: camera, frame: frame),
                          let label = classify(image, region: region, furniture: true) else { continue }
                    classified[j].append(RoomRecognition.FurnitureVote(kind: label, view: i))
                }
            }
        }
        let openings = RoomRecognition.openings(observations, walls: fit.corners, points: surfaces, cameras: centers)
        let furniture = zip(footprints, classified).compactMap { RoomRecognition.furniture($0.0, votes: $0.1, cameras: centers) }
        return RoomRecognition(marker: RoomRecognition.calibrate(marker), suggestions: openings+furniture)
    }

    private static func image(_ camera: SurveyCamera) throws -> CGImage {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(camera.width,camera.height),
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let source = CGImageSourceCreateWithURL(camera.url as CFURL, nil),
              let raw = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw PoseError.image }
        return try SurveyOptics.rectified(raw, camera: camera)
    }

    private static func quad(_ observation: VNRectangleObservation) -> [CGPoint] {
        [observation.topLeft, observation.topRight, observation.bottomRight, observation.bottomLeft]
    }

    private static func ray(_ point: CGPoint, camera: SurveyCamera, frame: RoomPhotoFrame) -> RecognitionRay {
        let x = (Float(point.x)*Float(camera.width)-0.5-camera.cx)/camera.fx
        let y = (Float(1-point.y)*Float(camera.height)-0.5-camera.cy)/camera.fy
        let direction = simd_normalize(camera.rotation.transpose * SIMD3(x,y,1))
        return RecognitionRay(origin: frame.point(camera.center), direction: frame.direction(direction),
                              angularTolerance: min(0.008, 2.8/Double(max(camera.fx,camera.fy))))
    }

    private static func opening(_ corners: [CGPoint], view: Int, camera: SurveyCamera, frame: RoomPhotoFrame,
                                walls: [SIMD2<Double>]) -> RoomRecognition.Opening? {
        let rays = corners.map { ray($0, camera: camera, frame: frame) }
        var closest: (depth: Double, observation: RoomRecognition.Opening)?
        for i in walls.indices {
            let p = walls[i], q = walls[(i+1)%walls.count]
            let width = floorDistance(p,q), axis = (q-p)/width
            let normal = SIMD2(-axis.y,axis.x)
            let center = rays[0].origin
            let offset = SIMD2(center.x-p.x,center.z-p.y)
            let distance = -(normal.x*offset.x+normal.y*offset.y)
            var plane = [SIMD2<Double>]()
            var range = 0.0
            for ray in rays {
                let d = ray.direction
                let incidence = normal.x*d.x+normal.y*d.z
                let depth = distance/incidence
                guard abs(incidence) > 0.25, (0.25...9).contains(depth) else { break }
                let point = ray.origin+d*depth
                plane.append(SIMD2((point.x-p.x)*axis.x+(point.z-p.y)*axis.y,point.y))
                range += depth/4
            }
            guard plane.count == 4, range < (closest?.depth ?? .infinity) else { continue }
            let a = (plane[0].x+plane[3].x)/2, b = (plane[1].x+plane[2].x)/2
            let left = min(a,b), right = max(a,b), span = right-left
            let top = (plane[0].y+plane[1].y)/2, bottom = (plane[2].y+plane[3].y)/2
            guard (0.28...4.5).contains(span), left > 0.04, right < width-0.04,
                  (0.38...4.5).contains(top-bottom), bottom > -0.22, top < 5.5,
                  abs(plane[0].x-plane[3].x) < max(0.09, 0.12*span),
                  abs(plane[1].x-plane[2].x) < max(0.09, 0.12*span),
                  abs(plane[0].y-plane[1].y) < 0.13, abs(plane[2].y-plane[3].y) < 0.13 else { continue }
            closest = (range, RoomRecognition.Opening(wall: i, left: left, right: right, bottom: bottom, top: top,
                                                       view: view, category: nil))
        }
        return closest?.observation
    }

    private static func project(footprint: RoomRecognition.Footprint, camera: SurveyCamera, frame: RoomPhotoFrame) -> CGRect? {
        let a = footprint.axis, b = SIMD2(-a.y,a.x)
        var corners = [CGPoint]()
        for x in [-footprint.width/2,footprint.width/2] {
            for z in [-footprint.depth/2,footprint.depth/2] {
                let p = footprint.center+a*x+b*z
                for y in [footprint.minHeight-0.08,footprint.maxHeight] {
                    let local = camera.rotation*(frame.world(RecognitionPoint(p.x,y,p.y))-camera.center)
                    guard local.z > 0.05 else { return nil }
                    let px = CGFloat((camera.fx*local.x/local.z+camera.cx+0.5)/Float(camera.width))
                    let py = 1-CGFloat((camera.fy*local.y/local.z+camera.cy+0.5)/Float(camera.height))
                    guard (0.02...0.98).contains(px), (0.02...0.98).contains(py) else { return nil }
                    corners.append(CGPoint(x: px,y: py))
                }
            }
        }
        let minX = corners.map(\.x).min()!, maxX = corners.map(\.x).max()!
        let minY = corners.map(\.y).min()!, maxY = corners.map(\.y).max()!
        guard (0.10...0.65).contains(maxX-minX), (0.11...0.75).contains(maxY-minY) else { return nil }
        return CGRect(x: minX,y: minY,width: maxX-minX,height: maxY-minY)
    }

    private static func classify(_ image: CGImage, region: CGRect, furniture: Bool) -> RoomRecognition.Kind? {
        let box = region.insetBy(dx: -0.09*region.width, dy: -0.09*region.height)
            .intersection(CGRect(x: 0,y: 0,width: 1,height: 1))
        let w = CGFloat(image.width), h = CGFloat(image.height)
        let pixels = CGRect(x: box.minX*w,y: (1-box.maxY)*h,width: box.width*w,height: box.height*h).integral
        guard pixels.width >= 48, pixels.height >= 48, let crop = image.cropping(to: pixels) else { return nil }
        let request = VNClassifyImageRequest()
        let handler = VNImageRequestHandler(cgImage: crop, options: [:])
        guard (try? handler.perform([request])) != nil else { return nil }
        let labels: [String: RoomRecognition.Kind] = furniture
            ? ["chair": .chair, "armchair": .chair, "rocking chair": .chair, "office chair": .chair,
               "sofa": .sofa, "couch": .sofa, "bed": .bed, "bunk bed": .bed,
               "wardrobe": .wardrobe, "dresser": .wardrobe, "chest of drawers": .wardrobe,
               "table": .table, "dining table": .table, "desk": .table, "coffee table": .table]
            : ["door": .door, "doorway": .door, "screen door": .door, "sliding door": .door,
               "window": .window, "bay window": .window, "window screen": .window, "windowpane": .window,
               "casement window": .window]
        for observation in (request.results ?? []).prefix(4) {
            guard observation.confidence >= (furniture ? 0.45 : 0.38) else { break }
            for name in observation.identifier.lowercased().replacingOccurrences(of: "_",with: " ").split(separator: ",") {
                if let kind = labels[name.trimmingCharacters(in: .whitespacesAndNewlines)] { return kind }
            }
        }
        return nil
    }
}
