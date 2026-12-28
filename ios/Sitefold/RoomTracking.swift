import ARKit
import SwiftUI
import SceneKit

// The session owner samples the most recent frame on the main actor. No
// ARFrame, pixel buffer or full world map is retained between updates.
@MainActor
final class RoomTracking: NSObject, ObservableObject, ARSCNViewDelegate {
    enum Tool: String, CaseIterable {
        case automatic = "Auto", corner = "Corners", door = "Doors"
    }
    struct Mark {
        let id: UUID
        let kind: Tool
        let level: Double
        var position: FloorPoint
    }
    struct Segment {
        let evidence: RoomEvidence
        let corners: [FloorPoint]
        let jambs: [FloorPoint]
        let landmarks: [UInt64: WalkLandmark]
        let coverage: WalkCoverage
    }

    private struct ArmedDoor {
        var gate: WalkDoorGate
        let fit: RoomPlanFit
        let segment: Segment
        let armedAt: TimeInterval
    }

    private struct Feature {
        var p: SIMD3<Float>
        var count: Int
    }
    private struct Patch {
        var row: [Double]
        var lastPosition: FloorPoint
    }

    @Published private(set) var marks = [Mark]()
    @Published private(set) var hint = "Move slowly to start tracking."
    @Published private(set) var position: FloorPoint?
    @Published private(set) var heading: FloorPoint?
    @Published private(set) var outline: RoomPlanFit?
    @Published private(set) var floorHeight: Double?
    @Published private(set) var canMark = false
    @Published private(set) var walls = [Double]()
    @Published private(set) var travelled = false
    @Published private(set) var tracking = false
    @Published private(set) var ceiling: Double?
    @Published private(set) var failure: String?
    @Published var tool: Tool = .automatic
    @Published private(set) var storeys = WalkStoreys<RoomPlanFit>(roomLimit: Scan.roomLimit)
    @Published private(set) var coverage = WalkCoverage()
    @Published private(set) var walkMessage: String?

    let wholeFloor: Bool
    var walkPaused = false

    private var lastTrackedPosition: SIMD3<Float>?
    private var nextRoomBoundary: [FloorPoint]?
    private var armedDoor: ArmedDoor?

    init(wholeFloor: Bool = false) {
        self.wholeFloor = wholeFloor
        super.init()
    }

    private var floorID: UUID?
    private var reference: FloorReference?
    private var missingFloorSince: TimeInterval?
    private var floorCandidate: (UUID,Double)?
    private var floorFrames = 0
    private var target: FloorPoint?
    private var aim = [FloorPoint]()
    private var path = [FloorPoint]()
    private var patches = [UUID: [Patch]]()
    private var landmarks = [UInt64:Feature]()
    private var started = false
    private var lastTime: TimeInterval = -1
    private var lastFit: TimeInterval = -1
    private var fitTask: Task<Void,Never>?
    private var firstHeading: FloorPoint?
    private var lostSince: TimeInterval?
    private var monitor: Task<Void,Never>?
    private weak var preview: ARSCNView?

    var corners: [FloorPoint] { marks.filter { $0.kind == .corner }.map(\.position) }
    var jambs: [FloorPoint] { marks.filter { $0.kind == .door }.map(\.position) }
    var walk: WalkLedger<RoomPlanFit> { storeys.walk }
    var canContinueUpstairs: Bool { started && failure == nil && tracking && storeys.canContinue }
    var isReady: Bool {
        tracking && failure == nil && travelled && floorHeight != nil && nextRoomBoundary == nil &&
            (corners.isEmpty || corners.count >= 3) && jambs.count.isMultiple(of: 2)
    }

    func attach(_ view: ARSCNView) {
        guard !started, failure == nil else { return }
        started = true
        preview = view
        view.delegate = self
        view.automaticallyUpdatesLighting = false
        view.preferredFramesPerSecond = 30
        let configuration = ARWorldTrackingConfiguration()
        configuration.worldAlignment = .gravity
        configuration.planeDetection = [.horizontal,.vertical]
        // Keep scene reconstruction and depth frame semantics disabled.
        // This path uses no RoomPlan session, scene depth or mesh anchors.
        configuration.frameSemantics = []
        view.session.run(configuration, options: [.resetTracking,.removeExistingAnchors])
        monitor = Task { [weak self] in
            while !Task.isCancelled {
                self?.observe()
                do { try await Task.sleep(for: .milliseconds(125)) } catch { break }
            }
        }
    }

