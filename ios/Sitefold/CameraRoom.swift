import ARKit
import AVFoundation
import Metal
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// A live scan estimates distances with visual-inertial tracking. The still
/// photo workflow has no motion data and must supply a scale in review.
@MainActor
struct CameraRoom: View {
    let finish: (Scan?) -> Void
    @Environment(\.scenePhase) private var scenePhase
    @State private var tracking: RoomTracking?
    @State private var camera: LiveCamera?
    @State private var photos: RoomImages?
    @State private var count = 0
    @State private var picks = [PhotosPickerItem]()
    @State private var importing = false
    @State private var progress: Double?
    @State private var stage = ""
    @State private var result: RoomPlanFit?
    @State private var usingPhotos = false
    @State private var error: String?
    @State private var job: Task<Void,Never>?
    @State private var token = UUID()
    @State private var idle: Bool?
    @State private var closed = false
    private let teal = Color(red: 0.02, green: 0.48, blue: 0.40)

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(result == nil ? "Camera room" : "Check measurements")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { close(nil) }.accessibilityIdentifier("cancelRoomScan")
                    }
                }
        }
        .interactiveDismissDisabled()
        .tint(teal)
        .alert("Check the capture",isPresented: Binding(get: { error != nil },set: { if !$0 { error = nil } })) {
            Button("OK") { error = nil }
        } message: { Text(error ?? "") }
        .onChange(of: scenePhase) { _,phase in
            if phase == .background && (tracking != nil || camera != nil || progress != nil) {
                restart()
                error = "Keep Sitefold open while scanning. Start a new capture."
            }
        }
        .onDisappear { if !closed { restart() } }
    }

    @ViewBuilder private var content: some View {
        if let result {
            CameraRoomReview(fit: result,photos: usingPhotos,accept: { close($0) },restart: restart)
        } else if let tracking {
            LiveRoomControls(session: tracking,restart: restart,build: solveLive)
                .disabled(progress != nil)
                .overlay { if progress != nil { ProgressView("Fitting walls").padding().background(.regularMaterial,in: RoundedRectangle(cornerRadius: 16)) } }
        } else if let progress {
            VStack(spacing: 16) {
                ProgressView(value: progress).progressViewStyle(.linear)
                Text(stage).font(.headline)
                Text("Keep Sitefold open. Images are processed on this device.").foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.center).padding(26).frame(maxWidth: 480)
        } else if let camera, let photos {
            LiveCameraView(camera: camera,count: count,limit: 100,save: { data in
                try await photos.add(data)
                try Task.checkCancellation()
                count += 1
            },finish: {
                camera.stop()
                self.camera = nil
                solvePhotos(captured: photos)
            },failed: { failure in
                restart()
                error = failure.localizedDescription
            },interior: true)
        } else {
            choices
        }
    }

    private var choices: some View {
        ScrollView {
            VStack(alignment: .leading,spacing: 17) {
                Label("Live room scan",systemImage: "viewfinder").font(.title2.bold())
                Text("Set the floor, then walk around one room. Sitefold finds the walls and estimates distances using the rear camera and motion sensors.")
                if ARWorldTrackingConfiguration.isSupported {
                    Button { start(stills: false) } label: {
                        Label("Start live scan",systemImage: "camera").frame(maxWidth: .infinity)
                    }.buttonStyle(.borderedProminent)
                } else {
                    Text("Live tracking is unavailable here. You can still use overlapping photos.").foregroundStyle(.secondary)
                }
                Divider()
                Label("Photos only",systemImage: "photo.on.rectangle").font(.title2.bold())
                Text("Take 30–60 overlapping views while moving sideways. Include the floor, ceiling and corners. Keep the same lens. Use one known wall length to set the scale.")
                if MTLCreateSystemDefaultDevice() != nil {
                    if LiveCamera.available {
                        Button { start(stills: true) } label: {
                            Label("Take room photos",systemImage: "camera.fill").frame(maxWidth: .infinity)
                        }.buttonStyle(.bordered)
                    }
                    PhotosPicker(selection: $picks,maxSelectionCount: 100,selectionBehavior: .ordered,
                                 matching: .images,preferredItemEncoding: .current) {
                        Label("Choose room photos",systemImage: "photo.stack").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .onChange(of: picks) { _,items in
                        guard !items.isEmpty else { return }
                        picks = []
                        solvePhotos(picks: items)
                    }
                    Button { importing = true } label: {
                        Label("Choose from Files",systemImage: "folder").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .fileImporter(isPresented: $importing,allowedContentTypes: [.image],allowsMultipleSelection: true) { response in
                        switch response {
                        case .success(let urls):
                            guard !urls.isEmpty else { return }
                            solvePhotos(urls: urls.sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending })
                        case .failure(let failure):
                            if (failure as NSError).code != NSUserCancelledError { error = failure.localizedDescription }
                        }
                    }
                    Text("Choose 6–100 local photos in capture order. Files uses filename order.").font(.footnote)
                } else { Text("Photo reconstruction requires Metal graphics.") }
                Text("Both modes work without LiDAR. Camera originals are temporary. Only measurements go to your plan. Verify important dimensions on site.")
                    .font(.footnote).foregroundStyle(.secondary)
                #if targetEnvironment(simulator) && DEBUG
                if let fixture = ProcessInfo.processInfo.environment["SITEFOLD_TEST_CAMERA_ROOM"],
                   let rows = try? JSONDecoder().decode([Double].self,from: Data(fixture.utf8)) {
                    Button("Use test walls") {
                        do { result = try RoomPlanFit.automatic(RoomEvidence(walls: rows,path: [1,1,1.8,1.2],floor: 0,ceiling: 2.8)) }
                        catch { self.error = error.localizedDescription }
                    }.accessibilityIdentifier("testRoomWalls")
                }
                #endif
            }.controlSize(.large).padding(24).frame(maxWidth: 540)
        }
    }

    private func start(stills: Bool) {
        let id = token
        stage = "Opening the camera"
        progress = 0
        job = Task {
            let allowed = await AVCaptureDevice.requestAccess(for: .video)
            guard !Task.isCancelled, id == token, !closed else { return }
            progress = nil
            guard allowed else {
                error = "Enable Sitefold camera access in Settings or choose existing photos."
                return
            }
            do {
                keepAwake()
                if stills {
                    photos = try RoomImages()
                    camera = try LiveCamera()
                } else { tracking = RoomTracking() }
            } catch {
                restart()
                self.error = error.localizedDescription
            }
        }
    }

    private func solvePhotos(captured: RoomImages? = nil, picks: [PhotosPickerItem] = [], urls: [URL] = []) {
        keepAwake()
        usingPhotos = true
        stage = "Preparing room photos"
        progress = 0
        let id = token
        job = Task {
            do {
                let images = try captured ?? RoomImages()
                let plan = try await images.solve(picks: picks,urls: urls) { label,fraction in
                    await MainActor.run {
                        if id == token, let prior = progress, fraction >= prior {
                            stage = label
                            progress = fraction
                        }
                    }
                }
                try Task.checkCancellation()
                guard id == token else { return }
                stop()
                result = plan
            } catch {
                guard id == token, !Task.isCancelled else { return }
                // In-app photographs have no library copy. Preserve the set
                // on an unsuccessful solve so the user can add coverage.
                if captured != nil, count < 100, let resumed = try? LiveCamera() {
                    token = UUID()
                    progress = nil
                    camera = resumed
                    self.error = error.localizedDescription + " Your photos are still here. Add overlapping views and try again."
                    return
                }
                restart()
                self.error = error.localizedDescription
            }
        }
    }

    private func solveLive() {
        guard let tracking, progress == nil else { return }
        do {
            let snapshot = try tracking.snapshot()
            let corners = tracking.corners, doors = tracking.jambs
            let id = token
            progress = 0
            job = Task {
                do {
                    let plan = try await RoomBuilder().build(snapshot,corners: corners,jambs: doors)
                    try Task.checkCancellation()
                    guard id == token else { return }
                    if let failure = tracking.failure { throw RoomIssue(failure) }
                    stop()
                    result = plan
                } catch {
                    guard id == token, !Task.isCancelled else { return }
                    progress = nil
                    self.error = error.localizedDescription
                }
            }
        } catch { self.error = error.localizedDescription }
    }

    private func keepAwake() {
        if idle == nil { idle = UIApplication.shared.isIdleTimerDisabled }
        UIApplication.shared.isIdleTimerDisabled = true
    }

    private func stop() {
        token = UUID()
        job?.cancel()
        job = nil
        tracking?.stop()
        tracking = nil
        camera?.stop()
        camera = nil
        photos = nil
        count = 0
        progress = nil
        if let idle { UIApplication.shared.isIdleTimerDisabled = idle }
        idle = nil
    }

    private func restart() {
        stop()
        usingPhotos = false
        result = nil
    }

    private func close(_ scan: Scan?) {
        guard !closed else { return }
        closed = true
        stop()
        finish(scan)
    }
}

