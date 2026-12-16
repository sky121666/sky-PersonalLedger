import ImageIO
import UIKit

final class ShareViewController: UIViewController {
  private let message = UILabel()
  private let confirm = UIButton(type: .system)
  private let cancel = UIButton(type: .system)
  private var provider: NSItemProvider?
  private var progress: Progress?
  private var finished = false

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    message.font = .preferredFont(forTextStyle: .body)
    message.adjustsFontForContentSizeCategory = true
    message.numberOfLines = 0
    message.textAlignment = .center
    message.text = "仅在本机保留最新一张图片。请在 5 分钟内打开记账应用核对，图片不会自动上传。"
    confirm.setTitle("存入待核对", for: .normal)
    confirm.addTarget(self, action: #selector(save), for: .touchUpInside)
    cancel.setTitle("取消", for: .normal)
    cancel.addTarget(self, action: #selector(dismissShare), for: .touchUpInside)
    for button in [confirm, cancel] {
      button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
      button.titleLabel?.adjustsFontForContentSizeCategory = true
      button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
    }
    let stack = UIStackView(arrangedSubviews: [message, confirm, cancel])
    stack.axis = .vertical
    stack.spacing = 12
    let scroll = UIScrollView()
    view.addSubview(scroll)
    scroll.addSubview(stack)
    scroll.translatesAutoresizingMaskIntoConstraints = false
    stack.translatesAutoresizingMaskIntoConstraints = false
    let safe = view.safeAreaLayoutGuide
    let content = scroll.contentLayoutGuide
    NSLayoutConstraint.activate([
      scroll.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
      scroll.topAnchor.constraint(equalTo: safe.topAnchor),
      scroll.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
      stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 24),
      stack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -24),
      stack.topAnchor.constraint(equalTo: content.topAnchor, constant: 32),
      stack.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -24),
      stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -48),
    ])
    guard let items = extensionContext?.inputItems as? [NSExtensionItem], items.count == 1,
          let attachments = items.first?.attachments, attachments.count == 1,
          let item = attachments.first, item.hasItemConformingToTypeIdentifier("public.image")
    else {
      fail("请只分享一张图片。")
      return
    }
    provider = item
  }

  @objc private func save() {
    guard let provider, !finished else { return }
    self.provider = nil
    isModalInPresentation = true
    confirm.isEnabled = false
    message.text = "正在读取图片…"
    progress = provider.loadFileRepresentation(forTypeIdentifier: "public.image") { [weak self] url, _ in
      // The provider's temporary URL is valid only within this callback.
      guard let url, let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
            (1...SharedReceipt.byteLimit).contains(size),
            let data = try? Data(contentsOf: url),
            let source = CGImageSourceCreateWithData(data as CFData, nil),
            CGImageSourceGetCount(source) == 1,
            CGImageSourceGetStatus(source) == .statusComplete,
            CGImageSourceCopyPropertiesAtIndex(source, 0, nil) != nil else {
        DispatchQueue.main.async { self?.fail("请选择一张 12 MB 以内的有效静态图片。") }
        return
      }
      DispatchQueue.main.async { self?.store(data) }
    }
  }

  private func store(_ data: Data) {
    guard !finished else { return }
    cancel.isEnabled = false
    DispatchQueue.global(qos: .userInitiated).async {
      do {
        try SharedReceipt.save(data)
        DispatchQueue.main.async {
          self.finished = true
          self.extensionContext?.completeRequest(returningItems: nil)
        }
      } catch {
        DispatchQueue.main.async {
          self.fail("无法写入本机共享空间，请检查应用组权限。")
        }
      }
    }
  }

  private func fail(_ text: String) {
    guard !finished else { return }
    message.text = text
    confirm.isHidden = true
    cancel.isEnabled = true
    cancel.setTitle("关闭", for: .normal)
    UIAccessibility.post(notification: .announcement, argument: text)
  }

  @objc private func dismissShare() {
    finished = true
    progress?.cancel()
    extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
  }
}
