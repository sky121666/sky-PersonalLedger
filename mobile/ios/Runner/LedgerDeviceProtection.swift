import Flutter
import LocalAuthentication
import UIKit

final class LedgerDeviceProtection: NSObject {
  private var pending: LAContext?
  private var covers: [UIView] = []

  static func install(registrar: FlutterPluginRegistrar?) {
    guard let registrar = registrar else { return }
    let bridge = LedgerDeviceProtection()
    let channel = FlutterMethodChannel(
      name: "personal_ledger/device_protection", binaryMessenger: registrar.messenger())
    channel.setMethodCallHandler { call, result in
      bridge.handle(call, result: result)
    }
    let center = NotificationCenter.default
    center.addObserver(bridge, selector: #selector(cover),
                       name: UIScene.willDeactivateNotification, object: nil)
    center.addObserver(bridge, selector: #selector(cancel),
                       name: UIScene.didEnterBackgroundNotification, object: nil)
    center.addObserver(bridge, selector: #selector(uncover),
                       name: UIScene.didActivateNotification, object: nil)
  }

  // UIKit can snapshot the window before Flutter paints its inactive frame.
  @objc private func cover() {
    guard covers.isEmpty else { return }
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows)
    for window in windows where window.rootViewController is FlutterViewController {
      let shield = UIView(frame: window.bounds)
      shield.backgroundColor = .systemBackground
      shield.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      shield.accessibilityViewIsModal = true
      window.addSubview(shield)
      covers.append(shield)
    }
  }

  @objc private func uncover() {
    covers.forEach { $0.removeFromSuperview() }
    covers.removeAll()
  }

  @objc private func cancel() {
    pending?.invalidate()
  }

  private func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    let context = LAContext()
    let policy = LAPolicy.deviceOwnerAuthentication
    switch call.method {
    case "available":
      result(context.canEvaluatePolicy(policy, error: nil))
    case "authenticate":
      guard pending == nil, UIApplication.shared.applicationState == .active,
            context.canEvaluatePolicy(policy, error: nil) else {
        result(false)
        return
      }
      pending = context
      context.evaluatePolicy(policy, localizedReason: "验证身份以访问或更改本机账本保护") {
        success, _ in
        DispatchQueue.main.async {
          self.pending = nil
          result(success)
        }
      }
    default:
      result(FlutterMethodNotImplemented)
    }
  }
}
