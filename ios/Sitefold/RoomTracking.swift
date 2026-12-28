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
    var isReady: Bool {
        tracking && failure == nil && travelled && floorHeight != nil &&
            (corners.isEmpty || corners.count >= 3) && jambs.count.isMultiple(of: 2)
    }

    func attach(_ view: ARSCNView) {
        guard !started else { return }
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

    private func fail(_ message: String) {
        guard started else { return }
        stop()
        failure = message
    }

    nonisolated func session(_ session: ARSession, didFailWithError error: Error) {
        let message = error.localizedDescription
        Task { @MainActor [weak self] in self?.fail(message) }
    }

    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        Task { @MainActor [weak self] in self?.fail("Tracking was interrupted. Start a new room to keep measurements consistent.") }
    }

    private func observe() {
        guard let view = preview, let frame = view.session.currentFrame,
              frame.timestamp > lastTime else { return }
        lastTime = frame.timestamp
        target = nil
        canMark = false
        guard case .normal = frame.camera.trackingState else {
            aim.removeAll()
            if lostSince == nil { lostSince = frame.timestamp }
            tracking = false
            floorFrames = 0
            hint = "Hold steady. Face a well-lit, textured surface."
            if floorHeight != nil, let lostSince, frame.timestamp - lostSince > 4 {
                fail("Tracking was lost. Rescan the room from a well-lit starting point.")
            }
            return
        }
        lostSince = nil
        tracking = true
        let t = frame.camera.transform.columns.3
        let here = FloorPoint(Double(t.x),Double(t.z))
        position = here
        let axis = frame.camera.transform.columns.2
        let direction = FloorPoint(-Double(axis.x),-Double(axis.z))
        heading = simd_length(direction) > 0.1 ? simd_normalize(direction) : nil
        let center = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
        guard let floorHeight else {
            hint = "Aim at a clear patch of floor. Move sideways until the circle turns green."
            guard let query = view.raycastQuery(from: center, allowing: .existingPlaneGeometry, alignment: .horizontal),
                  let hit = view.session.raycast(query).first, let plane = hit.anchor as? ARPlaneAnchor else {
                floorFrames = 0
                return
            }
            let y = Double(hit.worldTransform.columns.3.y)
            guard (0.55...2.35).contains(Double(t.y)-y) else { floorFrames = 0; return }
            if let (prior,level) = floorCandidate, prior == plane.identifier, abs(level-y) <= 0.025 {
                floorFrames += 1
            } else { floorFrames = 1 }
            floorCandidate = (plane.identifier,y)
            canMark = floorFrames >= 4
            if canMark {
                hint = String(format: "Camera %.2f m above the surface. Check this is the floor.",Double(t.y)-y)
            }
            return
        }

        if let prior = path.last, floorDistance(prior,here) > 0.9 {
            return fail("The camera position jumped. Restart in better light.")
        }
        if path.last.map({ floorDistance($0,here) > 0.075 }) ?? true {
            if path.count >= 1800 { return fail("This capture is too long. Scan a single room at a time.") }
            if path.isEmpty { firstHeading = heading }
            path.append(here)
            if let first = path.first, floorDistance(first,here) > 0.45 { travelled = true }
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
        patches = patches.filter { visible.contains($0.key) }
        var high: (area: Double,y: Double)?
        for plane in planes {
            if plane.alignment == .horizontal {
                let y = Double(plane.transform.columns.3.y)
                let size = plane.planeExtent
                let area = Double(size.width*size.height)
                if y > Double(t.y)+0.4, (1.9...8).contains(y-level), area > (high?.area ?? 1.0) {
                    high = (area,y)
                }
                continue
            }
            guard let row = wall(plane, floor: level) else { continue }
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
        ceiling = high?.y
        walls = patches.values.compactMap { $0.last?.row }.flatMap { $0 }
        if let cloud = frame.rawFeaturePoints {
            for (id,p) in zip(cloud.identifiers,cloud.points) {
                guard p.y > Float(level)+0.08 && p.y < Float(level)+8,
                      abs(p.x-t.x) < 15, abs(p.z-t.z) < 15 else { continue }
                if let old = landmarks[id] {
                    landmarks[id] = Feature(p: p,count: old.count+1)
                } else if landmarks.count < 30000 {
                    landmarks[id] = Feature(p: p,count: 1)
                }
            }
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
            else if outline != nil { hint = "Check that the outline covers the whole room. Scan the ceiling or build the plan." }
            else { hint = "Walk around the room. Include each wall and both sides of every corner." }
        case .corner:
            hint = canMark ? "Mark each floor corner in order, just once." : "Aim down at a floor corner and hold steady."
        case .door:
            hint = jambs.count.isMultiple(of: 2) ? "Aim at the base of one door jamb." : "Mark the opposite jamb on the same wall."
        }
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
                  abs(Double(hit.worldTransform.columns.3.y)-level) < 0.025 else {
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
        aim.removeAll()
        canMark = false
    }

    func undo() {
        if let id = marks.popLast()?.id, let view = preview,
           let anchor = view.session.currentFrame?.anchors.first(where: { $0.identifier == id }) {
            view.session.remove(anchor: anchor)
        }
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
