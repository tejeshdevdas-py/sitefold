import Foundation

@main
struct PhotoTransferCheck {
    static func main() throws {
        let json = String(repeating: "x", count: PhotoTransfer.chunkSize - 1) + "四面🏠"
        var transfer = PhotoTransfer(json)!
        precondition(PhotoTransfer("") == nil)
        precondition(transfer.next(token: "other", offset: 0) == nil)
        let token = transfer.token
        precondition(transfer.next(token: token, offset: 5) == nil)
        var data = Data()
        while let chunk = transfer.next(token: token, offset: data.count) {
            data.append(Data(base64Encoded: chunk)!)
            precondition(transfer.next(token: token, offset: 0) == nil)
        }
        precondition(data == Data(json.utf8))
        print("Verified bounded mesh handoff, split UTF-8, token isolation and replay rejection.")
    }
}
