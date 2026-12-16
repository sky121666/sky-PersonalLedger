import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../features/profile/data/profile_repository.dart';
import '../network/api_client.dart';
import '../network/api_exception.dart';
import '../providers/core_providers.dart';
import 'ledger_revision.dart';

abstract interface class PendingWriteStore {
  Future<Map<String, dynamic>?> read();
  Future<void> write(Map<String, dynamic> record);
  Future<void> clear(String requestId);
}

final pendingWriteStoreProvider = Provider.family<PendingWriteStore, String>((
  ref,
  module,
) {
  const modules = {'debt', 'inventory', 'template', 'quick_entry'};
  final adjustment = RegExp(r'^adjustment:[a-zA-Z0-9_.-]{1,128}$');
  if (!modules.contains(module) && !adjustment.hasMatch(module)) {
    throw ArgumentError.value(module, 'module');
  }
  final store = _SecurePendingWriteStore(
    ref.watch(ledgerApiClientProvider),
    module,
  );
  ref.onDispose(() => store.disposed = true);
  return store;
});

class PendingWriteException implements Exception {
  const PendingWriteException();
  @override
  String toString() => '无法核对本机待确认记录，请重新读取。';
}

typedef PendingWriteRecord = Map<String, dynamic>;

String _id(PendingWriteRecord record) {
  final id = record['request_id'];
  if (id is! String || id.trim().isEmpty || id != id.trim()) {
    throw const PendingWriteException();
  }
  return id;
}

PendingWriteRecord _decode(String text) {
  final value = jsonDecode(text);
  if (value is! PendingWriteRecord) throw const PendingWriteException();
  _id(value);
  return value;
}

// 只允许更新同一请求的尝试次数。重试不能替换已确认过的金额或目标。
void _checkWrite(PendingWriteRecord? current, PendingWriteRecord next) {
  _id(next);
  if (current == null) return;
  final before = {...current}..remove('attempt');
  final after = {...next}..remove('attempt');
  if (jsonEncode(before) != jsonEncode(after)) {
    throw const PendingWriteException();
  }
}

/// 本机的读、校验和修改必须连续完成，跨页面或 Provider 容器也不能交错。
class _SecurePendingWriteStore implements PendingWriteStore {
  _SecurePendingWriteStore(this.client, this.module)
    : generation = client.session.generation,
      base = _base(client);

  static const _storage = FlutterSecureStorage();
  static Future<void> _tail = Future.value();
  final ApiClient client;
  final String module;
  final int generation;
  final String base;
  bool disposed = false;
  String? _verifiedOwner;
  String? _revision;

  static String _base(ApiClient client) =>
      client.dio.options.baseUrl.trim().replaceFirst(RegExp(r'/+$'), '');

  void _checkSession() {
    if (disposed || base != _base(client)) {
      throw const SessionChangedException();
    }
    client.session.check(generation, requireActive: true);
  }

  Future<String> _owner() async {
    _checkSession();
    final cached = _verifiedOwner;
    if (cached != null) return cached;
    final uri = Uri.tryParse(base);
    if (uri == null ||
        !{'https', 'http'}.contains(uri.scheme) ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment) {
      throw const PendingWriteException();
    }
    final profile = await ProfileRepository(client).getProfile();
    _checkSession();
    final id = profile.id;
    if (id <= 0) throw const PendingWriteException();
    return _verifiedOwner = '$base#$id';
  }

  Future<T> _run<T>(
    Future<T> Function(String key, String owner, PendingWriteRecord? current)
    action,
  ) async {
    try {
      final owner = await _owner();
      // 完整归属只保存在加密内容里，读取时再次校验。
      var hash = 0x811c9dc5;
      for (final byte in utf8.encode(owner)) {
        hash = ((hash ^ byte) * 0x01000193).toUnsigned(32);
      }
      final op = _tail.then((_) async {
        _checkSession();
        final revision = await storedLedgerRevision(owner);
        _checkSession();
        if ((_revision ??= revision) != revision) {
          throw const SessionChangedException();
        }
        // Keep legacy keys readable. Neither an account id nor the restore
        // operation id needs to appear in a plaintext storage key.
        final scope = module.startsWith('adjustment:') || revision.isNotEmpty
            ? sha256
                  .convert(utf8.encode(jsonEncode([owner, module, revision])))
                  .toString()
            : '$module.$hash';
        final key = 'ledger.pending.$scope';
        final raw = await _storage.read(key: key);
        _checkSession();
        PendingWriteRecord? current;
        if (raw != null) {
          final envelope = jsonDecode(raw);
          if (envelope is! PendingWriteRecord ||
              envelope['version'] != 1 ||
              envelope['owner'] != owner ||
              (envelope['revision'] ?? '') != revision ||
              envelope['module'] != module) {
            throw const PendingWriteException();
          }
          current = envelope['record'] as PendingWriteRecord;
          _id(current);
        }
        final result = await action(key, owner, current);
        _checkSession();
        return result;
      });
      _tail = op.then<void>((_) {}, onError: (Object _) {});
      return await op;
    } on SessionChangedException {
      rethrow;
    } catch (_) {
      throw const PendingWriteException();
    }
  }

  @override
  Future<PendingWriteRecord?> read() => _run((_, _, current) async => current);

  @override
  Future<void> write(PendingWriteRecord record) async {
    final next = _decode(jsonEncode(record));
    await _run<void>((key, owner, current) async {
      _checkWrite(current, next);
      final raw = jsonEncode({
        'version': 1,
        'owner': owner,
        if (_revision!.isNotEmpty) 'revision': _revision,
        'module': module,
        'record': next,
      });
      await _storage.write(key: key, value: raw);
      _checkSession();
      if (await _storage.read(key: key) != raw) {
        throw const PendingWriteException();
      }
    });
  }

  @override
  Future<void> clear(String requestId) => _run<void>((key, _, current) async {
    if (current == null || _id(current) != requestId) {
      throw const PendingWriteException();
    }
    await _storage.delete(key: key);
    _checkSession();
    if (await _storage.read(key: key) != null) {
      throw const PendingWriteException();
    }
  });
}

@visibleForTesting
class MemoryPendingWriteStore implements PendingWriteStore {
  MemoryPendingWriteStore([PendingWriteRecord? record])
    : _raw = record == null ? null : jsonEncode(record);
  PendingWriteRecord? get record => _current;
  String? _raw;
  PendingWriteRecord? get _current => _raw == null ? null : _decode(_raw!);

  @override
  Future<PendingWriteRecord?> read() async => _current;

  @override
  Future<void> write(PendingWriteRecord record) async {
    _checkWrite(_current, record);
    _raw = jsonEncode(record);
  }

  @override
  Future<void> clear(String requestId) async {
    final current = _current;
    if (current == null || _id(current) != requestId) {
      throw const PendingWriteException();
    }
    _raw = null;
  }
}
