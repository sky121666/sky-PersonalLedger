import AppIntents
import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    let registry = engineBridge.pluginRegistry
    GeneratedPluginRegistrant.register(with: registry)
    LedgerDeviceProtection.install(registrar: registry.registrar(forPlugin: "LedgerDeviceProtection"))
    LedgerBarcodeScanner.install(registrar: registry.registrar(forPlugin: "LedgerBarcodeScanner"))
    if let registrar = registry.registrar(forPlugin: "LedgerShortcuts") {
      LedgerShortcutBridge.shared.install(on: registrar.messenger())
    }
  }

  override func application(
    _ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    if LedgerShortcutBridge.shared.handleURL(url) { return true }
    return super.application(app, open: url, options: options)
  }
}

@MainActor
final class LedgerShortcutBridge {
  static let shared = LedgerShortcutBridge()

  func handleURL(_ url: URL) -> Bool {
    switch url.absoluteString {
    case "sky-personal-ledger://widget/transaction":
      open(.transaction)
    case "sky-personal-ledger://widget/smart":
      open(.smart)
    default:
      return false
    }
    return true
  }

  enum Destination: String {
    case transaction, smart
  }

  private var channel: FlutterMethodChannel?
  private let inbox = DispatchQueue(label: "personal_ledger.shared_receipt")
  private var receipt: SharedReceipt.Ticket?
  private var revision = 0
  private var ready = false
  private var sequence = 0
  private var pending: (destination: Destination, expires: Date)?

  func install(on messenger: FlutterBinaryMessenger) {
    let channel = FlutterMethodChannel(name: "personal_ledger/shortcuts", binaryMessenger: messenger)
    self.channel = channel
    let images = FlutterMethodChannel(name: "personal_ledger/shared_receipt", binaryMessenger: messenger)
    images.setMethodCallHandler { [weak self] call, result in
      guard let self else { result(nil); return }
      switch call.method {
      case "takeImage":
        let ticket = self.receipt
        let expected = self.revision
        self.receipt = nil
        self.inbox.async {
          do {
            let data = try ticket.flatMap { try SharedReceipt.take($0) }
            DispatchQueue.main.async {
              guard expected == self.revision else { result(nil); return }
              result(data.map { FlutterStandardTypedData(bytes: $0) })
            }
          } catch {
            DispatchQueue.main.async {
              result(FlutterError(code: "read_failed", message: "读取图片失败", details: nil))
            }
          }
        }
      case "clear":
        self.revision += 1
        if self.receipt != nil && self.pending?.destination == .smart {
          self.pending = nil
        }
        self.receipt = nil
        self.inbox.async {
          do {
            try SharedReceipt.clear()
            DispatchQueue.main.async { result(nil) }
          } catch {
            DispatchQueue.main.async {
              result(FlutterError(code: "clear_failed", message: "清理图片失败", details: nil))
            }
          }
        }
      default:
        result(FlutterMethodNotImplemented)
      }
    }
    channel.setMethodCallHandler { [weak self] call, result in
      guard call.method == "ready" else {
        result(FlutterMethodNotImplemented)
        return
      }
      self?.ready = true
      self?.deliver()
      result(nil)
    }
  }

  // Share extensions cannot launch their containing app. Check on the next
  // activation, including a cold launch, before notifying Dart.
  @objc func checkInbox() {
    let expected = revision
    inbox.async {
      let ticket = try? SharedReceipt.pending()
      DispatchQueue.main.async {
        guard expected == self.revision, self.receipt != ticket else { return }
        self.receipt = ticket
        guard let ticket else { return }
        self.open(.smart)
        let remaining = SharedReceipt.lifetime + ticket.date.timeIntervalSinceNow
        self.inbox.asyncAfter(deadline: .now() + max(0, remaining)) {
          _ = try? SharedReceipt.pending()
        }
      }
    }
  }

  func open(_ destination: Destination) {
    sequence += 1
    pending = (destination, Date().addingTimeInterval(15))
    deliver()
  }

  // perform() may run before Flutter installs its handler on a cold launch.
  private func deliver() {
    guard ready, let channel, let pending else { return }
    self.pending = nil
    guard pending.expires > Date() else { return }
    channel.invokeMethod("open", arguments: [
      "id": sequence,
      "destination": pending.destination.rawValue,
      "expires": Int64(pending.expires.timeIntervalSince1970 * 1000),
    ])
  }
}

@available(iOS 16.0, *)
struct OpenLedgerTransaction: AppIntent {
  static var title: LocalizedStringResource = "记一笔"
  static var openAppWhenRun: Bool { true }
  static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }

  @MainActor
  func perform() async throws -> some IntentResult {
    LedgerShortcutBridge.shared.open(.transaction)
    return .result()
  }
}

@available(iOS 16.0, *)
struct OpenSmartLedger: AppIntent {
  static var title: LocalizedStringResource = "智能快记"
  static var openAppWhenRun: Bool { true }
  static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }

  @MainActor
  func perform() async throws -> some IntentResult {
    LedgerShortcutBridge.shared.open(.smart)
    return .result()
  }
}

@available(iOS 16.0, *)
struct LedgerAppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: OpenLedgerTransaction(),
      phrases: ["Record a transaction in \(.applicationName)"],
      shortTitle: "记一笔",
      systemImageName: "plus.circle"
    )
    AppShortcut(
      intent: OpenSmartLedger(),
      phrases: ["Open smart entry in \(.applicationName)"],
      shortTitle: "智能快记",
      systemImageName: "sparkles"
    )
  }
}