    func stop() {
        monitor?.cancel()
        monitor = nil
        fitTask?.cancel()
        fitTask = nil
        preview?.delegate = nil
        preview?.session.pause()
        preview = nil
        started = false
    }

    func disableWalk() {
        fail("Camera tracking ended when Sitefold left the foreground. Your saved rooms are available to review.")
    }

    private func fail(_ message: String) {
        guard started else { return }
        storeys.endTracking()
        stop()
        failure = message
    }

    nonisolated func session(_ session: ARSession, didFailWithError error: Error) {
        let message = error.localizedDescription
        Task { @MainActor [weak self] in self?.fail(message) }
    }

    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        Task { @MainActor [weak self] in self?.fail("Tracking was interrupted. Review any saved rooms or start a new capture.") }
    }

    private func observe() {
        guard let view = preview, let frame = view.session.currentFrame,
              frame.timestamp > lastTime else { return }
        lastTime = frame.timestamp
        target = nil
        canMark = false
        guard case .normal = frame.camera.trackingState else {
            aim.removeAll()
            armedDoor = nil
            if lostSince == nil { lostSince = frame.timestamp }
            tracking = false
            floorFrames = 0
            hint = "Hold steady. Face a well-lit, textured surface."
            if floorHeight != nil || storeys.roomCount > 0 {
                switch frame.camera.trackingState {
                case .limited(.relocalizing), .notAvailable:
                    fail(trackingLostMessage)
                default:
                    if let lostSince, frame.timestamp - lostSince > 4 { fail(trackingLostMessage) }
                }
            }
            return
        }
        lostSince = nil
        tracking = true
        let t = frame.camera.transform.columns.3
        let cameraPosition = SIMD3(t.x,t.y,t.z)
        if (floorHeight != nil || storeys.roomCount > 0), let prior = lastTrackedPosition,
           simd_distance(prior,cameraPosition) > 0.9 {
            return fail(wholeFloor ? "The camera position jumped. Review any saved rooms or restart in better light."
                                  : "The camera position jumped. Restart in better light.")
        }
        lastTrackedPosition = cameraPosition
        let here = FloorPoint(Double(t.x),Double(t.z))
        position = here
        let axis = frame.camera.transform.columns.2
        let direction = FloorPoint(-Double(axis.x),-Double(axis.z))
        heading = simd_length(direction) > 0.1 ? simd_normalize(direction) : nil
        let center = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
        guard let floorHeight else {
            hint = storeys.completed.isEmpty
                ? "Aim at a clear patch of floor. Move sideways until the circle turns green."
                : "Keep the camera open as you go upstairs. On the next level, aim at a clear patch of floor."
            guard let query = view.raycastQuery(from: center, allowing: .existingPlaneGeometry, alignment: .horizontal),
                  let hit = view.session.raycast(query).first, let plane = hit.anchor as? ARPlaneAnchor else {
                floorFrames = 0
                return
            }
            let y = Double(hit.worldTransform.columns.3.y)
            guard (0.55...2.35).contains(Double(t.y)-y),
                  !wholeFloor || storeys.acceptsFloor(y) else { floorFrames = 0; return }
            if let (prior,level) = floorCandidate, prior == plane.identifier, abs(level-y) <= 0.025 {
                floorFrames += 1
            } else {
                floorFrames = 1
                floorCandidate = (plane.identifier,y)
            }
            canMark = floorFrames >= 4
            if canMark {
                hint = String(format: "Camera %.2f m above the surface. Check this is the floor.",Double(t.y)-y)
            }
            return
        }

        let planes = frame.anchors.compactMap { $0 as? ARPlaneAnchor }
        // ARKit can replace an anchor when two horizontal patches merge.
        // A replacement must agree with the confirmed level and the last
        // known height. Never substitute a table or a different storey.
        let ground = planes.filter { $0.alignment == .horizontal }
        func gap(_ plane: ARPlaneAnchor) -> Double { abs(Double(plane.transform.columns.3.y) - floorHeight) }
        let tracked = ground.first(where: { $0.identifier == floorID }) ??
            ground.filter { gap($0) < 0.04 }.min { gap($0) < gap($1) }
        guard let tracked else {
            tracking = false
            aim.removeAll()
            hint = "Face the floor again to recover tracking."
            if missingFloorSince == nil { missingFloorSince = frame.timestamp }
            if let missingFloorSince, frame.timestamp - missingFloorSince > 5 {
                fail("The floor could no longer be verified. Set the floor again in a new scan.")
            }
            return
        }
        missingFloorSince = nil
        let level = Double(tracked.transform.columns.3.y)
        guard reference?.accepts(level, marks: marks.map(\.level)) == true else {
            return fail("The measured floor shifted. Set the floor again in a new scan.")
        }
        floorID = tracked.identifier
        self.floorHeight = level
        if wholeFloor {
            if walkPaused { return }
            if let boundary = nextRoomBoundary {
                guard !walkInside(here, boundary), walkBoundaryDistance(here, boundary) > 0.25 else {
                    hint = "Walk beyond the saved room to begin the next room."
                    return
                }
                nextRoomBoundary = nil
                walkMessage = nil
            }
            if followDoorway(from: here, at: frame.timestamp) { return }
        }
        if path.last.map({ floorDistance($0,here) > 0.075 }) ?? true {
            guard path.count < 1800 else {
                if wholeFloor { hint = "Save this room or discard its evidence to keep walking." }
                else { fail("This capture is too long. Scan a single room at a time.") }
                return
            }
            if path.isEmpty { firstHeading = heading }
            path.append(here)
            if let first = path.first, floorDistance(first,here) > 0.45 { travelled = true }
        }
        let anchors = Dictionary(uniqueKeysWithValues: frame.anchors.map { ($0.identifier, $0) })
        var updated = marks
        for i in updated.indices {
            if let anchor = anchors[updated[i].id] {
                let p = anchor.transform.columns.3
                updated[i].position = FloorPoint(Double(p.x),Double(p.z))
            }
        }
        if !updated.isEmpty { marks = updated }
        let visible = Set(planes.map(\.identifier))
        if !wholeFloor { patches = patches.filter { visible.contains($0.key) } }
        let orientation = view.window?.windowScene?.interfaceOrientation ?? .portrait
        let forward = SIMD3<Float>(-axis.x, -axis.y, -axis.z)
        func inView(_ p: SIMD3<Float>) -> Bool {
            let fromCamera = p - SIMD3<Float>(t.x, t.y, t.z)
            guard simd_dot(forward, fromCamera) > 0.15, simd_length(fromCamera) < 9,
                  view.bounds.width > 0, view.bounds.height > 0 else { return false }
            let pixel = frame.camera.projectPoint(p, orientation: orientation, viewportSize: view.bounds.size)
            return view.bounds.insetBy(dx: -15,dy: -15).contains(pixel)
        }
        var high: (area: Double,y: Double)?
        for plane in planes {
            if plane.alignment == .horizontal {
                let y = Double(plane.transform.columns.3.y)
                let size = plane.planeExtent
                let area = Double(size.width*size.height)
                let p = plane.transform * SIMD4<Float>(plane.center, 1)
                if y > Double(t.y)+0.4, (1.9...8).contains(y-level), area > (high?.area ?? 1.0),
                   !wholeFloor || inView(SIMD3<Float>(p.x, p.y, p.z)) {
                    high = (area,y)
                }
                continue
            }
            guard var row = wall(plane, floor: level) else { continue }
            if wholeFloor {
                let left = FloorPoint(row[0], row[1]), right = FloorPoint(row[2], row[3])
                let extent = floorDistance(left, right)
                let direction = (right - left) / extent
                let projection = simd_dot(here - left, direction)
                let lower = max(0, projection - 3.0), upper = min(extent, projection + 3.0)
                guard upper - lower > 0.3 else { continue }
                let a = left + direction * lower, b = left + direction * upper
                let low = level + 0.65, high = min(row[5] - 0.05, level + 2.0)
                let middle = (a + b) * 0.5
                let positions = [a, middle, b]
                guard positions.contains(where: { point in
                    inView(SIMD3<Float>(Float(point.x), Float(low), Float(point.y))) ||
                    inView(SIMD3<Float>(Float(point.x), Float(high), Float(point.y)))
                }) else { continue }
                row[0] = a.x
                row[1] = a.y
                row[2] = b.x
                row[3] = b.y
            }
            var observations = patches[plane.identifier] ?? []
            let patch = Patch(row: row, lastPosition: here)
            if let last = observations.last, floorDistance(last.lastPosition,here) < 0.32 {
                observations[observations.count-1] = Patch(row: row,lastPosition: last.lastPosition)
            } else {
                observations.append(patch)
                if observations.count > 3 { observations.removeFirst() }
            }
            patches[plane.identifier] = observations
        }
        if let y = high?.y { ceiling = y }
        else if !wholeFloor { ceiling = nil }
        if wholeFloor, patches.count > 240 {
            let nearest = patches.sorted { a,b in
                floorDistance(a.value.last?.lastPosition ?? here, here) <
                    floorDistance(b.value.last?.lastPosition ?? here, here)
            }.prefix(240)
            patches = Dictionary(uniqueKeysWithValues: nearest.map { ($0.key,$0.value) })
        }
        walls = patches.values.compactMap { $0.last?.row }.flatMap { $0 }
        var featureCount = 0
        if let cloud = frame.rawFeaturePoints {
            for (id,p) in zip(cloud.identifiers,cloud.points) {
                guard p.y > Float(level)+0.08 && p.y < Float(level)+8,
                      abs(p.x-t.x) < 15, abs(p.z-t.z) < 15,
                      !wholeFloor || inView(p) else { continue }
                featureCount += 1
                if let old = landmarks[id] {
                    landmarks[id] = Feature(p: p,count: old.count+1)
                } else if landmarks.count < 30000 {
                    landmarks[id] = Feature(p: p,count: 1)
                }
            }
        }
        if wholeFloor {
            let local = patches.values.filter { observations in
                observations.contains { floorDistance($0.lastPosition, here) < 1.5 }
            }.count
            let evidence = min(1, Double(featureCount) / 160) * 0.65 + min(1, Double(local) / 3) * 0.35
            coverage.record(here,evidence: evidence)
        }
        target = projectedTarget(view,level: level)
        if let p = target {
            aim.append(p)
            if aim.count > 3 { aim.removeFirst() }
            if aim.count == 3 && aim.allSatisfy({ floorDistance($0,p) <= 0.055 }) {
                target = aim.reduce(FloorPoint.zero) { $0 + $1 } / Double(aim.count)
                canMark = true
            }
        } else { aim.removeAll() }
        if corners.isEmpty, travelled, fitTask == nil, frame.timestamp-lastFit > 2,
           let evidence = try? snapshot() {
            lastFit = frame.timestamp
            fitTask = Task { [weak self] in
                let fit = await RoomPreviewSolver().fit(evidence)
                guard let self, !Task.isCancelled else { return }
                self.outline = fit
                self.fitTask = nil
            }
        }
        switch tool {
        case .automatic:
            if !corners.isEmpty { hint = "Guided corners are active. Undo the corner marks to return to automatic fitting." }
            else if wholeFloor, let outline {
                let scores = wallSupport(outline)
                if let weak = scores.enumerated().min(by: { $0.element < $1.element }), weak.element < 0.56 {
                    hint = "Scan the amber wall sections from another angle."
                } else {
                    hint = "Save this room before moving on, or cross a marked doorway."
                }
            }
            else if outline != nil { hint = "Check that the outline covers the whole room. Scan the ceiling or build the plan." }
            else if wholeFloor, let confidence = coverage.confidence(near: here), confidence < 0.42 {
                hint = "This area has weak coverage. Move slowly and face a textured wall."
            } else { hint = "Walk around the room. Include each wall and both sides of every corner." }
        case .corner:
            hint = canMark ? "Mark each floor corner in order, just once." : "Aim down at a floor corner and hold steady."
        case .door:
            hint = jambs.count.isMultiple(of: 2) ? "Aim at the base of one door jamb." : "Mark the opposite jamb on the same wall."
        }
    }

    private var trackingLostMessage: String {
        wholeFloor ? "Tracking was lost. Review any saved rooms or start a new capture."
                   : "Tracking was lost. Rescan the room from a well-lit starting point."
    }

    // Use the finite boundary in anchor coordinates. The display rectangle
    // can rotate independently of a vertical plane's transform.
    private func wall(_ plane: ARPlaneAnchor, floor: Double) -> [Double]? {
        let m = plane.transform
        let normal = m.columns.1
        guard abs(normal.y) < 0.1 else { return nil }
        let axis = simd_normalize(SIMD2<Double>(Double(normal.z),-Double(normal.x)))
        let origin = FloorPoint(Double(m.columns.3.x),Double(m.columns.3.z))
        var lo = Double.infinity, hi = -Double.infinity, bottom = lo, top = hi
        for p in plane.geometry.boundaryVertices {
            let v = m * SIMD4<Float>(p,1)
            let x = simd_dot(FloorPoint(Double(v.x),Double(v.z))-origin,axis)
            lo = min(lo,x); hi = max(hi,x)
            bottom = min(bottom,Double(v.y)); top = max(top,Double(v.y))
        }
        guard hi-lo > 0.3, top-bottom > 0.45, top-floor > 0.6 else { return nil }
        let a = origin + axis*lo, b = origin + axis*hi
        return [a.x,a.y,b.x,b.y,bottom,top,min(1,0.5+(top-bottom)*0.28)]
    }

    private func projectedTarget(_ view: ARSCNView, level: Double) -> FloorPoint? {
        let center = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
        guard let query = view.raycastQuery(from: center, allowing: .estimatedPlane, alignment: .horizontal)
            else { return nil }
        return FloorReference.intersection(origin: query.origin,direction: query.direction,level: level)
    }

    func mark() {
        guard tracking, canMark, let view = preview, let frame = view.session.currentFrame,
              case .normal = frame.camera.trackingState, frame.timestamp-lastTime < 0.25 else { return }
        if floorHeight == nil, let (id,level) = floorCandidate {
            let center = CGPoint(x: view.bounds.midX,y: view.bounds.midY)
            guard let query = view.raycastQuery(from: center,allowing: .existingPlaneGeometry,alignment: .horizontal),
                  let hit = view.session.raycast(query).first, hit.anchor?.identifier == id,
                  abs(Double(hit.worldTransform.columns.3.y)-level) <= 0.025,
                  (0.55...2.35).contains(Double(frame.camera.transform.columns.3.y)-level),
                  !wholeFloor || storeys.setFloor(level) else {
                floorFrames = 0
                canMark = false
                return
            }
            floorID = id
            reference = FloorReference(confirmed: level)
            floorHeight = level
            canMark = false
            return
        }
        guard let mean = target, let y = floorHeight, tool != .automatic, marks.count < 64 else { return }
        guard let fresh = projectedTarget(view,level: y), floorDistance(fresh,mean) < 0.04 else {
            aim.removeAll()
            canMark = false
            hint = "Hold steady on the mark until the circle turns green."
            return
        }
        let p = (fresh + mean*3) * 0.25
        if tool == .corner && (corners.count >= 24 || corners.contains(where: { floorDistance(p,$0) < 0.12 })) { return }
        var m = matrix_identity_float4x4
        m.columns.3 = SIMD4(Float(p.x),Float(y),Float(p.y),1)
        let anchor = ARAnchor(transform: m)
        view.session.add(anchor: anchor)
        marks.append(Mark(id: anchor.identifier, kind: tool, level: y, position: p))
        armedDoor = nil
        aim.removeAll()
        canMark = false
    }

    func undo() {
        armedDoor = nil
        if let id = marks.popLast()?.id, let view = preview,
           let anchor = view.session.currentFrame?.anchors.first(where: { $0.identifier == id }) {
            view.session.remove(anchor: anchor)
        }
    }

    func segment() throws -> Segment {
        let evidence = try snapshot()
        var stable = [UInt64: WalkLandmark]()
        if wholeFloor {
            for (id,point) in landmarks where point.count >= 3 {
                stable[id] = WalkLandmark(point: FloorPoint(Double(point.p.x),Double(point.p.z)),
                                          height: Double(point.p.y) - evidence.floor)
            }
        }
        return Segment(evidence: evidence,corners: corners,jambs: jambs,landmarks: stable,coverage: coverage)
    }

    func wallSupport(_ fit: RoomPlanFit) -> [Double] {
        if fit.guided { return fit.corners.map { _ in 0.7 } }
        return zip(fit.sides, fit.lengths).map { side, length in
            min(side.support, min(1, side.observed / length), max(0, 1 - side.residual * 10))
        }
    }

    @discardableResult
    func saveRoom(_ fit: RoomPlanFit, segment: Segment) -> Bool {
        let nearby = segment.landmarks.filter { _,landmark in
            walkInside(landmark.point, fit.corners) || walkBoundaryDistance(landmark.point, fit.corners) < 0.45
        }
        let observation = WalkFootprint(outline: fit.corners,landmarks: nearby,coverage: segment.coverage,
                                        wallSupport: wallSupport(fit))
        let outcome = storeys.capture(fit,observation: observation)
        walkMessage = outcome.message
        guard outcome.accepted else { return false }
        discardSegment()
        nextRoomBoundary = fit.corners
        walkMessage = outcome.message
        return true
    }

    func discardSegment() {
        fitTask?.cancel()
        fitTask = nil
        armedDoor = nil
        if let session = preview?.session {
            let markIDs = Set(marks.map(\.id))
            for anchor in session.currentFrame?.anchors ?? [] where markIDs.contains(anchor.identifier) {
                session.remove(anchor: anchor)
            }
        }
        marks.removeAll()
        path.removeAll()
        patches.removeAll()
        landmarks.removeAll()
        aim.removeAll()
        outline = nil
        ceiling = nil
        target = nil
        firstHeading = nil
        travelled = false
        canMark = false
        walls = []
        tool = .automatic
        coverage = WalkCoverage()
        lastFit = -1
        nextRoomBoundary = nil
        walkMessage = nil
    }

    func undoRoom() {
        guard storeys.undoRoom() else { return }
        if let boundary = nextRoomBoundary, !walk.rooms.contains(where: { $0.observation.outline == boundary }) {
            nextRoomBoundary = nil
        }
        walkMessage = "Undid the last room save or alignment."
    }

    func continueUpstairs() -> Bool {
        guard canContinueUpstairs, let frame = preview?.session.currentFrame,
              case .normal = frame.camera.trackingState, storeys.continueUpstairs() else { return false }
        discardSegment()
        floorID = nil
        floorHeight = nil
        reference = nil
        floorCandidate = nil
        floorFrames = 0
        missingFloorSince = nil
        hint = "Keep the camera open as you go upstairs. On the next level, aim at a clear patch of floor."
        return true
    }

    private func followDoorway(from here: FloorPoint, at time: TimeInterval) -> Bool {
        if var door = armedDoor, time - door.armedAt <= 4 {
            if door.gate.update(here,timestamp: time) {
                armedDoor = nil
                return saveRoom(door.fit,segment: door.segment)
            }
            if walkSegmentDistance(here,door.gate.a,door.gate.b) <= 1.1 {
                armedDoor = door
                return false
            }
        }
        armedDoor = nil
        guard isReady, !jambs.isEmpty, storeys.roomCount < Scan.roomLimit else { return false }
        let height = floorHeight.flatMap { level in ceiling.map { $0 - level } }
        let candidate = corners.isEmpty ? outline : (try? RoomPlanFit.marked(corners,height: height))
        guard var fit = candidate, walkInside(here,fit.corners) else { return false }
        if !fit.guided, wallSupport(fit).contains(where: { $0 < 0.55 }) { return false }
        let currentJambs = jambs
        do {
            for i in stride(from: 0,to: currentJambs.count,by: 2) {
                try fit.addDoor(currentJambs[i],currentJambs[i+1])
            }
            let nearest = fit.doors.min {
                walkSegmentDistance(here,$0.0,$0.1) < walkSegmentDistance(here,$1.0,$1.1)
            }
            guard let door = nearest, walkSegmentDistance(here,door.0,door.1) < 0.8,
                  var gate = WalkDoorGate(a: door.0,b: door.1,room: fit.corners) else { return false }
            _ = gate.update(here,timestamp: time)
            armedDoor = try ArmedDoor(gate: gate,fit: fit,segment: segment(),armedAt: time)
        } catch { return false }
        return false
    }

    func snapshot() throws -> RoomEvidence {
        guard let floorHeight, isReady else {
            throw RoomIssue("Finish the scan and complete any corner or doorway marks.")
        }
        let rows = patches.keys.sorted { $0.uuidString < $1.uuidString }.flatMap { patches[$0] ?? [] }
        var samples = [Double]()
        for key in landmarks.keys.sorted() {
            if let point = landmarks[key], point.count >= 2 {
                samples.append(contentsOf: [Double(point.p.x),Double(point.p.y),Double(point.p.z)])
            }
        }
        return RoomEvidence(walls: rows.prefix(512).flatMap(\.row), samples: samples,
                            path: path.flatMap { [$0.x,$0.y] }, floor: floorHeight, ceiling: ceiling,
                            firstHeading: firstHeading)
    }
}

private actor RoomPreviewSolver {
    func fit(_ evidence: RoomEvidence) -> RoomPlanFit? { try? RoomPlanFit.automatic(evidence) }
}

struct RoomViewfinder: UIViewRepresentable {
    let tracking: RoomTracking
    func makeUIView(context: Context) -> ARSCNView {
        let view = ARSCNView(frame: .zero)
        tracking.attach(view)
        return view
    }
    func updateUIView(_ uiView: ARSCNView, context: Context) {}
    static func dismantleUIView(_ uiView: ARSCNView, coordinator: ()) {
        uiView.session.pause()
    }
}
