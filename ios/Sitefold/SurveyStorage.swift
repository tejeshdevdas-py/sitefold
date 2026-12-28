#if os(iOS)
import SwiftUI

struct SurveyStorage: View {
    @Binding var selection: String?
    @Environment(\.dismiss) private var dismiss
    @State private var saved = [SurveyDetail]()
    @State private var loading: UUID?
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
                                if loading == detail.id {
                                    ProgressView("Opening preview")
                                } else {
                                    Button("Fit to this project") { loading = detail.id }
                                        .frame(minHeight: 44)
                                }
                            }.font(.subheadline)
                            Spacer()
                            Button(role: .destructive) { pending = detail } label: {
                                Label("Delete model", systemImage: "trash").labelStyle(.iconOnly)
                            }
                        }
                        .buttonStyle(.borderless)
                        .disabled(loading != nil)
                    }
                } footer: {
                    Text("Fit a saved model to the current floors without rebuilding it from photos. Match the model number to the one in Photogrammetry. Export a full-size copy before deleting. Backups keep only the preview.")
                }
            }
            .navigationTitle("Detailed models")
            .toolbar { Button(loading == nil ? "Done" : "Cancel") { loading = nil; dismiss() } }
            .task { saved = SurveyArchive.saved() }
            .task(id: loading) {
                guard let id = loading else { return }
                do {
                    let payload = try await SurveyArchive.loadPreview(id)
                    guard !Task.isCancelled, loading == id else { return }
                    selection = payload
                    dismiss()
                } catch {
                    guard !Task.isCancelled, loading == id else { return }
                    loading = nil
                    self.error = error.localizedDescription
                }
            }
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
            .alert("Detailed model unavailable", isPresented: Binding(get: { error != nil },
                set: { if !$0 { error = nil } })) { Button("OK") {} } message: { Text(error ?? "") }
        }
    }
}
#endif
