import Foundation

// Only Runner and the share extension have access. Coordinate replacement and
// consumption across processes so an earlier read cannot delete a newer share.
enum SharedReceipt {
  static let byteLimit = 12 * 1024 * 1024
  static let lifetime: TimeInterval = 300
  enum Failure: Error { case unavailable, invalid }

  private static func access<T>(_ body: (URL) throws -> T) throws -> T {
    let files = FileManager.default
    guard let group = files.containerURL(
      forSecurityApplicationGroupIdentifier: "group.com.skyapp.personalLedger"
    ) else { throw Failure.unavailable }
    var folder = group.appendingPathComponent("Library/Caches/LedgerInbox", isDirectory: true)
    try files.createDirectory(at: folder, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try folder.setResourceValues(values)
    var error: NSError?
    var result: Result<T, Error>?
    NSFileCoordinator().coordinate(
      writingItemAt: folder.appendingPathComponent("receipt"), options: [], error: &error
    ) { url in
      result = Result { try body(url) }
    }
    if let error { throw error }
    guard let result else { throw Failure.unavailable }
    return try result.get()
  }

  static func save(_ data: Data) throws {
    guard (1...byteLimit).contains(data.count) else { throw Failure.invalid }
    try access { try data.write(to: $0, options: [.atomic, .completeFileProtection]) }
  }

  struct Ticket: Equatable {
    let number: UInt64
    let date: Date
  }

  private static func current(_ url: URL) throws -> Ticket? {
    let files = FileManager.default
    guard files.fileExists(atPath: url.path) else { return nil }
    let attributes = try files.attributesOfItem(atPath: url.path)
    guard let date = attributes[.modificationDate] as? Date,
          (0..<lifetime).contains(-date.timeIntervalSinceNow),
          let size = attributes[.size] as? NSNumber, (1...byteLimit).contains(size.intValue),
          let number = attributes[.systemFileNumber] as? NSNumber else {
      try files.removeItem(at: url)
      return nil
    }
    return Ticket(number: number.uint64Value, date: date)
  }

  static func pending() throws -> Ticket? { try access(current) }

  static func take(_ ticket: Ticket) throws -> Data? {
    try access { url in
      guard try current(url) == ticket else { return nil }
      let data = try Data(contentsOf: url)
      try FileManager.default.removeItem(at: url)
      return data
    }
  }

  static func clear() throws {
    try access { url in
      if FileManager.default.fileExists(atPath: url.path) {
        try FileManager.default.removeItem(at: url)
      }
    }
  }
}
