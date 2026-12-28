import CoreImage
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct RoomMoviePicker: View {
    let receive: (Result<URL,Error>) -> Void
    @State private var importing = false

    var body: some View {
        Button { importing = true } label: {
            Label("Choose room video", systemImage: "film").frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .fileImporter(isPresented: $importing, allowedContentTypes: [.quickTimeMovie,.mpeg4Movie],
                      allowsMultipleSelection: false) { result in
            switch result {
            case .success(let urls):
                if let url = urls.first { receive(.success(url)) }
            case .failure(let failure):
                if (failure as NSError).code != NSUserCancelledError { receive(.failure(failure)) }
            }
        }
    }
}

@MainActor
struct RoomScaleMarkerLink: View {
    @State private var document: URL?

    var body: some View {
        if let document {
            ShareLink(item: document) {
                Label("Share printable 15 cm scale marker", systemImage: "printer")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            Text("Print at actual size. Verify the 15 cm check line, then keep one marker flat and visible from several positions.")
                .font(.footnote).foregroundStyle(.secondary)
        } else {
            Color.clear.frame(height: 0).task { document = RoomScaleMarkerPrint.document }
        }
    }
}

@MainActor
private enum RoomScaleMarkerPrint {
    static let document: URL? = {
        let payload = Data(RoomRecognition.Marker.payload.utf8)
        guard let filter = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        filter.setValue(payload, forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let qr = filter.outputImage,
              let image = CIContext().createCGImage(qr, from: qr.extent) else { return nil }
        let w = image.width, h = image.height
        guard let gray = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                   space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue),
              let storage = gray.data else { return nil }
        gray.setFillColor(gray: 1, alpha: 1)
        gray.fill(CGRect(x: 0,y: 0,width: w,height: h))
        gray.interpolationQuality = .none
        gray.draw(image,in: CGRect(x: 0,y: 0,width: w,height: h))
        let raster = Data(bytes: storage, count: w*h)
        let black = raster.indices.filter { raster[$0] < 128 }
        guard let minX = black.map({ $0%w }).min(), let maxX = black.map({ $0%w }).max(),
              let minY = black.map({ $0/w }).min(), let maxY = black.map({ $0/w }).max(),
              maxX-minX == maxY-minY else { return nil }
        let paper = CGRect(x: 0,y: 0,width: 612,height: 792)
        let width = RoomRecognition.Marker.metres * 1000 / 25.4 * 72
        let pitch = width/Double(maxX-minX+1)
        let left = (Double(paper.width)-width)/2, top = 168.0
        let pdf = UIGraphicsPDFRenderer(bounds: paper).pdfData { document in
            document.beginPage()
            let context = document.cgContext
            context.setFillColor(gray: 1, alpha: 1)
            context.fill(paper)
            context.setFillColor(gray: 0, alpha: 1)
            let title: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: 22),
                                                        .foregroundColor: UIColor.black]
            let details: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 12),
                                                          .foregroundColor: UIColor.black]
            ("Sitefold scale marker" as NSString).draw(at: CGPoint(x: left,y: 47),withAttributes: title)
            ("Print at 100% actual size. Verify the line below measures 150 mm." as NSString)
                .draw(at: CGPoint(x: left,y: 77),withAttributes: details)
            ("Keep this page flat and still. Use one marker per room." as NSString)
                .draw(at: CGPoint(x: left,y: 95),withAttributes: details)
            for index in black {
                let x = left+Double(index%w-minX)*pitch
                let y = top+Double(index/w-minY)*pitch
                context.fill(CGRect(x: x,y: y,width: pitch,height: pitch))
            }
            let line = top+width+85
            context.fill(CGRect(x: left,y: line,width: width,height: 1))
            for x in [left,left+width] {
                context.fill(CGRect(x: x-0.5,y: line-5,width: 1,height: 11))
            }
            ("150 mm check line" as NSString).draw(at: CGPoint(x: left,y: line+12),withAttributes: details)
        }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("Sitefold-15-cm-scale-marker.pdf")
        return (try? pdf.write(to: url,options: .atomic)) == nil ? nil : url
    }()
}

struct RoomRecognitionReview: View {
    let recognition: RoomRecognition
    let fit: RoomPlanFit
    let scale: Double?
    @Binding var useMarker: Bool
    @Binding var selected: Set<Int>

