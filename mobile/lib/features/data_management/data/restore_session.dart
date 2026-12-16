import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/network/auth_interceptor.dart';
import '../../../core/network/idempotency_key.dart';
import '../../../core/providers/core_providers.dart';
import '../../../core/storage/ledger_revision.dart';
import '../../../core/storage/pending_write_store.dart';
import '../../profile/data/profile_repository.dart';

final restoreSessionProvider = Provider<RestoreSession>((ref) {
  final client = ref.watch(ledgerApiClientProvider);
  final session = RestoreSession(
    client,
    () async => (await ProfileRepository(client).getProfile()).id,
  );
  ref.onDispose(session.dispose);
  return session;
});

enum RestoreState { ready, unknown, notCommitted, pending, completed }

class RestoreOutcome {
  const RestoreOutcome(this.state, {this.id, this.warnings = const []});
  final RestoreState state;
  final String? id;
  final List<String> warnings;

  factory RestoreOutcome.parse(Object? data, String id) {
    if (data is! Map || data['operation_id'] != id) {
      return RestoreOutcome(RestoreState.unknown, id: id);
    }
    final state = switch (data['state']) {
      'completed' => RestoreState.completed,
      'not_committed' => RestoreState.notCommitted,
      'committed_pending' => RestoreState.pending,
      _ => RestoreState.unknown,
    };
    final warnings = data['warnings'];
    return RestoreOutcome(
      state,
      id: id,
      warnings: warnings is List
          ? warnings
                .whereType<String>()
                .take(10)
                .map((s) => s.length > 1000 ? s.substring(0, 1000) : s)
                .toList()
          : const [],
    );
  }
}

class RestoreSession {
  RestoreSession(
    this._client,
    this._userId, {
    this._storage = const FlutterSecureStorage(),
  }) : _generation = _client.session.generation,
       _base = _service(_client);

  final ApiClient _client;
  final Future<int> Function() _userId;
  final FlutterSecureStorage _storage;
  final int _generation;
  final String _base;
  String? _owner;
  bool _disposed = false;
  static Future<void> _tail = Future.value();
  static final _cancelling = <(String, String)>{};
  static final _uuid = RegExp(
    r'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$',
  );
  static String _service(ApiClient client) =>
      client.dio.options.baseUrl.trim().replaceFirst(RegExp(r'/+$'), '');

  void dispose() => _disposed = true;
  void checkSession() {
    if (_disposed || _base != _service(_client)) {
      throw const SessionChangedException();
    }
    _client.session.check(_generation, requireActive: true);
  }

  // Serialize read/claim and compare/delete across pages and provider containers.
  Future<T> _locked<T>(
    Future<T> Function(String key, RestoreOutcome current) action,
  ) {
    final op = _tail.then((_) async {
      checkSession();
      if (_owner == null) {
        final uri = Uri.tryParse(_base);
        if (uri == null ||
            !{'https', 'http'}.contains(uri.scheme) ||
            uri.host.isEmpty ||
            uri.userInfo.isNotEmpty ||
            uri.hasQuery ||
            uri.hasFragment) {
          throw const PendingWriteException();
        }
        final user = await _userId();
        checkSession();
        if (user <= 0) throw const PendingWriteException();
        _owner = '$_base#$user';
      }
      final key = restoreJournalKey(_owner!);
      final raw = await _storage.read(key: key);
      checkSession();
      var current = const RestoreOutcome(RestoreState.ready);
      if (raw != null) {
        final record = jsonDecode(raw);
        if (record is! Map ||
            record['owner'] != _owner ||
            record['id'] is! String ||
            !_uuid.hasMatch(record['id']) ||
            record['notCommitted'] is! bool ||
            (record.containsKey('pending') && record['pending'] is! bool) ||
            (record['pending'] == true && record['notCommitted'] == true)) {
          throw const PendingWriteException();
        }
        current = RestoreOutcome(
          record['notCommitted']
              ? RestoreState.notCommitted
              : record['pending'] == true
              ? RestoreState.pending
              : RestoreState.unknown,
          id: record['id'],
        );
      }
      final result = await action(key, current);
      checkSession();
      return result;
    });
    _tail = op.then<void>((_) {}, onError: (Object _) {});
    return op;
  }

