import Foundation

// A synthetic asymmetrical room rotated 90 degrees in world space. Floor
// corners lie in its local XY plane. Wall and fixture heights are vertical.
let floor: ScanTransform = (
    [0, 0, 1, 0], [-1, 0, 0, 0], [0, -1, 0, 0], [10, -1, 7, 1]
)

func placement(_ x: Float, _ z: Float, verticalEdge: Bool = false) -> ScanTransform {
    let center = worldPoint([x, z, 0], in: floor)
    let along: SIMD4<Float> = verticalEdge ? [-1, 0, 0, 0] : [0, 0, 1, 0]
    let depth: SIMD4<Float> = verticalEdge ? [0, 0, -1, 0] : [-1, 0, 0, 0]
    return (along, [0, 1, 0, 0], depth, center)
}

var scan = Scan()
let corners: [SIMD3<Float>] = [[0, 0, 0], [5, 0, 0], [5, 3, 0], [0, 3, 0]]
scan.floors = [corners.map { Scan.Point($0, in: floor) }]
precondition(scan.floors[0][2].x == 7 && scan.floors[0][2].y == 12)
scan.walls = [
    Scan.Span(placement(2.5, 0), width: 5),
    Scan.Span(placement(5, 1.5, verticalEdge: true), width: 3),
    Scan.Span(placement(2.5, 3), width: 5),
    Scan.Span(placement(0, 1.5, verticalEdge: true), width: 3)
].map { .init(a: $0.a, b: $0.b, height: 2.6, confidence: .high) }
let door = Scan.Span(placement(1, 0), width: 0.9)
scan.openings = [.init(a: door.a, b: door.b, type: .door, confidence: .medium)]
scan.objects = [
    .init(placement(3, 2), size: [2, 0.8, 0.9], type: .sofa, confidence: .low),
    .init(placement(2.5, 0.8, verticalEdge: true), size: [1, 2.7, 3.2], type: .stairs, confidence: .high)
]
print(try Scan.json(scans: [scan]))

// An adjacent room, separated by a 12 cm partition in the same AR frame.
var second = Scan()
let shift: Float = -3.12
second.floors = [corners.map { Scan.Point([$0.x, $0.y + shift, 0], in: floor) }]
second.walls = [
    Scan.Span(placement(2.5, shift), width: 5),
    Scan.Span(placement(5, shift + 1.5, verticalEdge: true), width: 3),
    Scan.Span(placement(2.5, shift + 3), width: 5),
    Scan.Span(placement(0, shift + 1.5, verticalEdge: true), width: 3)
].map { .init(a: $0.a, b: $0.b, height: 2.6, confidence: .high) }
let otherDoor = Scan.Span(placement(1, shift + 3), width: 0.92)
second.openings = [.init(a: otherDoor.a, b: otherDoor.b, type: .door, confidence: .high)]
precondition((try? Scan.json(scans: [])) == nil)
precondition((try? Scan.json(scans: Array(repeating: scan, count: 13))) == nil)
print(try Scan.json(scans: [scan, second]))
