import SwiftUI

struct RoomDiagram: View {
    let points: [FloorPoint]
    var closed = false
    var segments: [Double] = []
    var position: FloorPoint?
    var heading: FloorPoint?
    var jambs: [FloorPoint] = []
    var highlight: Int?
    var light = false

    var body: some View {
        Canvas { context,size in
            var bounds = points + jambs
            for i in stride(from: 0, to: segments.count, by: 7) {
                bounds.append(FloorPoint(segments[i],segments[i+1]))
                bounds.append(FloorPoint(segments[i+2],segments[i+3]))
            }
            if let position { bounds.append(position) }
            guard let left = bounds.map(\.x).min(), let right = bounds.map(\.x).max(),
                  let top = bounds.map(\.y).min(), let bottom = bounds.map(\.y).max() else { return }
            let scale = min((Double(size.width)-44)/max(1.0,right-left),
                            (Double(size.height)-44)/max(1.0,bottom-top))
            func project(_ p: FloorPoint) -> CGPoint {
                CGPoint(x: Double(size.width)/2 + scale*(p.x-(left+right)/2),
                        y: Double(size.height)/2 + scale*(p.y-(top+bottom)/2))
            }
            let ink = light ? Color(red: 0.1,green: 0.21,blue: 0.25) : Color.white
            let accent = light ? Color(red: 0,green: 0.48,blue: 0.39) : Color.mint
            func line(_ a: FloorPoint, _ b: FloorPoint, color: Color, width: CGFloat) {
                var path = Path()
                path.move(to: project(a))
                path.addLine(to: project(b))
                context.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: width,lineCap: .round))
            }
            func dot(_ p: FloorPoint, radius: CGFloat, color: Color) {
                let v = project(p)
                let rect = CGRect(x: v.x-radius,y: v.y-radius,width: radius*2,height: radius*2)
                context.fill(Path(ellipseIn: rect),with: .color(color))
            }
            for i in stride(from: 0,to: segments.count,by: 7) {
                let a = FloorPoint(segments[i],segments[i+1])
                let b = FloorPoint(segments[i+2],segments[i+3])
                line(a,b,color: ink.opacity(0.55),width: 2)
            }
            if closed && points.count >= 3 {
                var area = Path()
                area.addLines(points.map(project))
                area.closeSubpath()
                context.fill(area,with: .color(accent.opacity(0.10)))
            }
            for i in points.indices {
                if !closed { dot(points[i],radius: 3,color: accent) }
                if !closed && i == points.count-1 { continue }
                let a = points[i], b = points[(i+1)%points.count]
                let color = highlight == i || !closed ? accent : ink
                line(a,b,color: color,width: highlight == i ? 6 : 2.5)
            }
            for i in jambs.indices {
                dot(jambs[i],radius: 3,color: .orange)
                if i%2 == 1 { line(jambs[i-1],jambs[i],color: .orange,width: 4) }
            }
            if closed {
                for i in points.indices {
                    let center = (points[i]+points[(i+1)%points.count])*0.5
                    dot(center,radius: 12,color: highlight == i ? accent : ink)
                    let label = Text("\(i+1)").font(.caption.bold()).foregroundColor(light ? .white : .black)
                    context.draw(label,at: project(center))
                }
            }
            if let p = position {
                if let heading { line(p,p+heading*(16/scale),color: accent,width: 3) }
                dot(p,radius: 6,color: .white)
                dot(p,radius: 4,color: accent)
            }
        }
        .background(light ? Color(red: 0.94,green: 0.97,blue: 0.96) : Color.black.opacity(0.64))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .accessibilityLabel(closed ? "Floor plan with \(points.count) numbered walls" : "Live floor outline")
    }
}

struct CameraRoomReview: View {
    let fit: RoomPlanFit
    let photos: Bool
    let recognition: RoomRecognition?
    let accept: (Scan) -> Void
    let restart: () -> Void
    @State private var reference: Int?
    @State private var length = ""
    @State private var height = ""
    @State private var comparison = ""
    @State private var checkIndex: Int?
    @State private var acknowledged = false
    @State private var useMarker = true
    @State private var selectedSuggestions: Set<Int> = []
    @FocusState private var editing: Bool

