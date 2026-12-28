import SwiftUI

extension RoomPlanFit {
    func placed(_ transform: WalkTransform) -> RoomPlanFit {
        var result = RoomPlanFit(corners: corners.map(transform.point),sides: sides,height: height,guided: guided)
        result.doors = doors.map { (transform.point($0.0),transform.point($0.1),$0.2) }
        result.viewpoint = viewpoint.map(transform.point)
        result.heading = heading.map(transform.direction)
        return result
    }
}

struct WalkMap: View {
    let walk: WalkLedger<RoomPlanFit>
    var current: [FloorPoint] = []
    var currentSupport: [Double] = []
    var coverage = WalkCoverage()
    var position: FloorPoint?
    var heading: FloorPoint?
    var light = false

    private let accent = Color(red: 0.02, green: 0.48, blue: 0.40)

    var body: some View {
        Canvas { context,size in
            let transform = walk.cameraTransform
            let placedCurrent = current.map(transform.point)
            let camera = position.map(transform.point)
            let finished = walk.rooms.map(\.polygon)
            var tileSets = walk.rooms.map { ($0.observation.coverage, $0.transform) }
            tileSets.append((coverage,transform))
            let tiles = tileSets.flatMap { coverage, frame in
                coverage.cells.map { (frame.point($0.key.center),$0.value.confidence) }
            }
            var extent = finished.flatMap { $0 } + placedCurrent + tiles.map { $0.0 }
            if let camera { extent.append(camera) }
            guard let x0 = extent.map(\.x).min(), let x1 = extent.map(\.x).max(),
                  let y0 = extent.map(\.y).min(), let y1 = extent.map(\.y).max() else { return }
            let scale = min(max(4,size.width - 22)/max(1.2,x1-x0),max(4,size.height - 22)/max(1.2,y1-y0))
            let origin = FloorPoint((x0+x1)*0.5,(y0+y1)*0.5)
            let ink = light ? Color(red: 0.12,green: 0.22,blue: 0.21) : .white
            let green = light ? accent : .mint

            func project(_ p: FloorPoint) -> CGPoint {
                CGPoint(x: size.width*0.5+(p.x-origin.x)*scale,
                        y: size.height*0.5+(p.y-origin.y)*scale)
            }

            func polygon(_ points: [FloorPoint], closed: Bool) -> Path {
                var path = Path()
                path.addLines(points.map(project))
                if closed { path.closeSubpath() }
                return path
            }

            for room in finished {
                context.fill(polygon(room,closed: true),with: .color(ink.opacity(0.08)))
            }
            for (p, value) in tiles {
                let center = project(p)
                let side = max(3,scale*WalkCoverage.Tile.size*0.87)
                let tile = CGRect(x: center.x-side/2,y: center.y-side/2,width: side,height: side)
                let color = value >= 0.63 ? green : .orange
                context.fill(Path(roundedRect: tile,cornerRadius: min(3,side*0.12)),with: .color(color.opacity(0.52)))
            }
            for (index,room) in finished.enumerated() {
                let support = walk.rooms[index].observation.wallSupport
                for i in room.indices {
                    let weak = support[i] < 0.56
                    context.stroke(polygon([room[i],room[(i+1) % room.count]],closed: false),
                                   with: .color(weak ? .orange : ink),
                                   style: StrokeStyle(lineWidth: 1.5,dash: weak ? [4,3] : []))
                }
                let center = room.reduce(FloorPoint.zero,+) / Double(room.count)
                context.draw(Text("\(index+1)").font(.caption.bold()).foregroundColor(ink),at: project(center))
            }
            for i in placedCurrent.indices {
                let closing = i == placedCurrent.count - 1
                guard !closing || currentSupport.count == placedCurrent.count else { continue }
                let strong = currentSupport.indices.contains(i) && currentSupport[i] >= 0.56
                let color = strong ? green : .orange
                let edge = polygon([placedCurrent[i],placedCurrent[(i+1) % placedCurrent.count]],closed: false)
                context.stroke(edge,with: .color(color),style: StrokeStyle(lineWidth: 2.5,dash: strong ? [] : [4,3]))
            }
            if let camera {
                let p = project(camera)
                if let heading {
                    let end = camera + transform.direction(heading) * (15/scale)
                    context.stroke(polygon([camera,end],closed: false),with: .color(green),lineWidth: 2.5)
                }
                context.fill(Path(ellipseIn: CGRect(x: p.x-4,y: p.y-4,width: 8,height: 8)),with: .color(ink))
                context.fill(Path(ellipseIn: CGRect(x: p.x-2.5,y: p.y-2.5,width: 5,height: 5)),with: .color(green))
            }
        }
        .background(light ? Color(red: 0.94,green: 0.97,blue: 0.96) : .black.opacity(0.76))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .accessibilityLabel("Floor coverage. \(walk.rooms.count) saved rooms. Green shows stronger observations and amber shows weaker coverage.")
    }
}