  Future<void> _save(
    String key,
    String id, {
    RestoreState state = RestoreState.unknown,
  }) async {
    final raw = jsonEncode({
      'owner': _owner,
      'id': id,
      'notCommitted': state == RestoreState.notCommitted,
      if (state == RestoreState.pending) 'pending': true,
    });
    await _storage.write(key: key, value: raw);
    checkSession();
    if (await _storage.read(key: key) != raw) {
      throw const PendingWriteException();
    }
  }

  Future<RestoreOutcome> start(PlatformFile file) async {
    checkSession();
    final part = file.path == null
        ? MultipartFile.fromBytes(
            await file.readAsBytes(),
            filename: 'backup.json',
          )
        : await MultipartFile.fromFile(file.path!, filename: 'backup.json');
    final id = newIdempotencyKey();
    final existing = await _locked((key, current) async {
      if (current.id == null) await _save(key, id);
      return current;
    });
    if (existing.id != null) return existing;
    checkSession();
    return _request(
      id,
      () => _client.post<Object>(
        '/restore',
        data: FormData.fromMap({'file': part}),
        options: Options(
          contentType: Headers.multipartFormDataContentType,
          headers: {'X-Restore-Operation-ID': id},
          followRedirects: false,
          extra: {AuthInterceptor.retriedExtraKey: true},
        ),
      ),
    );
  }

  Future<RestoreOutcome> check() async {
    final current = await _locked((_, current) async => current);
    checkSession();
    final id = current.id;
    if (id == null || current.state == RestoreState.notCommitted) {
      return current;
    }
    return _request(id, () => _client.get<Object>('/restore/$id'));
  }

  Future<RestoreOutcome> cancel(String id) async {
    (String, String)? claim;
    try {
      final current = await _locked((key, current) async {
        if (current.id == id &&
            current.state == RestoreState.unknown &&
            _cancelling.add((key, id))) {
          claim = (key, id);
        }
        return current;
      });
      checkSession();
      if (claim == null) return current;
      return await _request(
        id,
        () => _client.post<Object>(
          '/restore/$id/cancel',
          options: Options(
            followRedirects: false,
            extra: {AuthInterceptor.retriedExtraKey: true},
          ),
        ),
        requireSuccess: true,
      );
    } finally {
      if (claim != null) _cancelling.remove(claim);
    }
  }

  Future<RestoreOutcome> _request(
    String id,
    Future<Object?> Function() send, {
    bool requireSuccess = false,
  }) async {
    Object? data;
    try {
      data = await send();
    } on ApiException catch (error) {
      final cause = error.originalError;
      final response = cause is DioException ? cause.response?.data : null;
      if (!requireSuccess && response is Map) data = response['data'];
    } catch (_) {
      /* Only a matching server result can resolve uncertainty. */
    }
    checkSession();
    final outcome = RestoreOutcome.parse(data, id);
    try {
      return await _locked((key, current) async {
        if (current.id != id || current.state == RestoreState.notCommitted) {
          return current;
        }
        // A late or unavailable status cannot undo a confirmed commit.
        if (current.state == RestoreState.pending &&
            outcome.state != RestoreState.completed &&
            outcome.state != RestoreState.pending) {
          return current;
        }
        if (outcome.state == RestoreState.notCommitted ||
            (outcome.state == RestoreState.pending &&
                current.state != RestoreState.pending)) {
          await _save(key, id, state: outcome.state);
        }
        if (outcome.state == RestoreState.completed) {
          await recordLedgerRevision(_storage, _owner!, id);
          checkSession();
          await _clear(key);
        }
        return outcome;
      });
    } catch (_) {
      checkSession();
      if (outcome.state == RestoreState.pending) {
        return RestoreOutcome(
          RestoreState.pending,
          id: id,
          warnings: [...outcome.warnings, '本机记录更新未确认，请重新核对。'],
        );
      }
      if (outcome.state != RestoreState.completed) rethrow;
      // A local cleanup failure cannot undo the confirmed server commit.
      return RestoreOutcome(
        RestoreState.completed,
        id: id,
        warnings: [...outcome.warnings, '本机记录清理未确认，请重新核对。'],
      );
    }
  }

  Future<void> _clear(String key) async {
    await _storage.delete(key: key);
    checkSession();
    if (await _storage.read(key: key) != null) {
      throw const PendingWriteException();
    }
  }

  Future<RestoreOutcome> acknowledgeFailure(String id) =>
      _locked((key, current) async {
        if (current.id != id || current.state != RestoreState.notCommitted) {
          return current;
        }
        await _clear(key);
        return const RestoreOutcome(RestoreState.ready);
      });
}
