import SwiftUI
import WidgetKit

private struct Entry: TimelineEntry {
  let date = Date()
}

private struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> Entry { Entry() }
  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
    completion(Entry())
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    completion(Timeline(entries: [Entry()], policy: .never))
  }
}

private enum Action: String {
  case transaction, smart
  var title: String { self == .transaction ? "记一笔" : "智能快记" }
  var icon: String { self == .transaction ? "plus.circle.fill" : "sparkles" }
  var url: URL { URL(string: "sky-personal-ledger://widget/" + rawValue)! }
}

private struct ShortcutView: View {
  @Environment(\.widgetFamily) private var family
  let action: Action

  @ViewBuilder private var content: some View {
    switch family {
    case .accessoryCircular:
      Image(systemName: action.icon).font(.title2)
        .accessibilityLabel(action.title)
    case .accessoryInline:
      Label(action.title, systemImage: action.icon)
    case .accessoryRectangular:
      Label(action.title, systemImage: action.icon).font(.headline)
    case .systemMedium:
      HStack {
        Link(destination: Action.transaction.url) { tile(.transaction) }
        Divider().padding(.vertical)
        Link(destination: Action.smart.url) { tile(.smart) }
      }
    default:
      tile(action)
    }
  }

  private func tile(_ action: Action) -> some View {
    VStack(spacing: 8) {
      Image(systemName: action.icon).font(.largeTitle).widgetAccentable()
      Text(action.title).font(.headline).minimumScaleFactor(0.75)
    }
    .foregroundStyle(.primary)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .accessibilityElement(children: .combine)
  }

  var body: some View {
    Group {
      if #available(iOSApplicationExtension 17, *) {
        content.containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
      } else {
        content
      }
    }
    .widgetURL(action.url)
  }
}

private struct TransactionWidget: Widget {
  private let action = Action.transaction
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "Ledger." + action.rawValue, provider: Provider()) { _ in
      ShortcutView(action: action)
    }
    .configurationDisplayName(Text(action.title))
    .description("打开记账页面")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
  }
}

private struct SmartWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "Ledger.smart", provider: Provider()) { _ in
      ShortcutView(action: .smart)
    }
    .configurationDisplayName("智能快记")
    .description("打开智能快记")
    .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryRectangular, .accessoryInline])
  }
}

@main
struct LedgerWidgets: WidgetBundle {
  var body: some Widget {
    TransactionWidget()
    SmartWidget()
  }
}
