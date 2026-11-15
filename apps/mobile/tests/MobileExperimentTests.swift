import XCTest

final class MobileExperimentTests: XCTestCase {
    func testBundledCanvasTouchAndRelaunch() throws {
        let app = XCUIApplication(bundleIdentifier: "com.workanything.mobile.experiment")
        app.launch()
        let note = app.buttons["note 이동"]
        XCTAssertTrue(note.waitForExistence(timeout: 30), app.debugDescription)
        let editor = app.webViews.textViews.matching(identifier: "note 본문").firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 10), app.debugDescription)
        editor.tap()
        // XCTest insertion is not a Korean system IME composition test.
        editor.typeText(" simulator-input")
        let text = NSPredicate(format: "value CONTAINS %@", "simulator-input")
        expectation(for: text, evaluatedWith: editor)
        waitForExpectations(timeout: 10)
        let start = note.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5))
        start.press(forDuration: 0.1, thenDragTo: start.withOffset(CGVector(dx: 60, dy: 60)))
        XCUIDevice.shared.orientation = .landscapeLeft
        let landscape = XCTAttachment(screenshot: app.screenshot())
        landscape.name = "iPad-landscape"
        landscape.lifetime = .keepAlways
        add(landscape)
        XCUIDevice.shared.orientation = .portrait
        let portrait = XCTAttachment(screenshot: app.screenshot())
        portrait.name = "iPad-portrait"
        portrait.lifetime = .keepAlways
        add(portrait)
        // Wait only for the UI/native commit debounce; disk receipt is inspected separately.
        sleep(2)
        app.terminate()
        app.launch()
        XCTAssertTrue(editor.waitForExistence(timeout: 30))
        XCTAssertTrue((editor.value as? String ?? "").contains("simulator-input"))
    }
}
