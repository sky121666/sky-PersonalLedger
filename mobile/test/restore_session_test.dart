import 'fixture_file.dart';

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/network/api_session.dart';
import 'package:personal_ledger/core/storage/ledger_revision.dart';
import 'package:personal_ledger/core/network/auth_interceptor.dart';
import 'package:personal_ledger/features/data_management/data/restore_session.dart';

class _Api extends Fake implements ApiClient {
  @override
  final dio = Dio(BaseOptions(baseUrl: 'https://one.invalid/api/'));
  @override
  final session = ApiSession();
  final posts = <String>[];
  final gets = <String>[];
  String state = 'completed';
  bool mismatch = false;
  bool error = false;
  Completer<void>? gate;
  Options? sent;
  Object? lastBody;
  final cancelSent = Completer<void>();
  String? beforeSend;

  Object _response(String id) {
    if (state == 'offline') throw const ApiException(message: 'offline');
    final result = {
      'operation_id': mismatch ? 'wrong' : id,
      'state': state,
      'warnings': ['提示', 1],
    };
    if (error) {
      final request = RequestOptions(path: '/restore');
      throw ApiException(
        message: 'fixture',
        originalError: DioException(
          requestOptions: request,
          response: Response(
            requestOptions: request,
            statusCode: 503,
            data: {'data': result},
          ),
        ),
      );
    }
    return result;
  }

