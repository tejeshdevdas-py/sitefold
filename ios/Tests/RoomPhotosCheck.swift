import Foundation
import Metal
import simd

@main
struct RoomPhotosCheck {
    typealias Point = SIMD3<Float>
    typealias Surface = RoomPhotos.Surface

    // A tilted room in arbitrary units with a table and an uneven density of
    // observations. The simulated imaging height deliberately differs from
    // the solver's initial normalization.
    static func checkEvidence() throws {
        let turn = simd_quatf(angle: 0.16, axis: simd_normalize(Point(1,0,1)))
        func position(_ p: Point) -> Point { turn.act(p) * 0.38 + Point(3, -1.6, 1.8) }
        var centers = [Point]()
        for i in 0..<12 {
            let angle = Float(i) * .pi / 6
            centers.append(position(Point(0.65 * cos(angle), 1.1, 0.45 * sin(angle))))
        }
        var walls = [Surface](), ground = [Surface](), top = [Surface]()
        let up = turn.act(Point(0,1,0))
        for i in 0..<48 {
            let x = Float(i) / 47 * 5.2 - 2.6
            let z = Float(i) / 47 * 4 - 2
            let view = i % centers.count
            for j in 0..<25 {
                let t = Float(j) / 24
                let h = 0.1 + t * 2.6
                let delta = 0.005 * sin(Float(i + 5*j))
                for side: Float in [-1, 1] {
                    let front = position(Point(x, h, 2 * side + delta))
                    let end = position(Point(2.6 * side + delta, h, z))
                    walls.append(Surface(p: front, normal: turn.act(Point(0,0,-side)), view: view))
                    walls.append(Surface(p: end, normal: turn.act(Point(-side,0,0)), view: view))
                }
                let base = position(Point(x, delta, 4*t - 2))
                ground.append(Surface(p: base, normal: up, view: view))
                let ceiling = position(Point(x, 2.8 + delta, 4*t - 2))
                top.append(Surface(p: ceiling, normal: -up, view: view))
                let table = position(Point(x * 0.4, 0.75, 1.3*t - 0.65))
                walls.append(Surface(p: table, normal: up, view: view))
            }
        }
        func mustReject(_ samples: [Surface]) throws {
            do {
                _ = try RoomPhotos.evidence(samples, centers: centers)
                preconditionFailure("Accepted an unverified floor")
            } catch RoomPhotos.Failure.floor {}
        }
        try mustReject(walls + top)
        try mustReject(walls + top + ground.map { Surface(p: $0.p, normal: up, view: 0) })
        let open = try RoomPhotos.evidence(ground + walls, centers: centers)
        precondition(open.ceiling == nil && open.path.count == centers.count * 2)
        let evidence = try RoomPhotos.evidence(walls + ground + top, centers: centers)
        guard let ceiling = evidence.ceiling else { preconditionFailure("Missed the visible ceiling") }
        precondition(abs(ceiling * 1.1 / 1.4 - 2.8) < 0.025)
        precondition(evidence.samples.count <= 3 * 60_000 && evidence.samples.count > 3000)
        let room = try RoomPlanFit.automatic(evidence)
        try check(room, tolerance: 0.05)
        print("Passed tilted floor, false table, missing ceiling and reference-scale checks")
    }

    static func check(_ room: RoomPlanFit, tolerance: Double) throws {
        let lengths = room.lengths
        precondition(lengths.count == 4, "Expected four supported walls, got \(lengths)")
        let reference = lengths.indices.max { lengths[$0] < lengths[$1] }!
        let scale = try room.factor(reference: reference, metres: 5.2, photos: true)
        let measured = lengths.map { $0 * scale }.sorted()
        let perimeter = measured.reduce(0, +)
        let area = room.area * scale * scale
        print("Corners in provisional coordinates \(room.corners)")
        print("After 5.2 m reference, walls \(measured), perimeter \(perimeter) m, floor area \(area) m²")
        for (estimate, truth) in zip(measured, [4.0, 4.0, 5.2, 5.2]) {
            precondition(abs(estimate - truth) < tolerance, "Wall lengths \(measured)")
        }
        precondition(abs(perimeter - 18.4) < 3 * tolerance)
        precondition(abs(area - 20.8) < 7 * tolerance)
        if let height = room.height {
            print("Measured ceiling height \(height * scale) m")
            precondition(abs(height * scale - 2.8) < tolerance)
        }
    }

    static func main() async throws {
        try checkEvidence()
        guard CommandLine.arguments.count > 1 else { return }
        let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        let inputs = files.filter { ["jpg", "jpeg", "bmp"].contains($0.pathExtension.lowercased()) }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        let worker = RoomPhotos(forceCPU: MTLCreateSystemDefaultDevice() == nil)
        let evidence = try await worker.reconstruct(images: inputs) { stage, progress in
            if progress > 0.4 { print(stage) }
        }
        print("Recovered \(evidence.path.count / 2) views and \(evidence.samples.count / 3) wall samples from \(inputs.count) photos")
        let outline = try RoomPlanFit.automatic(evidence)
        try check(outline, tolerance: 0.15)
        // Keep the new scan separate from the input directory. Only after
        // reconstruction do we enter the one known length, as in review.
        if CommandLine.arguments.count > 2 {
            let lengths = outline.lengths
            let reference = lengths.indices.max { lengths[$0] < lengths[$1] }!
            var scan = try outline.scan(photos: true, reference: reference, metres: 5.2)
            scan.name = "Studio"
            let destination = URL(fileURLWithPath: CommandLine.arguments[2])
            try Data(scan.json().utf8).write(to: destination, options: .atomic)
        }
    }
}