private actor RoomBuilder {
    func build(_ evidence: RoomEvidence,corners: [FloorPoint],jambs: [FloorPoint]) throws -> RoomPlanFit {
        var fit = corners.isEmpty ? try RoomPlanFit.automatic(evidence)
            : try RoomPlanFit.marked(corners,height: evidence.ceiling.map { $0-evidence.floor })
        for i in stride(from: 0,to: jambs.count,by: 2) {
            try fit.addDoor(jambs[i],jambs[i+1])
        }
        return fit
    }
}

@MainActor
private struct LiveRoomControls: View {
    @ObservedObject var session: RoomTracking
    @Environment(\.verticalSizeClass) private var vertical
    let restart: () -> Void
    let build: () -> Void

    var body: some View {
        if let failure = session.failure {
            VStack(spacing: 20) {
                Text(failure).multilineTextAlignment(.center)
                Button("Start over",action: restart).buttonStyle(.borderedProminent)
            }.padding()
        } else {
            let compact = vertical == .compact
            let layout = compact ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
            layout {
                RoomViewfinder(tracking: session)
                    .frame(maxWidth: .infinity,maxHeight: .infinity)
                    .clipped()
                    .overlay {
                        if session.floorHeight == nil || session.tool != .automatic {
                            Circle().strokeBorder(session.canMark ? .mint : .white,lineWidth: 3)
                                .frame(width: 32,height: 32)
                                .overlay(Circle().fill(.white).frame(width: 5,height: 5))
                                .shadow(radius: 3)
                        }
                    }
                    .overlay(alignment: .topTrailing) {
                        if session.floorHeight != nil {
                            let auto = session.corners.isEmpty ? session.outline : nil
                            RoomDiagram(points: auto?.corners ?? session.corners,closed: auto != nil,
                                        segments: session.walls,position: session.position,
                                        heading: session.heading,jambs: session.jambs)
                                .frame(width: compact ? 114 : 150,height: compact ? 88 : 126).padding(10)
                        }
                    }
                VStack(spacing: 10) {
                    if session.floorHeight != nil {
                        Picker("Capture mode",selection: $session.tool) {
                            ForEach(RoomTracking.Tool.allCases,id: \.self) { tool in Text(tool.rawValue).tag(tool) }
                        }.pickerStyle(.segmented)
                    }
                    Text(session.hint).font(.subheadline).multilineTextAlignment(.center)
                    if session.floorHeight == nil {
                        Button("Set floor",action: session.mark)
                            .buttonStyle(.borderedProminent).disabled(!session.canMark)
                    } else {
                        HStack(spacing: 12) {
                            if session.corners.isEmpty, let outline = session.outline {
                                Text(String(format: "%d walls · %.1f m²",outline.corners.count,outline.area))
                            } else {
                                Text(session.corners.isEmpty ? "\(session.walls.count/7) wall patches" : "\(session.corners.count) corners")
                            }
                            Text("\(session.jambs.count/2) doors")
                            if session.ceiling != nil { Label("Ceiling",systemImage: "checkmark") }
                        }.font(.caption.monospacedDigit())
                        HStack {
                            if !session.marks.isEmpty {
                                Button(action: session.undo) { Image(systemName: "arrow.uturn.backward") }
                                    .accessibilityLabel("Undo mark")
                            }
                            if session.tool != .automatic {
                                Button(session.tool == .corner ? "Mark corner" : "Mark jamb",action: session.mark)
                                    .disabled(!session.canMark)
                            }
                            Button("Build plan",action: build)
                                .buttonStyle(.borderedProminent).disabled(!session.isReady)
                        }
                        if !session.travelled { Text("Move sideways to establish scale.").font(.footnote) }
                        else if !session.jambs.count.isMultiple(of: 2) { Text("Complete the door pair or undo the last mark.").font(.footnote) }
                        else if session.corners.count == 1 || session.corners.count == 2 { Text("Mark at least three corners or undo all to use Auto.").font(.footnote) }
                        Button("Restart",role: .destructive,action: restart).font(.footnote)
                    }
                }.buttonStyle(.bordered).controlSize(compact ? .regular : .large)
                    .padding(12).frame(maxWidth: compact ? 330 : 540)
            }
        }
    }
}
