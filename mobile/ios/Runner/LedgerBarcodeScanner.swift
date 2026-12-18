import Flutter
import Foundation
import ImageIO
import Vision

enum LedgerBarcodeError: LocalizedError {
  case invalidArguments
  case imageTooLarge
  case invalidImage
  case decodeFailed(String)

  var code: String {
    switch self {
    case .invalidArguments: return "INVALID_ARGUMENTS"
    case .imageTooLarge: return "IMAGE_TOO_LARGE"
    case .invalidImage: return "INVALID_IMAGE"
    case .decodeFailed: return "DECODE_FAILED"
    }
  }

  var errorDescription: String? {
    switch self {
    case .invalidArguments: return "缺少图片参数"
    case .imageTooLarge: return "图片不能超过 4 MiB"
    case .invalidImage: return "无法解析图片数据"
    case .decodeFailed(let message): return message
    }
  }
}

@objc final class LedgerBarcodeScanner: NSObject, FlutterPlugin {
  private static let maxImageBytes = 4 * 1024 * 1024
  private static let workerQueue = DispatchQueue(
    label: "com.skyapp.personalLedger.barcode",
    qos: .userInitiated
  )
  private static let retailSymbologies: Set<VNBarcodeSymbology> = {
    var set: Set<VNBarcodeSymbology> = [
      .ean13,
      .ean8,
      .upce,
      .code128,
      .code39,
      .code39Checksum,
      .code39FullASCII,
      .code39FullASCIIChecksum,
      .code93,
      .code93i,
      .itf14,
      .i2of5,
      .i2of5Checksum,
    ]
    if #available(iOS 15.0, *) {
      set.insert(.codabar)
    }
    return set
  }()

  static func register(with registrar: FlutterPluginRegistrar) {
    install(registrar: registrar)
  }

  static func install(registrar: FlutterPluginRegistrar?) {
    guard let registrar else { return }
    let channel = FlutterMethodChannel(
      name: "personal_ledger/barcode",
      binaryMessenger: registrar.messenger()
    )
    let instance = LedgerBarcodeScanner()
    registrar.addMethodCallDelegate(instance, channel: channel)
  }

  func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard call.method == "decodeBarcode" else {
      result(FlutterMethodNotImplemented)
      return
    }
    let args = call.arguments as? [String: Any]
    let typedData = args?["bytes"] as? FlutterStandardTypedData
    guard let data = typedData?.data ?? (args?["bytes"] as? Data) else {
      let err = LedgerBarcodeError.invalidArguments
      result(FlutterError(code: err.code, message: err.errorDescription, details: nil))
      return
    }
    Self.workerQueue.async {
      do {
        let code = try Self.decodeBarcode(from: data)
        DispatchQueue.main.async {
          result(code)
        }
      } catch let err as LedgerBarcodeError {
        DispatchQueue.main.async {
          result(FlutterError(code: err.code, message: err.errorDescription, details: nil))
        }
      } catch {
        DispatchQueue.main.async {
          result(
            FlutterError(
              code: "DECODE_FAILED",
              message: error.localizedDescription,
              details: nil
            )
          )
        }
      }
    }
  }

  static func normalizePayload(_ raw: String?) -> String? {
    guard let raw else { return nil }
    let cleaned = raw.replacingOccurrences(
      of: #"[\r\n\t]"#,
      with: "",
      options: .regularExpression
    ).trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleaned.isEmpty, cleaned.count <= 64 else { return nil }
    return cleaned
  }

  static func decodeBarcode(from imageData: Data) throws -> String? {
    guard !imageData.isEmpty else {
      throw LedgerBarcodeError.invalidArguments
    }
    guard imageData.count <= maxImageBytes else {
      throw LedgerBarcodeError.imageTooLarge
    }
    guard
      let source = CGImageSourceCreateWithData(imageData as CFData, nil),
      let cgImage = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else {
      throw LedgerBarcodeError.invalidImage
    }

    let request = VNDetectBarcodesRequest()
    let orientation = cgImageOrientation(from: source)
    let handler = VNImageRequestHandler(
      cgImage: cgImage,
      orientation: orientation,
      options: [:]
    )
    do {
      try handler.perform([request])
    } catch {
      throw LedgerBarcodeError.decodeFailed(error.localizedDescription)
    }

    let observations = request.results ?? []
    for observation in observations where retailSymbologies.contains(observation.symbology) {
      if let payload = normalizePayload(observation.payloadStringValue) {
        return payload
      }
    }
    for observation in observations {
      if let payload = normalizePayload(observation.payloadStringValue) {
        return payload
      }
    }
    return nil
  }

  private static func cgImageOrientation(from source: CGImageSource) -> CGImagePropertyOrientation {
    guard
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let rawOrientation = properties[kCGImagePropertyOrientation] as? UInt32,
      let orientation = CGImagePropertyOrientation(rawValue: rawOrientation)
    else {
      return .up
    }
    return orientation
  }
}
