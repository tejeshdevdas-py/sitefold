import Foundation

@main
struct RecognitionCheck {
    static let walls = [SIMD2<Double>(0,0), SIMD2(5,0), SIMD2(5,4), SIMD2(0,4)]
    static let cameras = [RecognitionPoint(0.7,1.4,1.0), RecognitionPoint(1.7,1.5,1.35),
                          RecognitionPoint(3.0,1.3,1.9), RecognitionPoint(3.8,1.6,2.4)]

    static func main() throws {
        try calibration()
        try openings()
        try furniture()
        print("Passed portable marker, opening, and measured furniture checks")
    }

    private static func check(_ condition: Bool, _ message: String) throws {
        guard condition else { throw NSError(domain: message, code: 1) }
    }

    private static func calibration() throws {
        let expected = 1.25, side = 0.15/expected
        let targets = [RecognitionPoint(1.4,1.1,0), RecognitionPoint(1.4+side,1.1,0),
                       RecognitionPoint(1.4+side,1.1-side,0), RecognitionPoint(1.4,1.1-side,0)]
        func rays(_ points: [RecognitionPoint], from origin: RecognitionPoint) -> [RecognitionRay] {
            points.map { point in
                let d = point-origin
                let length = sqrt(d.x*d.x+d.y*d.y+d.z*d.z)
                return RecognitionRay(origin: origin,direction: d/length,angularTolerance: 0.004)
            }
        }
        let observations = cameras.map { rays(targets, from: $0) }
        let marker = RoomRecognition.calibrate(observations)
        try check(marker?.views == 4 && abs((marker?.factor ?? 0)-expected) < 0.00001,
                  "Known square must recover metric scale")
        try check(RoomRecognition.calibrate(Array(observations.prefix(2))) == nil, "Two views are insufficient")
        try check(RoomRecognition.calibrate(Array(repeating: observations[0], count: 4)) == nil,
                  "Duplicate positions cannot triangulate scale")
        var distorted = targets
        distorted[1].x += 0.06
        try check(RoomRecognition.calibrate(cameras.map { rays(distorted, from: $0) }) == nil,
                  "A rectangular or bent print cannot set scale")
        var inconsistent = observations
        inconsistent[2] = rays(targets.map { $0 + RecognitionPoint(0.15,0,0) }, from: cameras[2])
        try check(RoomRecognition.calibrate(inconsistent) == nil,
                  "A second marker or moving marker cannot set scale")
    }

    private static func openings() throws {
        let door = cameras.indices.map { view in
            let jitter = Double(view)*0.007
            return RoomRecognition.Opening(wall: 0,left: 0.84+jitter,right: 1.7+jitter,bottom: 0.04,top: 2.1,
                                           view: view,category: .door)
        }
        let windows = cameras.indices.map { view in
            RoomRecognition.Opening(wall: 0,left: 2.68,right: 3.78,bottom: 0.90,top: 1.95,view: view,category: nil)
        }
        let wallSupport = cameras.indices.flatMap { view in
            [0.63,1.88,2.43,4.0].map { RoomRecognition.Surface(point: RecognitionPoint($0,1.45,0.016),view: view) }
        }
        let recessed = cameras.indices.map {
            RoomRecognition.Surface(point: RecognitionPoint(3.15,1.45,-0.24),view: $0)
        }
        func kinds(_ detections: [RoomRecognition.Opening], _ points: [RoomRecognition.Surface],
                   cameraCenters: [RecognitionPoint] = cameras) -> [RoomRecognition.Kind] {
            RoomRecognition.openings(detections,walls: walls,points: points,cameras: cameraCenters).map(\.kind)
        }
        try check(kinds(door+windows, wallSupport+recessed) == [.door,.window],
                  "Recognized floor-level jambs and visibly recessed raised opening should both be suggested")
        try check(kinds(windows, wallSupport).isEmpty, "A rectangle on a flat wall is insufficient")
        try check(kinds(Array(door.prefix(2)),wallSupport).isEmpty, "Two matching views are insufficient")
        try check(kinds(door,[]).isEmpty, "Appearance without reconstructed jamb neighborhoods must be withheld")
        try check(kinds(door,wallSupport,cameraCenters: Array(repeating: cameras[0], count: cameras.count)).isEmpty,
                  "Repeated camera positions are insufficient")
    }

    private static func furniture() throws {
        var surface = [RoomRecognition.Surface]()
        for i in 0..<8 {
            for j in 0..<5 {
                for k in 0..<5 {
                    let p = RecognitionPoint(1.2+0.12*Double(i),0.18+0.14*Double(k),1.2+0.12*Double(j))
                    surface.append(RoomRecognition.Surface(point: p,view: (i+j+k)%cameras.count))
                }
            }
        }
        let footprints = try RoomRecognition.footprints(surface,walls: walls,ceiling: 2.6)
        try check(footprints.count == 1, "Coherent above-floor component should yield a bounded footprint")
        let object = footprints[0]
        try check(abs(object.width*object.depth-0.84*0.48) < 0.04, "Furniture dimensions must come from measured points")
        let votes = cameras.indices.map { RoomRecognition.FurnitureVote(kind: .table,view: $0) }
        try check(RoomRecognition.furniture(object,votes: votes,cameras: cameras)?.kind == .table,
                  "Stable category and measured box should produce a furniture suggestion")
        try check(RoomRecognition.furniture(object,votes: Array(votes.prefix(2)),cameras: cameras) == nil,
                  "A measured box with insufficient semantic evidence is withheld")
        let conflicting = cameras.indices.map { RoomRecognition.FurnitureVote(kind: .sofa,view: $0) }
        try check(RoomRecognition.furniture(object,votes: votes+conflicting,cameras: cameras) == nil,
                  "Conflicting categories must be withheld")
        let wallCloud = surface.map { RoomRecognition.Surface(point: RecognitionPoint($0.point.x,$0.point.y,0.02),view: $0.view) }
        let wallFixtures = try RoomRecognition.footprints(wallCloud,walls: walls,ceiling: 2.6)
        try check(wallFixtures.isEmpty, "Wall texture cannot produce a floor footprint")
        var trials = 0
        for pitch in [0.09, 0.105, 0.12] {
            for offset in [0.0, 0.001, 0.024, 0.06, 0.119] {
                for noise in [0.0, 0.003, 0.008] {
                    var observed = [RoomRecognition.Surface]()
                    for i in 0..<8 {
                        for j in 0..<5 {
                            for k in 0..<5 {
                                let phase = Double(i*71+j*31+k*11)
                                let x = 1.2 + offset + Double(i)*pitch + noise*sin(phase)
                                let z = 1.2 - offset + Double(j)*pitch + noise*cos(phase)
                                let p = RecognitionPoint(x, 0.18 + 0.14*Double(k), z)
                                observed.append(RoomRecognition.Surface(point: p, view: (i+j+k)%cameras.count))
                            }
                        }
                    }
                    let boxes = try RoomRecognition.footprints(observed,walls: walls,ceiling: 2.6)
                    try check(boxes.count == 1, "Grid phase split a measured component in trial \(trials)")
                    try check(abs(boxes[0].width - 7*pitch) < 0.02 && abs(boxes[0].depth - 4*pitch) < 0.02,
                              "Noisy measured footprint exceeded 2 cm synthetic tolerance")
                    trials += 1
                }
            }
        }
        print("Passed \(trials) furniture point spacing, grid phase and noise trials")
    }
}
