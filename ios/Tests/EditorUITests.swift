import XCTest

final class EditorUITests: XCTestCase {
    // Exercise the real WebKit bridge on an empty simulator, without a camera.
    @MainActor
    func testScanReview() throws {
        #if targetEnvironment(simulator)
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let editor = app.webViews.firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 25))

        let entry = editor.buttons.matching(NSPredicate(format: "label CONTAINS %@", "LiDAR capture"))
        XCTAssertTrue(entry.firstMatch.waitForExistence(timeout: 25))
        let visible = entry.allElementsBoundByIndex
        try XCTUnwrap(visible.first { $0.isHittable }).tap()
        let scan = editor.buttons["Scan with LiDAR"].firstMatch
        XCTAssertTrue(scan.waitForExistence(timeout: 12))
        scan.tap()
        let unsupported = editor.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "cannot scan with RoomPlan")).firstMatch
        XCTAssertTrue(unsupported.waitForExistence(timeout: 10))

        editor.buttons["Try a sample scan"].firstMatch.tap()
        let add = editor.buttons["Add to floor"].firstMatch
        XCTAssertTrue(add.waitForExistence(timeout: 10))
        add.tap()
        XCTAssertTrue(add.waitForNonExistence(timeout: 10))
        editor.buttons["Undo"].firstMatch.tap()
        XCTAssertTrue(entry.firstMatch.waitForExistence(timeout: 10))
        try XCTUnwrap(entry.allElementsBoundByIndex.first { $0.isHittable }).tap()
        let four = editor.buttons["Try four room scans"].firstMatch
        XCTAssertTrue(four.waitForExistence(timeout: 15))
        four.tap()
        let merge = editor.buttons["Merge floor"].firstMatch
        XCTAssertTrue(merge.waitForExistence(timeout: 15))
        merge.tap()
        XCTAssertTrue(merge.waitForNonExistence(timeout: 15))
        editor.buttons["Undo"].firstMatch.tap()
        XCTAssertTrue(entry.firstMatch.waitForExistence(timeout: 10))
        #else
        throw XCTSkip("Use a fresh iPhone simulator. Test physical scans separately.")
        #endif
    }
}