@MainActor
struct WalkReview: View {
    @ObservedObject var tracking: RoomTracking
    let close: () -> Void
    let accept: ([Scan]) -> Void
    @State private var checked = false
    @State private var issue: String?

    private func export() {
        do {
            let levels = tracking.storeys.levels
            guard let origin = tracking.storeys.sharedOrigin, let base = levels.first else { return }
            let scans = try levels.enumerated().flatMap { index, level in
                try level.rooms.map { placement in
                    var scan = try placement.room.placed(placement.transform).scan(photos: false,sharedOrigin: origin)
                    if levels.count > 1 {
                        scan.storey = index
                        scan.elevation = level.height - base.height
                    }
                    return scan
                }
            }
            accept(scans)
        } catch { issue = error.localizedDescription }
    }

    private func continueUpstairs() {
        guard tracking.continueUpstairs() else {
            issue = "Tracking is unavailable. You can still use the saved rooms."
            return
        }
        close()
    }

    var body: some View {
        NavigationStack {
            Form {
                if !tracking.storeys.completed.isEmpty {
                    Section("Saved levels") {
                        ForEach(Array(tracking.storeys.completed.enumerated()),id: \.offset) { index, level in
                            LabeledContent("Level \(index + 1)",value: "\(level.rooms.count) saved")
                        }
                    }
                }
                if !tracking.walk.rooms.isEmpty {
                    Section("Level \(tracking.storeys.levelNumber)") {
                        WalkMap(walk: tracking.walk,light: true).frame(height: 246)
                        HStack {
                            Label("Stronger coverage",systemImage: "square.fill").foregroundStyle(.teal)
                            Spacer()
                            Label("Weak coverage",systemImage: "square.fill").foregroundStyle(.orange)
                        }.font(.caption)
                        if case .revisited(let room)? = tracking.walk.lastOutcome {
                            Text("Revisiting room \(room + 1) updated the alignment. Undo to restore the previous placement.")
                        }
                    }
                    Section("Saved rooms on this level") {
                        ForEach(Array(tracking.walk.rooms.enumerated()),id: \.offset) { index, room in
                            VStack(alignment: .leading,spacing: 4) {
                                LabeledContent("Room \(index+1)",value: String(format: "%.2f m²",room.room.area))
                                Text("\(room.room.corners.count) walls · \(room.room.doors.count) marked doors")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        if tracking.walk.canUndo {
                            Button("Undo last room or alignment",systemImage: "arrow.uturn.backward") {
                                tracking.undoRoom()
                                checked = false
                            }
                        }
                    }
                }
                if tracking.storeys.roomCount > 0 {
                    Section {
                        Toggle("I checked the room outlines and alignment",isOn: $checked)
                        Button("Use saved rooms",action: export).disabled(!checked)
                        if tracking.storeys.canContinue {
                            Button("Continue upstairs",action: continueUpstairs)
                                .disabled(!checked || !tracking.canContinueUpstairs)
                        }
                    } footer: {
                        Text("Experimental camera capture. Only saved rooms are included. Verify measurements on site. Rooms without a detected ceiling use 2.70 m.")
                        if tracking.storeys.canContinue {
                            Text("Continuing upstairs clears the in-progress room. Save it before leaving this level.")
                        }
                    }
                }
                if let issue { Text(issue).foregroundStyle(.orange) }
            }
            .navigationTitle("Review scan")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tracking.failure == nil ? "Keep scanning" : "Back",action: close)
                }
            }
        }
    }
}