    var body: some View {
        if let marker = recognition.marker {
            Section {
                Toggle("Use printed scale marker", isOn: $useMarker)
            } footer: {
                Text("The 15 cm marker agreed across \(marker.views) calibrated views. Confirm the printed size before using it. A measured wall overrides the marker.")
            }
        }
        Section {
            if recognition.suggestions.isEmpty {
                Text("No openings or furniture met the evidence requirements.").foregroundStyle(.secondary)
            } else {
                RecognitionDiagram(fit: fit, suggestions: recognition.suggestions, selected: selected)
                    .frame(height: 172)
                ForEach(recognition.suggestions.indices, id: \.self) { i in
                    let suggestion = recognition.suggestions[i]
                    Toggle(isOn: Binding(get: { selected.contains(i) }, set: {
                        if $0 { selected.insert(i) } else { selected.remove(i) }
                    })) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("\(i+1). \(suggestion.kind.rawValue.capitalized)")
                            Text(description(suggestion)).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        } header: {
            Text("Opening and furniture suggestions")
        } footer: {
            if !recognition.suggestions.isEmpty {
                Text("Compare each numbered suggestion with the room. Include only items you recognize.")
            }
        }
    }

    private func description(_ suggestion: RoomRecognition.Suggestion) -> String {
        let views = "\(suggestion.views) views"
        switch suggestion.placement {
        case .opening(let wall, let left, let right):
            guard let scale else { return "Wall \(wall+1) · \(views)" }
            return String(format: "Wall %d · %.2f m wide · %@", wall+1, (right-left)*scale, views)
        case .furniture(let footprint):
            guard let scale else { return views }
            return String(format: "%.2f × %.2f m · %@", footprint.width*scale, footprint.depth*scale, views)
        }
    }
}

private struct RecognitionDiagram: View {
    let fit: RoomPlanFit
    let suggestions: [RoomRecognition.Suggestion]
    let selected: Set<Int>

    var body: some View {
        Canvas { context,size in
            guard let x = fit.corners.map(\.x).min(), let maxX = fit.corners.map(\.x).max(),
                  let y = fit.corners.map(\.y).min(), let maxY = fit.corners.map(\.y).max() else { return }
            let scale = min((Double(size.width)-44)/max(0.1,maxX-x),
                            (Double(size.height)-44)/max(0.1,maxY-y))
            func project(_ p: FloorPoint) -> CGPoint {
                CGPoint(x: Double(size.width)/2+(p.x-(x+maxX)/2)*scale,
                        y: Double(size.height)/2+(p.y-(y+maxY)/2)*scale)
            }
            var outline = Path()
            outline.addLines(fit.corners.map(project))
            outline.closeSubpath()
            context.stroke(outline,with: .color(.secondary),lineWidth: 2)
            for (i,suggestion) in suggestions.enumerated() {
                var path = Path()
                let point: CGPoint
                switch suggestion.placement {
                case .opening(let wall, let left, let right):
                    let a = fit.corners[wall], b = fit.corners[(wall+1)%fit.corners.count]
                    let axis = (b-a)/floorDistance(a,b)
                    let start = project(a+axis*left), end = project(a+axis*right)
                    path.move(to: start)
                    path.addLine(to: end)
                    point = CGPoint(x: (start.x+end.x)/2,y: (start.y+end.y)/2)
                case .furniture(let footprint):
                    let a = footprint.axis*footprint.width/2
                    let b = SIMD2(-footprint.axis.y,footprint.axis.x)*footprint.depth/2
                    let c = footprint.center
                    path.addLines([c-a-b,c+a-b,c+a+b,c-a+b].map(project))
                    path.closeSubpath()
                    point = project(c)
                }
                let color = selected.contains(i) ? Color.teal : Color.orange
                context.stroke(path,with: .color(color),style: StrokeStyle(lineWidth: 3,lineCap: .round))
                context.fill(Path(ellipseIn: CGRect(x: point.x-10,y: point.y-10,width: 20,height: 20)),with: .color(color))
                context.draw(Text("\(i+1)").font(.caption.bold()).foregroundStyle(Color.black),at: point)
            }
        }
        .accessibilityLabel("Numbered positions of suggestions")
    }
}

extension RoomRecognition {
    func applying(to scan: Scan, fit: RoomPlanFit, scale: Double?, selected: Set<Int>, markerUsed: Bool) -> Scan {
        guard let scale, let origin = fit.corners.first else { return scan }
        var result = scan
        if let prior = scan.camera {
            let usingScaleMarker = markerUsed && marker != nil
            var details = usingScaleMarker
                ? Scan.CameraDetails(method: prior.method, heightMeasured: prior.heightMeasured,
                    heightEntered: prior.heightEntered, scaled: true, referenceWall: nil, referenceLength: nil,
                    residual: prior.residual, guided: prior.guided)
                : prior
            if usingScaleMarker { details.scaleMarker = Marker.metres }
            if isMovie { details.capture = "video" }
            result.camera = details
        }
        func point(_ p: FloorPoint) -> Scan.Point {
            let local = (p-origin)*scale
            return Scan.Point(x: Float(local.x), y: Float(local.y))
        }
        for i in selected.sorted() where suggestions.indices.contains(i) {
            let suggestion = suggestions[i]
            switch suggestion.placement {
            case .opening(let wall, let left, let right):
                let start = fit.corners[wall], end = fit.corners[(wall+1)%fit.corners.count]
                let axis = (end-start)/floorDistance(start,end)
                let a = point(start+axis*left), b = point(start+axis*right)
                let kind: Scan.OpeningType = suggestion.kind == .door ? .door : .window
                result.openings.append(Scan.Opening(a: a,b: b,type: kind,confidence: .low))
            case .furniture(let footprint):
                guard let type = Scan.FixtureType(rawValue: suggestion.kind.rawValue) else { continue }
                let center = point(footprint.center)
                let x = Float(footprint.axis.x), z = Float(footprint.axis.y)
                let transform: ScanTransform = (SIMD4(x,0,z,0), SIMD4(0,1,0,0), SIMD4(-z,0,x,0),
                                                SIMD4(center.x,0,center.y,1))
                let size = SIMD3(Float(footprint.width*scale),Float(footprint.maxHeight*scale),Float(footprint.depth*scale))
                result.objects.append(Scan.Fixture(transform,size: size,type: type,confidence: .low))
            }
        }
        return result
    }
}
