import CoreImage
import UIKit
import XCTest
@testable import Runner

class RunnerTests: XCTestCase {
  func testBarcodeScannerDecodesCode128Image() throws {
    let filter = CIFilter(name: "CICode128BarcodeGenerator")
    XCTAssertNotNil(filter)
    filter?.setValue(Data("6901234567892".utf8), forKey: "inputMessage")
    filter?.setValue(7.0, forKey: "inputQuietSpace")
    guard let output = filter?.outputImage else {
      XCTFail("Missing barcode output image")
      return
    }
    let scaled = output.transformed(by: CGAffineTransform(scaleX: 4, y: 4))
    let padded = scaled.composited(
      over: CIImage(color: .white).cropped(to: scaled.extent.insetBy(dx: -24, dy: -24))
    )
    let context = CIContext()
    guard let cgImage = context.createCGImage(padded, from: padded.extent) else {
      XCTFail("Failed to render CGImage")
      return
    }
    let pngData = try XCTUnwrap(UIImage(cgImage: cgImage).pngData())
    let decoded = try LedgerBarcodeScanner.decodeBarcode(from: pngData)
    XCTAssertEqual(decoded, "6901234567892")
  }

  func testBarcodeScannerRejectsCorruptImageData() {
    XCTAssertThrowsError(try LedgerBarcodeScanner.decodeBarcode(from: Data([1, 2, 3, 4])))
  }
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
