import XCTest
@testable import Runner

class RunnerTests: XCTestCase {
  @MainActor
  func testWidgetURLs() throws {
    let bridge = LedgerShortcutBridge()
    for path in ["transaction", "smart"] {
      let url = try XCTUnwrap(URL(string: "sky-personal-ledger://widget/\(path)"))
      XCTAssertTrue(bridge.handleURL(url))
    }
  }

  @MainActor
  func testUnmatchedURLsAreForwarded() throws {
    let bridge = LedgerShortcutBridge()
    for value in [
      "https://widget/transaction",
      "sky-personal-ledger://other/smart",
      "sky-personal-ledger://widget/unknown",
      "sky-personal-ledger://widget/smart?extra=1",
    ] {
      let url = try XCTUnwrap(URL(string: value))
      XCTAssertFalse(bridge.handleURL(url))
    }
  }
}