    private func number(_ string: String) -> Double? {
        Double(string.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: ",",with: "."))
    }

    private var markerActive: Bool { reference == nil && useMarker && recognition?.marker != nil }
    private var effectiveReference: Int? { markerActive ? 0 : reference }

    private var effectiveLength: Double? {
        if markerActive, let factor = recognition?.marker?.factor { return fit.lengths[0] * factor }
        return number(length)
    }

    private var measurement: Result<Scan,Error> {
        Result {
            if !height.isEmpty && number(height) == nil { throw RoomIssue("Enter a valid ceiling height.") }
            let scan = try fit.scan(photos: photos,reference: effectiveReference,metres: effectiveLength,enteredHeight: number(height))
            guard let recognition, let scale else { return scan }
            return recognition.applying(to: scan,fit: fit,scale: scale,selected: selectedSuggestions,markerUsed: markerActive)
        }
    }

    private var scale: Double? {
        try? fit.factor(reference: effectiveReference,metres: effectiveLength,photos: photos)
    }

    private var difference: Double? {
        guard let scale, let checkIndex, checkIndex != effectiveReference, let actual = number(comparison),
              (0.12...100).contains(actual) else { return nil }
        return abs(fit.lengths[checkIndex]*scale - actual)
    }

    private var mismatch: Bool {
        guard let difference, let actual = number(comparison) else { return false }
        return difference > max(0.05,0.02*actual)
    }

    private func input(_ label: String, _ text: Binding<String>) -> some View {
        HStack {
            Text(label)
            TextField("Metres",text: text)
                .keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                .focused($editing)
            Text("m").foregroundStyle(.secondary)
        }
    }

    var body: some View {
        Form {
            Section {
                RoomDiagram(points: fit.corners, closed: true, position: fit.viewpoint, heading: fit.heading,
                    jambs: fit.doors.flatMap { [$0.0,$0.1] }, highlight: reference, light: true)
                    .frame(height: 200)
                if let scale {
                    LabeledContent("Floor area",value: String(format: "%.2f m²",fit.area*scale*scale))
                    LabeledContent("Perimeter",value: String(format: "%.2f m",fit.lengths.reduce(0,+)*scale))
                }
                if photos && fit.heading != nil {
                    Text("The green marker shows the first calibrated camera and its direction.").font(.footnote)
                }
            } header: {
                Text(recognition?.isMovie == true ? "Room video" : photos ? "Room photos" : fit.guided ? "Guided corners" : "Automatic outline")
            }
            Section {
                Picker("Reference wall",selection: $reference) {
                    Text(markerActive ? "Printed scale marker" : photos ? "Choose a wall" : "Camera motion").tag(Int?.none)
                    ForEach(fit.corners.indices,id: \.self) { i in Text("Wall \(i+1)").tag(Optional(i)) }
                }
                .onChange(of: reference) { _,_ in
                    length = ""
                    checkIndex = nil
                    comparison = ""
                }
                if reference != nil { input("Measured length",$length) }
            } footer: {
                Text(photos ? "Set the scale with a verified marker or a known inside wall length from corner to corner."
                     : "The camera and motion sensors estimate scale. Use a known wall to correct all distances together.")
            }
            if let recognition {
                RoomRecognitionReview(recognition: recognition,fit: fit,scale: scale,useMarker: $useMarker,selected: $selectedSuggestions)
            }
            Section("Measurements") {
                if let scale {
                    ForEach(fit.corners.indices,id: \.self) { i in
                        LabeledContent("Wall \(i+1)",value: String(format: "%.2f m",fit.lengths[i]*scale))
                            .foregroundStyle(reference == i ? Color.accentColor : Color.primary)
                    }
                    if let h = fit.height, (1.2...30).contains(h*scale) {
                        LabeledContent("Detected ceiling",value: String(format: "%.2f m",h*scale))
                    } else {
                        Text("No reliable ceiling. The plan will use 2.70 m unless you enter a height.").font(.footnote)
                    }
                    input("Height override",$height)
                    if fit.residual > 0 {
                        Text(String(format: "Largest wall fit residual %.1f cm. This describes agreement among observations, not absolute accuracy.",fit.residual*scale*100))
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if case .failure(let issue) = measurement {
                    Text(issue.localizedDescription).font(.callout).foregroundStyle(.orange)
                }
            }
            if scale != nil {
                Section {
                    Picker("Check another wall",selection: $checkIndex) {
                        Text("Optional").tag(Int?.none)
                        ForEach(fit.corners.indices.filter { $0 != effectiveReference },id: \.self) { i in
                            Text("Wall \(i+1)").tag(Optional(i))
                        }
                    }.onChange(of: checkIndex) { _,_ in comparison = "" }
                    if checkIndex != nil {
                        input("Second length",$comparison)
                        if let difference {
                            LabeledContent("Difference",value: String(format: "%.1f cm",difference*100))
                            if mismatch { Text("Check the wall numbers and measurements. Rescan if the difference persists.").foregroundStyle(.orange) }
                        }
                    }
                } footer: {
                    Text("Use an independent length to check the plan. This check does not change the scale.")
                }
            }
            Section {
                if case .success(let scan) = measurement {
                    Toggle("I checked the outline and dimensions",isOn: $acknowledged)
                        .accessibilityIdentifier("roomChecked")
                    Button("Use floor plan") { accept(scan) }
                        .disabled(!acknowledged || (checkIndex != nil && difference == nil) || mismatch)
                }
                Button("Start over",role: .destructive,action: restart)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: [length,height,comparison]) { _,_ in acknowledged = false }
        .onChange(of: reference) { _,_ in acknowledged = false }
        .onChange(of: useMarker) { _,_ in
            acknowledged = false
            checkIndex = nil
            comparison = ""
        }
        .onChange(of: selectedSuggestions) { _,_ in acknowledged = false }
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { editing = false }
            }
        }
    }
}