  @override
  Future<T?> post<T>(
    String path, {
    Object? data,
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    sent = options;
    lastBody = data;
    final cancel = path.endsWith('/cancel');
    final id = cancel
        ? path.split('/')[2]
        : options!.headers!['X-Restore-Operation-ID'] as String;
    if (cancel && !cancelSent.isCompleted) cancelSent.complete();
    posts.add(path);
    beforeSend = (await const FlutterSecureStorage().readAll()).values.single;
    await gate?.future;
    return _response(id) as T;
  }

  @override
  Future<T?> get<T>(
    String path, {
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    gets.add(path);
    return _response(path.split('/').last) as T;
  }
}

class _BrokenStorage extends Fake implements FlutterSecureStorage {
  _BrokenStorage({this.failDelete = false});
  final bool failDelete;
  static const disk = FlutterSecureStorage();
  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (failDelete) {
      final key = invocation.namedArguments[#key] as String;
      if (invocation.memberName == #read) return disk.read(key: key);
      if (invocation.memberName == #write) {
        return disk.write(
          key: key,
          value: invocation.namedArguments[#value] as String,
        );
      }
      if (invocation.memberName == #delete) throw StateError('fixture');
    }
    if (invocation.memberName == #read) return Future<String?>.value(null);
    if (invocation.memberName == #write) return Future<void>.value();
    return super.noSuchMethod(invocation);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const disk = FlutterSecureStorage();
  final file = FixtureFile(
    name: 'private.json',
    size: 7,
    bytes: Uint8List.fromList(utf8.encode('PAYLOAD')),
    path: '/private/secret.json',
  );
  late _Api api;
  RestoreSession open([int user = 7]) => RestoreSession(api, () async => user);
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    api = _Api();
  });

  test('先写入 UUID 再上传，完成后清理，仅保留公开提示', () async {
    final result = await open().start(file);
    expect(result.state, RestoreState.completed);
    expect(result.warnings, ['提示']);
    expect(api.posts, ['/restore']);
    expect(
      result.id,
      matches(
        RegExp(
          r'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$',
        ),
      ),
    );
    expect(jsonDecode(api.beforeSend!)['id'], result.id);
    expect(api.beforeSend, isNot(contains(RegExp('private|secret|PAYLOAD'))));
    expect(api.sent!.extra![AuthInterceptor.retriedExtraKey], true);
    expect(api.sent!.followRedirects, false);
    final stored = await disk.readAll();
    expect(stored.keys.single, startsWith('ledger.revision.v1.'));
    expect(await ledgerRevision(api, 7), result.id);
    expect(await ledgerRevision(api, 8), isEmpty);
  });

  test('已完成但本机清理失败仍报告完成，重开只查询', () async {
    final session = RestoreSession(
      api,
      () async => 7,
      storage: _BrokenStorage(failDelete: true),
    );
    final result = await session.start(file);
    expect(result.state, RestoreState.completed);
    expect(result.warnings.last, contains('清理'));
    expect((await open().check()).state, RestoreState.completed);
    expect(api.gets, ['/restore/${result.id}']);
    expect(api.posts, hasLength(1));
    final stored = await disk.readAll();
    expect(stored.keys.single, startsWith('ledger.revision.v1.'));
    expect(await ledgerRevision(api, 7), result.id);
    expect(await ledgerRevision(api, 8), isEmpty);
  });

  test('断网重开、错误 ID、附件待恢复均只核对原请求', () async {
    api.state = 'offline';
    final original = await open().start(file);
    expect(original.state, RestoreState.unknown);
    await expectLater(ledgerRevision(api, 7), throwsA(isA<ApiException>()));
    expect((await open().start(file)).id, original.id);
    expect((await open().check()).state, RestoreState.unknown);
    api
      ..mismatch = true
      ..state = 'completed';
    expect((await open().check()).state, RestoreState.unknown);
    api
      ..mismatch = false
      ..error = true
      ..state = 'committed_pending';
    expect((await open().check()).state, RestoreState.pending);
    await expectLater(ledgerRevision(api, 7), throwsA(isA<ApiException>()));
    expect((await open().start(file)).id, original.id);
    api
      ..error = false
      ..state = 'completed';
    expect((await open().check()).state, RestoreState.completed);
    expect(api.gets, List.filled(4, '/restore/${original.id}'));
    expect(api.posts, hasLength(1));
    expect(
      (await disk.readAll()).keys.single,
      startsWith('ledger.revision.v1.'),
    );
    expect(await ledgerRevision(api, 7), original.id);
  });

  test('明确未提交跨重启保留，确认原记录后才能重新选择', () async {
    api
      ..state = 'not_committed'
      ..error = true;
    final failed = await open().start(file);
    expect((await open().check()).state, RestoreState.notCommitted);
    expect(await ledgerRevision(api, 7), isEmpty);
    expect((await open().acknowledgeFailure('other')).id, failed.id);
    expect((await open().start(file)).id, failed.id);
    expect(api.posts, hasLength(1));
    expect(
      (await open().acknowledgeFailure(failed.id!)).state,
      RestoreState.ready,
    );
    expect(await disk.readAll(), isEmpty);
  });

  test('写入未落盘、存储损坏时禁止发送', () async {
    await expectLater(
      RestoreSession(api, () async => 7, storage: _BrokenStorage()).start(file),
      throwsException,
    );
    expect(api.posts, isEmpty);
    api.state = 'unknown';
    await open().start(file);
    final key = (await disk.readAll()).keys.single;
    await disk.write(key: key, value: 'bad');
    await expectLater(open().start(file), throwsFormatException);
    expect(api.posts, hasLength(1));
    expect(await disk.read(key: key), 'bad');
  });

  test('服务及账号隔离，过期会话不清除旧记录', () async {
    api.state = 'unknown';
    final result = await open().start(file);
    expect((await open(8).check()).state, RestoreState.ready);
    api.dio.options.baseUrl = 'https://two.invalid/api';
    expect((await open().check()).state, RestoreState.ready);
    api.dio.options.baseUrl = 'https://one.invalid/api';
    expect((await open().check()).id, result.id);
    expect(api.gets, hasLength(1));
  });

  test('并发只发送一次，登出后迟到成功不能清除原记录', () async {
    api.gate = Completer<void>();
    final first = open().start(file);
    final other = await open().start(file);
    expect(other.state, RestoreState.unknown);
    api.session.invalidate();
    api.gate!.complete();
    await expectLater(first, throwsA(isA<SessionChangedException>()));
    expect(api.posts, hasLength(1));
    expect(jsonDecode((await disk.readAll()).values.single)['id'], other.id);
  });

  test('只终止原账号的未知操作，无请求体、重试或重定向，未提交仍需确认', () async {
    api.state = 'unknown';
    final id = (await open().start(file)).id!;
    api.state = 'not_committed';
    expect((await open(8).cancel(id)).state, RestoreState.ready);
    expect((await open().cancel('other')).id, id);
    expect((await open().cancel(id)).state, RestoreState.notCommitted);
    expect(api.lastBody, isNull);
    expect(api.sent!.followRedirects, false);
    expect(api.sent!.extra![AuthInterceptor.retriedExtraKey], true);
    expect((await open().cancel(id)).state, RestoreState.notCommitted);
    expect((await open().start(file)).state, RestoreState.notCommitted);
    expect(api.posts, ['/restore', '/restore/$id/cancel']);
    expect((await open().acknowledgeFailure(id)).state, RestoreState.ready);
    expect(await disk.readAll(), isEmpty);
  });

  test('不支持终止、断网或 ID 不符均保留原日志', () async {
    api.state = 'unknown';
    final id = (await open().start(file)).id!;
    final journal = await disk.readAll();
    for (final state in ['unsupported', 'offline', 'not_committed']) {
      api
        ..state = state
        ..mismatch = state == 'not_committed';
      expect((await open().cancel(id)).state, RestoreState.unknown);
      expect(await disk.readAll(), journal);
      await expectLater(ledgerRevision(api, 7), throwsA(isA<ApiException>()));
    }
    api
      ..mismatch = false
      ..error = true;
    expect((await open().cancel(id)).state, RestoreState.unknown);
    expect(await disk.readAll(), journal);
    expect(api.posts, ['/restore', ...List.filled(4, '/restore/$id/cancel')]);
  });

  test('并发终止只发一次，已提交不会因迟到未知结果降级', () async {
    api.state = 'unknown';
    final id = (await open().start(file)).id!;
    api.gate = Completer<void>();
    final first = open().cancel(id);
    await api.cancelSent.future;
    expect((await open().cancel(id)).state, RestoreState.unknown);
    api.state = 'committed_pending';
    expect((await open().check()).state, RestoreState.pending);
    api.state = 'offline';
    api.gate!.complete();
    expect((await first).state, RestoreState.pending);
    expect((await open().cancel(id)).state, RestoreState.pending);
    expect(api.posts, ['/restore', '/restore/$id/cancel']);
    api.state = 'completed';
    expect((await open().check()).state, RestoreState.completed);
    expect(await ledgerRevision(api, 7), id);
  });

  test('终止返回实际提交结果，记录账本版本并清理', () async {
    api.state = 'offline';
    final id = (await open().start(file)).id!;
    api.state = 'completed';
    expect((await open().cancel(id)).state, RestoreState.completed);
    expect(await ledgerRevision(api, 7), id);
    expect((await open().check()).state, RestoreState.ready);
  });

  test('终止后登出，迟到结果不能写入或清理', () async {
    api.state = 'unknown';
    final id = (await open().start(file)).id!;
    final journal = await disk.readAll();
    api
      ..state = 'completed'
      ..gate = Completer<void>();
    final result = open().cancel(id);
    await api.cancelSent.future;
    api.session.invalidate();
    api.gate!.complete();
    await expectLater(result, throwsA(isA<SessionChangedException>()));
    expect(await disk.readAll(), journal);
  });
}
