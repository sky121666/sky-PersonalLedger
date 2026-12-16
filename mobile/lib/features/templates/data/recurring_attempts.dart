import 'dart:async';
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/network/idempotency_key.dart';
import '../../profile/data/profile_repository.dart';

class RecurringStorageException implements Exception {
  const RecurringStorageException();
}

typedef RecurringAttempt = ({String key, String id});

class RecurringAttempts {
  RecurringAttempts(this.api, this.storage)
    : generation = api.session.generation,
      base = _base(api);

  final ApiClient api;
  final FlutterSecureStorage storage;
  final int generation;
  final String base;
  bool disposed = false;
  static final _uuid = RegExp(
    r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
  );
  static String _base(ApiClient api) =>
      api.dio.options.baseUrl.trim().replaceFirst(RegExp(r'/+$'), '');

  void check() {
    if (disposed || base != _base(api)) throw const SessionChangedException();
    api.session.check(generation, requireActive: true);
  }

  // Separate repository instances share the same platform keychain. Serialize
  // only local read/modify/write operations, never HTTP requests.
  static Completer<void>? _tail;
  Future<T> _locked<T>(Future<T> Function() operation) async {
    final previous = _tail;
    final turn = _tail = Completer<void>();
    try {
      if (previous != null) await previous.future;
      check();
      final value = await operation();
      check();
      return value;
    } finally {
      if (_tail == turn) _tail = null;
      turn.complete();
    }
  }

  Future<RecurringAttempt> reserve(Map<String, Object> draft) async {
    check();
    final uri = Uri.tryParse(base);
    if (uri == null ||
        !{'http', 'https'}.contains(uri.scheme) ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment) {
      throw const FormatException();
    }
    final user = await ProfileRepository(api).getProfile();
    check();
    if (user.id <= 0) throw const FormatException();
    final fingerprint = sha256.convert(
      utf8.encode(
        jsonEncode([
          uri.origin,
          base,
          user.id,
          draft['name'],
          draft['type'],
          draft['account_id'],
          draft['category_id'],
          draft['amount'],
          draft['remark'],
          draft['frequency'],
          draft['start_date'],
        ]),
      ),
    );
    final key = 'ledger.recurring.v1.$fingerprint';
    return _locked(() async {
      final previous = await storage.read(key: key);
      check();
      if (previous != null) {
        if (!_uuid.hasMatch(previous)) throw const FormatException();
        return (key: key, id: previous);
      }
      final id = newIdempotencyKey();
      await storage.write(key: key, value: id);
      check();
      if (await storage.read(key: key) != id) {
        throw const RecurringStorageException();
      }
      return (key: key, id: id);
    });
  }

  Future<void> clear(RecurringAttempt attempt) => _locked(() async {
    final previous = await storage.read(key: attempt.key);
    check();
    if (previous != attempt.id) return;
    await storage.delete(key: attempt.key);
    check();
    if (await storage.read(key: attempt.key) != null) {
      throw const FormatException();
    }
  });
}
