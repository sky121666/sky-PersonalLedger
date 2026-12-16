part of 'transaction_draft_store.dart';

/// Local append-only capability. Never activates an API session or exposes
/// existing drafts, attachments or transaction details.
class OfflineCapture {
  OfflineCapture._(
    this._client,
    this._raw,
    this._owner,
    this.accounts,
    this.categories,
  ) : _generation = _client.session.generation,
      _revision = _revocation;

  static const _key = 'ledger.offline.capture.v1';
  static const _disk = FlutterSecureStorage();
  static int _revocation = 0;
  static final _revoked = StreamController<void>.broadcast();
  static Stream<void> get revoked => _revoked.stream;
  final ApiClient _client;
  final int _generation;
  final int _revision;
  final String _raw;
  final String _owner;
  final List<LedgerAccount> accounts;
  final List<LedgerCategory> categories;

  static Future<String?> _binding(String base, int user) async {
    final secure = SecureStorageService(storage: _disk);
    if ((await ServerConfigService(secure).readConfig())?.apiBaseUrl != base) {
      return null;
    }
    final access = await secure.readAccessToken();
    final refresh = await secure.readRefreshToken();
    if (access == null ||
        access.isEmpty ||
        refresh == null ||
        refresh.isEmpty) {
      return null;
    }
    return sha256
        .convert(utf8.encode(jsonEncode([base, user, access, refresh])))
        .toString();
  }

  static Future<void> clear() {
    _revocation++;
    _revoked.add(null);
    return TransactionDraftStore._locked(() async {
      await _disk.delete(key: _key);
      if (await _disk.read(key: _key) != null) throw StateError('离线入口未清除');
    });
  }

  static Future<void> prepare(
    OfflineIdentity identity,
    List<LedgerAccount> accounts,
    List<LedgerCategory> categories,
  ) async {
    final revision = identity._captureRevision;
    final id = await identity.verify();
    final base = identity._base;
    await TransactionDraftStore._locked(() async {
      identity.check(identity.client);
      final binding = await _binding(base, id);
      if (binding == null || revision != _revocation) return;
      final raw = jsonEncode({
        'base': base,
        'user': id,
        'binding': binding,
        'accounts': [
          for (final a in accounts)
            if (!a.isArchived) {'id': a.id, 'name': a.name},
        ],
        'categories': [
          for (final c in categories)
            if (['income', 'expense'].contains(c.type))
              {'id': c.id, 'name': c.name, 'type': c.type},
        ],
      });
      identity.check(identity.client);
      await _disk.write(key: _key, value: raw);
      if (await _disk.read(key: _key) != raw) throw StateError('离线选项未写入');
      identity.check(identity.client);
    });
  }

  static Future<OfflineCapture?> open(ApiClient client) =>
      TransactionDraftStore._locked(() async {
        final generation = client.session.generation;
        final revision = _revocation;
        final base = TransactionDraftStore._base(client);
        final raw = await _disk.read(key: _key);
        if (raw == null) return null;
        final data = jsonDecode(raw) as DraftFields;
        final user = data['user'] as int;
        if (user <= 0 ||
            data['base'] != base ||
            data['binding'] is! String ||
            await _binding(base, user) != data['binding']) {
          return null;
        }
        final accounts = (data['accounts'] as List)
            .cast<DraftFields>()
            .map(LedgerAccount.fromJson)
            .toList();
        final categories = (data['categories'] as List)
            .cast<DraftFields>()
            .map(LedgerCategory.fromJson)
            .toList();
        if (accounts.isEmpty ||
            accounts.any((a) => a.id.trim().isEmpty || a.name.trim().isEmpty) ||
            categories.any(
              (c) =>
                  c.id.trim().isEmpty ||
                  c.name.trim().isEmpty ||
                  !['expense', 'income'].contains(c.type),
            ) ||
            accounts.map((a) => a.id).toSet().length != accounts.length ||
            categories.map((c) => c.id).toSet().length != categories.length ||
            (accounts.length < 2 && categories.isEmpty) ||
            revision != _revocation ||
            base != TransactionDraftStore._base(client)) {
          return null;
        }
        client.session.check(generation);
        return OfflineCapture._(
          client,
          raw,
          jsonEncode([base, user, null]),
          List.unmodifiable(accounts),
          List.unmodifiable(categories),
        );
      });

  Future<void> _check() async {
    final data = jsonDecode(_raw) as DraftFields;
    final base = data['base'] as String;
    if (await _disk.read(key: _key) != _raw ||
        await _binding(base, data['user'] as int) != data['binding'] ||
        _revision != _revocation ||
        TransactionDraftStore._base(_client) != base) {
      throw const SessionChangedException();
    }
    _client.session.check(_generation);
  }

  Future<int> count() => _update(null);

  Future<int> append({
    required TransactionType type,
    required String amount,
    required String account,
    required String destination,
    required String remark,
    required DateTime date,
    required String key,
  }) {
    if (!validLedgerAmount(amount) ||
        !accounts.any((a) => a.id == account) ||
        !(type == TransactionType.transfer
            ? accounts.any((a) => a.id == destination && destination != account)
            : categories.any(
                (c) => c.id == destination && c.type == type.value,
              ))) {
      throw const FormatException();
    }
    final form = TransactionFormData(
      type: type,
      amount: double.parse(amount),
      accountId: account,
      categoryId: destination,
      toAccountId: destination,
      transactionDate: date,
      remark: remark,
      images: '[]',
    );
    return _update(
      OfflinePending({...form.toJson(), 'idempotency_key': key}, 'cold', true),
    );
  }

  Future<int> _update(OfflinePending? entry) =>
      TransactionDraftStore._locked(() async {
        await _check();
        final key = TransactionDraftStore._keyFor(_owner);
        final record = TransactionDraftStore._decode(
          await _disk.read(key: key),
          _owner,
        );
        final entries = _entries(record);
        await _check();
        if (entry == null) return entries.length;
        for (final old in entries) {
          if (old.key != entry.key) continue;
          if (jsonEncode(old.toJson()) != jsonEncode(entry.toJson())) {
            throw StateError('待同步记录已变化');
          }
          return entries.length;
        }
        final raw = jsonEncode({
          'version': 1,
          'owner': _owner,
          'revision': newDraftId(),
          'cleared': true,
          'files': [],
          'garbage': [],
          ...?record,
          'pending': [...entries, entry].map((e) => e.toJson()).toList(),
        });
        await _disk.write(key: key, value: raw);
        if (await _disk.read(key: key) != raw) throw StateError('本机记录未写入');
        await _check();
        return entries.length + 1;
      });
}
