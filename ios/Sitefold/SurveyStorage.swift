#if os(iOS)
import SwiftUI

struct SurveyStorage: View {
    @Environment(\.dismiss) private var dismiss
    @State private var saved = [SurveyDetail]()
    @State private var pending: SurveyDetail?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if saved.isEmpty {
                        Text("No detailed models on this device.").foregroundStyle(.secondary)
                    }
                    ForEach(saved, id: \.id) { detail in
                        HStack {
                            VStack(alignment: .leading, spacing: 5) {
                                Text("Model \(detail.id.uuidString.prefix(8))").font(.headline)
                                Text(detail.created.formatted(date: .abbreviated, time: .shortened))
                                Text("\(detail.views) photos · \(detail.triangles.formatted()) triangles")
                                Text(ByteCountFormatter.string(fromByteCount: Int64(detail.bytes), countStyle: .file))
                            }.font(.subheadline)
                            Spacer()
                            Button(role: .destructive) { pending = detail } label: {
                                Label("Delete model", systemImage: "trash").labelStyle(.iconOnly)
                            }
                        }
                    }
                } footer: {
                    Text("Match the model number to the one in Photogrammetry. Export a full-size copy before deleting. Backups keep only the preview.")
                }
            }
            .navigationTitle("Detailed models")
            .toolbar { Button("Done") { dismiss() } }
            .task { saved = SurveyArchive.saved() }
            .alert("Delete detailed model?", isPresented: Binding(get: { pending != nil },
                set: { if !$0 { pending = nil } }), presenting: pending) { model in
                Button("Delete", role: .destructive) {
                    do {
                        try FileManager.default.removeItem(at: SurveyArchive.directory(for: model.id))
                        saved.removeAll { $0.id == model.id }
                    } catch { self.error = error.localizedDescription }
                }
                Button("Cancel", role: .cancel) {}
            } message: { model in
                Text("This removes \(model.id.uuidString.prefix(8)) and its detailed textures from this device. The preview stays in your project.")
            }
            .alert("Could not delete", isPresented: Binding(get: { error != nil },
                set: { if !$0 { error = nil } })) { Button("OK") {} } message: { Text(error ?? "") }
        }
    }
}
#endif
