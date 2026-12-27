import Foundation

/// One bounded, forward-only transfer to the bundled editor. No file paths
/// or user-controlled ranges ever pass through the WebKit bridge.
struct PhotoTransfer {
    let token = UUID().uuidString
    let bytes: Data
    private(set) var offset = 0
    static let chunkSize = 384 * 1024
    static let limit = 30 * 1024 * 1024

    init?(_ json: String) {
        guard !json.isEmpty, json.utf8.count <= Self.limit else { return nil }
        bytes = Data(json.utf8)
    }

    var descriptor: [String: Any] {
        ["token": token, "length": bytes.count]
    }

    mutating func next(token: String, offset: Int) -> String? {
        guard token == self.token, offset == self.offset, offset < bytes.count else { return nil }
        let end = min(offset + Self.chunkSize, bytes.count)
        self.offset = end
        return bytes[offset..<end].base64EncodedString()
    }
}
