part of 'transaction_draft_store.dart';

/// A verified principal lives only as long as this bound ledger client.
class OfflineIdentity {
  OfflineIdentity(this.client)
    : _generation = client.session.generation,
      _base = TransactionDraftStore._base(client);

  final ApiClient client;
  final int _generation;
  final _captureRevision = OfflineCapture._revocation;
  final String _base;
  final epoch = newDraftId();
  bool disposed = false;
  int? _id;
  Future<int>? _loading;

  void check(ApiClient bound) {
    if (disposed ||
        !identical(client, bound) ||
        _base != TransactionDraftStore._base(client)) {
      throw const SessionChangedException();
    }
    client.session.check(_generation, requireActive: true);
  }

  Future<int> verify({bool fresh = false}) async {
    check(client);
    final uri = Uri.tryParse(_base);
    if (uri == null ||
        !{'http', 'https'}.contains(uri.scheme) ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment) {
      throw const FormatException();
    }
    if (!fresh && _id != null) return _id!;
    return _loading ??= _fetch().whenComplete(() => _loading = null);
  }

  Future<int> _fetch() async {
    final id = (await ProfileRepository(client).getProfile()).id;
    check(client);
    if (id <= 0 || (_id != null && id != _id)) {
      disposed = true;
      throw const SessionChangedException();
    }
    return _id = id;
  }
}

bool validLedgerAmount(String text) {
  if (!RegExp(r'^\d+(?:\.\d{1,2})?$').hasMatch(text)) return false;
  final parts = text.split('.');
  final cents = int.tryParse(
    parts.first + (parts.length == 1 ? '00' : parts.last.padRight(2, '0')),
  );
  return cents != null &&
      cents > 0 &&
      cents <= 9007199254740991 &&
      (double.parse(text) * 100).round() == cents &&
      double.parse(text).toStringAsFixed(2) ==
          '${cents ~/ 100}.${(cents % 100).toString().padLeft(2, '0')}';
}

class OfflinePending {
  OfflinePending(DraftFields body, this.epoch, this.blocked)
    : body = Map.unmodifiable(body) {
    final transfer = body['type'] == 'transfer';
    bool validId(String name) =>
        body[name] is String && (body[name] as String).trim().isNotEmpty;
    const allowed = {
      'type',
      'amount',
      'account_id',
      'transaction_date',
      'remark',
      'images',
      'tags',
      'member_id',
      'paid_by_member_id',
      'to_account_id',
      'category_id',
      'idempotency_key',
    };
    if (body.keys.any((k) => !allowed.contains(k)) ||
        body.containsKey(transfer ? 'category_id' : 'to_account_id') ||
        !TransactionType.values.any((t) => t.value == body['type']) ||
        !validId('account_id') ||
        !validId(transfer ? 'to_account_id' : 'category_id') ||
        (transfer && body['to_account_id'] == body['account_id']) ||
        body['images'] != '[]' ||
        body.containsKey('expected_revision') ||
        body['amount'] is! num ||
        !validLedgerAmount(body['amount'].toString()) ||
        DateTime.tryParse(body['transaction_date'] as String) == null ||
        !RegExp(r'^[\w-]{32}$').hasMatch(key)) {
      throw const FormatException();
    }
  }
  final DraftFields body;
  final String epoch;
  final bool blocked;
  String get key => body['idempotency_key'] as String;
  DraftFields toJson() => {'body': body, 'epoch': epoch, 'blocked': blocked};
}

// Keep the draft and pending writes in one encrypted manifest. A promotion is
// one replacement, never a copy followed by a potentially failing delete.
// Queue-only mutations preserve the draft revision used by open editors.
List<OfflinePending> _entries(DraftFields? record) {
  final entries = [
    for (final row in (record?['pending'] as List? ?? const []))
      OfflinePending(
        row['body'] as DraftFields,
        row['epoch'] as String,
        row['blocked'] as bool,
      ),
  ];
  if (entries.map((e) => e.key).toSet().length != entries.length) {
    throw const FormatException();
  }
  return entries;
}

extension OfflineManifest on TransactionDraftStore {
  Future<List<OfflinePending>> pending() async {
    if (identity == null || target != null) throw StateError('未验证账本');
    await _bindOnce();
    return _serial(() async => _entries(await _read()));
  }

  Future<void> _bindOnce() async {
    if (!_bound) {
      await (_binding ??= _bind().whenComplete(() => _binding = null));
    }
  }

  Future<void> enqueueConfirmed(DraftFields body) => _serial(() async {
    final record = await _read();
    final fields = record?['fields'] as DraftFields?;
    if (target != null ||
        identity == null ||
        record == null ||
        record['revision'] != _revision ||
        fields == null ||
        fields['id'] != null ||
        fields['saved'] != null ||
        (record['files'] as List).isNotEmpty ||
        (fields['paths'] as List).isNotEmpty ||
        jsonEncode(fields['request']) != jsonEncode(body)) {
      throw StateError('请核对本机草稿');
    }
    final entry = OfflinePending(body, identity!.epoch, false);
    final entries = _entries(record);
    if (entries.any((e) => e.key == entry.key)) throw StateError('重复请求');
    await _put({
      ...record,
      'revision': newDraftId(),
      'fields': null,
      'cleared': true,
      'pending': [...entries, entry].map((e) => e.toJson()).toList(),
    });
  });

  Future<void> settle(OfflinePending entry, {required bool rejected}) =>
      _serial(() async {
        final record = await _read();
        final entries = _entries(record);
        final index = entries.indexWhere(
          (e) => jsonEncode(e.toJson()) == jsonEncode(entry.toJson()),
        );
        if (identity == null || target != null || record == null || index < 0) {
          throw StateError('待同步记录已变化');
        }
        if (rejected) {
          entries[index] = OfflinePending(entry.body, entry.epoch, true);
        } else {
          entries.removeAt(index);
        }
        final next = {
          ...record,
          'pending': entries.map((e) => e.toJson()).toList(),
        };
        await _put(next);
      });
}
