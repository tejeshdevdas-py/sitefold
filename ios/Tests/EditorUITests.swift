import XCTest

final class EditorUITests: XCTestCase {
    // Exercise the real WebKit bridge on an empty simulator, without a camera.
    @MainActor
    func testScanReview() throws {
        #if targetEnvironment(simulator)
        continueAfterFailure = false
        let app = XCUIApplication()
        let url = try XCTUnwrap(Bundle(for: EditorUITests.self).url(forResource: "Rooms", withExtension: "usdz"))
        app.launchEnvironment["SITEFOLD_TEST_USDZ"] = try Data(contentsOf: url).base64EncodedString()
        app.launchEnvironment["SITEFOLD_TEST_CAMERA_ROOM"] = "[0.3,0,4.7,0,0.1,2.7,1,5,0.2,5,3.8,0.1,2.7,1,4.7,4,0.3,4,0.1,2.7,1,0,3.8,0,0.2,0.1,2.7,1]"
        app.launch()
        let editor = app.webViews.firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 25))

        let entry = editor.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Room capture"))
        // A newly booted simulator can spend several seconds starting its WebKit process.
        XCTAssertTrue(entry.firstMatch.waitForExistence(timeout: 60))
        let visible = entry.allElementsBoundByIndex
        try XCTUnwrap(visible.first { $0.isHittable }).tap()
        let camera = editor.buttons["Scan with camera"].firstMatch
        XCTAssertTrue(camera.waitForExistence(timeout: 20))
        camera.tap()
        let fixtureWalls = app.buttons["testRoomWalls"].firstMatch
        XCTAssertTrue(app.navigationBars["Camera room"].firstMatch.waitForExistence(timeout: 25))
        for _ in 0..<4 {
            if fixtureWalls.exists && fixtureWalls.isHittable { break }
            app.swipeUp()
        }
        XCTAssertTrue(fixtureWalls.waitForExistence(timeout: 10))
        fixtureWalls.tap()
        let checked = app.switches["roomChecked"].firstMatch
        let review = app.navigationBars["Check measurements"].firstMatch
        XCTAssertTrue(review.waitForExistence(timeout: 20))
        for _ in 0..<4 {
            if checked.exists && checked.isHittable { break }
            app.swipeUp()
        }
        XCTAssertTrue(checked.waitForExistence(timeout: 10))
        checked.coordinate(withNormalizedOffset: CGVector(dx: 0.92,dy: 0.5)).tap()
        let use = app.buttons["Use floor plan"].firstMatch
        XCTAssertTrue(use.waitForExistence(timeout: 10))
        if !use.isHittable { app.swipeUp() }
        use.tap()
        let accept = editor.buttons["Add to floor"].firstMatch
        XCTAssertTrue(accept.waitForExistence(timeout: 25))
        accept.tap()
        XCTAssertTrue(accept.waitForNonExistence(timeout: 15))
        editor.buttons["Undo"].firstMatch.tap()
        XCTAssertTrue(entry.firstMatch.waitForExistence(timeout: 15))
        try XCTUnwrap(entry.allElementsBoundByIndex.first { $0.isHittable }).tap()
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
        // Reconstruction requires rooms. Keep the four measured rooms until
        // the native sheet has returned control to the bundled editor.
        editor.buttons["My project"].firstMatch.tap()
        let photoTool = editor.buttons["Photogrammetry"].firstMatch
        XCTAssertTrue(photoTool.waitForExistence(timeout: 15))
        photoTool.tap()
        let onDevice = editor.buttons["Reconstruct on device"].firstMatch
        XCTAssertTrue(onDevice.waitForExistence(timeout: 25))
        XCTAssertFalse(editor.buttons["Download desktop engine"].firstMatch.exists)
        onDevice.tap()
        let unavailable = app.staticTexts["On-device reconstruction unavailable"].firstMatch
        XCTAssertTrue(unavailable.waitForExistence(timeout: 20))
        try XCTUnwrap(app.buttons.matching(identifier: "Close").allElementsBoundByIndex.first { $0.isHittable }).tap()
        XCTAssertTrue(unavailable.waitForNonExistence(timeout: 15))
        XCTAssertTrue(onDevice.waitForExistence(timeout: 15))
        onDevice.tap()
        let fixture = app.buttons["Use test model"].firstMatch
        XCTAssertTrue(fixture.waitForExistence(timeout: 20))
        fixture.tap()
        let apply = editor.buttons["Merge with interior"].firstMatch
        guard apply.waitForExistence(timeout: 65) else {
            XCTFail("No alignment after USDZ transfer. \(app.debugDescription.suffix(7000))")
            return
        }
        XCTAssertFalse(apply.isEnabled)
        editor.buttons["Close"].firstMatch.tap()
        XCTAssertTrue(apply.waitForNonExistence(timeout: 15))
        editor.buttons["Undo"].firstMatch.tap()
        XCTAssertTrue(entry.firstMatch.waitForExistence(timeout: 10))
        editor.buttons["My project"].firstMatch.tap()
        let stairs = editor.buttons["Align by stairs"].firstMatch
        XCTAssertTrue(stairs.waitForExistence(timeout: 15))
        stairs.tap()
        let demo = editor.buttons["Try three floors"].firstMatch
        XCTAssertTrue(demo.waitForExistence(timeout: 15))
        demo.tap()
        let build = editor.buttons["Align and build"].firstMatch
        XCTAssertTrue(build.waitForExistence(timeout: 15))
        build.tap()
        // WebKit can expose aria-pressed controls as toggles. Query the
        // accessible name, then exercise the export action on the same view.
        let stacked = editor.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", "Stacked")).firstMatch
        let export = editor.buttons["Export GLB"].firstMatch
        guard export.waitForExistence(timeout: 60) else {
            XCTFail("Building did not open. Simulator hierarchy: \(app.debugDescription.prefix(12000))")
            return
        }
        guard stacked.waitForExistence(timeout: 10) else {
            XCTFail("Missing stacked view. Simulator hierarchy: \(app.debugDescription.prefix(12000))")
            return
        }
        print("Stacked view control: \(stacked.debugDescription.prefix(300))")
        export.tap()
        let download = editor.buttons["Download GLB"].firstMatch
        XCTAssertTrue(download.waitForExistence(timeout: 20))
        XCTAssertTrue(download.isEnabled)
        editor.buttons["Cancel"].firstMatch.tap()
        let photos = editor.buttons["Exterior photos"].firstMatch
        XCTAssertTrue(photos.waitForExistence(timeout: 15))
        photos.tap()
        let example = editor.buttons["Try Alder House"].firstMatch
        XCTAssertTrue(example.waitForExistence(timeout: 20))
        example.tap()
        let fit = editor.buttons["Build example"].firstMatch
        XCTAssertTrue(fit.waitForExistence(timeout: 40))
        XCTAssertTrue(fit.isEnabled)
        fit.tap()
        guard fit.waitForNonExistence(timeout: 60), export.waitForExistence(timeout: 45) else {
            XCTFail("Photo reconstruction did not finish. Simulator hierarchy: \(app.debugDescription.prefix(12000))")
            return
        }
        export.tap()
        let texture = editor.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@", "Embed exterior photos")).firstMatch
        XCTAssertTrue(texture.waitForExistence(timeout: 20))
        XCTAssertTrue(download.isEnabled)
        #else
        throw XCTSkip("Use a fresh iPhone simulator. Test physical scans separately.")
        #endif
    }

    @MainActor
    func testLocalTraining() throws {
        #if targetEnvironment(simulator)
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let editor = app.webViews.firstMatch
        let menu = editor.buttons["My project"].firstMatch
        XCTAssertTrue(menu.waitForExistence(timeout: 60))
        menu.tap()
        for name in ["Project studio", "Digital twin", "Train splats", "Start training"] {
            let button = editor.buttons[name].firstMatch
            XCTAssertTrue(button.waitForExistence(timeout: 25), name)
            button.tap()
        }
        let result = editor.buttons["View trained twin"].firstMatch
        guard result.waitForExistence(timeout: 150) else {
            XCTFail("Training stalled. Simulator hierarchy: \(app.debugDescription.prefix(12000))")
            return
        }
        result.tap()
        XCTAssertTrue(editor.buttons[".ply"].firstMatch.waitForExistence(timeout: 25))
        #else
        throw XCTSkip("Use a fresh iPhone simulator. Test physical scans separately.")
        #endif
    }
}
