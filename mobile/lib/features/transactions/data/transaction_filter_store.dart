import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import 'transaction_filters.dart';
import 'transaction_models.dart';

final transactionFilterStoreProvider = Provider<TransactionFilterStore>((ref) {
  final store = TransactionFilterStore(ref.watch(ledgerApiClientProvider));
  ref.onDispose(() => store._disposed = true);
  return store;
});

/// A single explicit bookmark. Only the encrypted value contains its owner.
class TransactionFilterStore {
  TransactionFilterStore(this._client)
    : _generation = _client.session.generation,
      _base = _server(_client);

  static const _disk = FlutterSecureStorage();
  final ApiClient _client;
  final int _generation;
  final String _base;
  bool _disposed = false;
  String? _owner;

  static String _server(ApiClient client) =>
      client.dio.options.baseUrl.trim().replaceFirst(RegExp(r'/+$'), '');

  bool get isCurrent =>
      !_disposed &&
      _client.session.isCurrent(_generation) &&
      _base == _server(_client);

  void _check() {
    if (!isCurrent) throw const SessionChangedException();
    _client.session.check(_generation, requireActive: true);
  }

  Future<String> _verify() async {
    _check();
    if (_owner != null) return _owner!;
    final uri = Uri.tryParse(_base);
    if (uri == null ||
        !{'http', 'https'}.contains(uri.scheme) ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment) {
      throw const FormatException();
    }
    final id = await _client.get<int>(
      '/auth/profile',
      fromJsonT: (data) {
        if (data case {'id': int id} when id > 0) return id;
        throw const FormatException();
      },
    );
    _check();
    if (id == null || id <= 0) throw const FormatException();
    return _owner = jsonEncode([_base, id]);
  }

  Future<T> _access<T>(
    Future<T> Function(String key, String owner, String? raw) action,
  ) async {
    final owner = await _verify();
    var hash = 0xcbf29ce484222325;
    for (final byte in utf8.encode(owner)) {
      hash = (hash ^ byte) * 0x100000001b3;
    }
    final key = 'ledger.transaction.filter.${hash.toRadixString(16)}';
    return _client.session.mutate(_generation, () async {
      _check();
      final raw = await _disk.read(key: key);
      _check();
      // Refuse to read, overwrite or delete another owner's record even on a collision.
      if (raw != null && !raw.startsWith('$owner\n')) {
        throw const FormatException();
      }
      final result = await action(key, owner, raw?.substring(owner.length + 1));
      _check();
      return result;
    });
  }

  Future<TransactionFilters?> read() => _access(
    (_, _, raw) async => raw == null ? null : decodeSavedFilters(raw),
  );

  Future<void> save(TransactionFilters filters) async {
    final encoded = encodeSavedFilters(filters);
    await _access(
      (key, owner, _) => _disk.write(key: key, value: '$owner\n$encoded'),
    );
  }

  Future<void> delete() => _access((key, _, _) => _disk.delete(key: key));
}

String encodeSavedFilters(TransactionFilters f) {
  bool invalidText(String? s) => s != null && (s.isEmpty || s.trim() != s);
  bool invalidAmount(double? n) =>
      n != null &&
      (!n.isFinite ||
          n <= 0 ||
          n > 999999999.99 ||
          (n * 100).round() / 100 != n);
  String? date(DateTime? d) {
    if (d == null) return null;
    if (d.year < 1900 ||
        d.year > 2100 ||
        d != DateTime(d.year, d.month, d.day)) {
      throw const FormatException();
    }
    return d.toIso8601String().substring(0, 10);
  }

  if (f.isEmpty ||
      [f.accountId, f.categoryId, f.memberId, f.tagName].any(invalidText) ||
      f.memberId != null && f.unassignedMember ||
      f.categoryId != null && f.uncategorized ||
      f.statistics &&
          (f.includeSystem ||
              f.type == null ||
              f.type == TransactionType.transfer) ||
      invalidAmount(f.minAmount) ||
      invalidAmount(f.maxAmount) ||
      f.minAmount != null &&
          f.maxAmount != null &&
          f.minAmount! > f.maxAmount! ||
      f.startDate != null &&
          f.endDate != null &&
          f.startDate!.isAfter(f.endDate!)) {
    throw const FormatException();
  }
  return jsonEncode({
    'version': 1,
    'keyword': f.keyword,
    'type': f.type?.name,
    'account': f.accountId,
    'category': f.categoryId,
    'member': f.memberId,
    'tag': f.tagName,
    'start': date(f.startDate),
    'end': date(f.endDate),
    'min': f.minAmount,
    'max': f.maxAmount,
    'statistics': f.statistics,
    'unassigned': f.unassignedMember,
    'uncategorized': f.uncategorized,
    'system': f.includeSystem,
  });
}

TransactionFilters decodeSavedFilters(String raw) {
  try {
    final m = jsonDecode(raw) as Map<String, dynamic>;
    final f = TransactionFilters(
      keyword: m['keyword'] as String,
      type: m['type'] == null
          ? null
          : TransactionType.values.byName(m['type'] as String),
      accountId: m['account'] as String?,
      categoryId: m['category'] as String?,
      memberId: m['member'] as String?,
      tagName: m['tag'] as String?,
      startDate: m['start'] == null
          ? null
          : DateTime.parse(m['start'] as String),
      endDate: m['end'] == null ? null : DateTime.parse(m['end'] as String),
      minAmount: m['min'] as double?,
      maxAmount: m['max'] as double?,
      statistics: m['statistics'] as bool,
      unassignedMember: m['unassigned'] as bool,
      uncategorized: m['uncategorized'] as bool,
      includeSystem: m['system'] as bool,
    );
    // The private format has one canonical encoding. Reject missing/extra fields,
    // duplicate keys, normalized invalid dates and unknown versions as a unit.
    if (encodeSavedFilters(f) != raw) throw const FormatException();
    return f;
  } catch (_) {
    throw const InvalidSavedFilters();
  }
}

class InvalidSavedFilters extends FormatException {
  const InvalidSavedFilters() : super('已保存的筛选无效');
}
