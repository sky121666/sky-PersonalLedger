import 'dart:async';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:personal_ledger/core/network/api_session.dart';
import 'package:personal_ledger/features/templates/data/recurring_attempts.dart';
import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/features/templates/data/recurring_repository.dart';
import 'package:personal_ledger/features/templates/presentation/recurring_panel.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';

const draft = <String, Object>{
  'name': '房租',
  'type': 'expense',
  'account_id': 'cash',
  'start_date': '2026-01-31',
  'frequency': 'monthly',
  'amount': 29.01,
  'remark': '',
};
const rule = {
  ...draft,
  'next_date': '2026-02-28',
  'id': 'r1',
  'revision': 'v1',
  'is_active': true,
  'due': true,
};
final next = {
  ...rule,
  'revision': 'v2',
  'next_date': '2026-03-31',
  'due': false,
};
const today = '2026-03-01';

class _BrokenStorage extends Fake implements FlutterSecureStorage {}

class _Api implements ApiClient {
  @override
  final session = ApiSession();
  @override
  final dio = Dio(BaseOptions(baseUrl: 'https://ledger.invalid/v1'));
  int user = 7;
  final writes = <Map>[];
  int reads = 0;
  Future<Object> Function() read = () async => {
    'list': [rule],
    'today': today,
  };
  Future<Object> Function() write = () async => next;
  @override
  Future<T?> get<T>(
    String path, {
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    if (path == '/auth/profile') return fromJsonT!({'id': user});
    expect(path, '/recurring');
    reads++;
    return fromJsonT!(await read());
  }

  @override
  Future<T?> post<T>(
    String path, {
    Object? data,
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    writes.add(data as Map);
    expect(
      path,
      data.containsKey('action') ? '/recurring/r1/act' : '/recurring',
    );
    return fromJsonT!(await write());
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  late _Api api;
  late RecurringRepository repo;
  int refreshes = 0;
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    api = _Api();
    refreshes = 0;
    repo = RecurringRepository(api, () => refreshes++);
  });

  Future<void> pump(WidgetTester tester) async {
    tester.view.physicalSize = const Size(320, 680);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [recurringRepositoryProvider.overrideWithValue(repo)],
        child: MaterialApp(
          theme: ThemeData.dark(),
          home: Scaffold(
            body: MediaQuery(
              data: const MediaQueryData(textScaler: TextScaler.linear(1.45)),
              child: const RecurringPanel(
                accounts: [LedgerAccount(id: 'cash', name: '现金', type: 'cash')],
                categories: [],
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, String label) async {
    final target = find.text(label);
    await tester.ensureVisible(target);
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  test('严格校验金额、日期、规则状态及重复项', () {
    expect(recurringAmount('000.29'), 0.29);
    for (final s in ['0', '1e2', '1.234', '-0.1', '90071992547409.92']) {
      expect(recurringAmount(s), isNull);
    }
    for (final item in [
      {...rule, 'due': 'true'},
      {...rule, 'is_active': false},
      {...rule, 'frequency': 'other'},
      {...rule, 'next_date': '2026-02-30'},
    ]) {
      expect(() => RecurringRule.parse(item), throwsFormatException);
    }
    expect(
      () => parseRecurringList({
        'today': today,
        'list': [rule, rule],
      }),
      throwsFormatException,
    );
  });

  test('未知创建结果复用 UUID，成功后释放', () async {
    api.write = () async => throw const FormatException();
    await expectLater(repo.create(draft), throwsFormatException);
    api.write = () async => rule;
    await repo.create(draft);
    await repo.create(draft);
    expect(api.writes[0], api.writes[1]);
    expect(api.writes[2]['request_id'], isNot(api.writes[0]['request_id']));
    expect(api.writes[0]['request_id'], matches(RegExp(r'^[0-9a-f-]{36}$')));
  });

  test('重启后仅同账本同用户相同内容复用，不保存原文，不自动重发', () async {
    const storage = FlutterSecureStorage();
    api.write = () async {
      final records = await storage.readAll();
      expect(
        records.keys.single,
        matches(RegExp(r'^ledger\.recurring\.v1\.[a-f0-9]{64}$')),
      );
      expect(records.values.single, api.writes.single['request_id']);
      throw const FormatException();
    };
    await expectLater(repo.create(draft), throwsFormatException);
    final id = api.writes.single['request_id'];
    for (final other in [
      _Api()..user = 8,
      _Api()..dio.options.baseUrl = 'https://ledger.invalid/v2',
      _Api()..dio.options.baseUrl = 'https://other.invalid/v1',
    ]) {
      await RecurringRepository(other, () {}).create(draft);
      expect(other.writes.single['request_id'], isNot(id));
    }
    final restarted = _Api();
    final restored = RecurringRepository(restarted, () {});
    await restored.list();
    expect(restarted.writes, isEmpty);
    await restored.create({...draft, 'name': ' 房租 '}..remove('remark'));
    expect(restarted.writes.single['request_id'], id);
    expect(await storage.readAll(), isEmpty);
  });

  test('本机存储失败、用户未确认或记录损坏时禁止发送', () async {
    await expectLater(
      RecurringRepository(api, () {}, storage: _BrokenStorage()).create(draft),
      throwsA(isA<RecurringStorageException>()),
    );
    api.user = 0;
    await expectLater(
      repo.create(draft),
      throwsA(isA<RecurringStorageException>()),
    );
    expect(api.writes, isEmpty);
    api.user = 7;
    api.write = () async => throw const FormatException();
    await expectLater(repo.create(draft), throwsFormatException);
    const storage = FlutterSecureStorage();
    await storage.write(
      key: (await storage.readAll()).keys.single,
      value: 'broken',
    );
    await expectLater(
      repo.create(draft),
      throwsA(isA<RecurringStorageException>()),
    );
    expect(api.writes, hasLength(1));
  });

  test('明确拒绝释放 UUID，限流及迟到成功响应保留', () async {
    for (final status in [429, 422]) {
      api.write = () async =>
          throw ApiException(message: 'error', statusCode: status);
      await expectLater(repo.create(draft), throwsA(isA<ApiException>()));
    }
    expect(api.writes.first, api.writes.last);
    api.write = () async {
      api.session.invalidate();
      return rule;
    };
    await expectLater(
      repo.create(draft),
      throwsA(isA<SessionChangedException>()),
    );
    expect(api.writes.first, isNot(api.writes.last));
    final other = _Api();
    await RecurringRepository(other, () {}).create(draft);
    expect(other.writes.single, api.writes.last);
  });

  test('并发共享请求号，旧成功不会清除新请求号', () async {
    final started = Completer<void>();
    final gate = Completer<Object>();
    api.write = () {
      started.complete();
      return gate.future;
    };
    final pending = repo.create(draft);
    await started.future;
    final other = _Api();
    final second = RecurringRepository(other, () {});
    await second.create(draft);
    expect(other.writes.single, api.writes.single);
    other.write = () async => throw const FormatException();
    await expectLater(second.create(draft), throwsFormatException);
    expect(other.writes.last, isNot(api.writes.single));
    gate.complete(rule);
    await pending;
    final retry = _Api();
    await RecurringRepository(retry, () {}).create(draft);
    expect(retry.writes.single, other.writes.last);
  });

  test('暂停和恢复使用所见版本，未到期不能确认', () async {
    final paused = {
      ...rule,
      'revision': 'paused',
      'is_active': false,
      'due': false,
    };
    api.write = () async => paused;
    await repo.act(RecurringRule.parse(rule), RecurringAction.pause);
    api.write = () async => next;
    await repo.act(RecurringRule.parse(paused), RecurringAction.resume);
    await expectLater(
      repo.act(RecurringRule.parse(next), RecurringAction.confirm),
      throwsFormatException,
    );
    expect(api.writes, [
      {'action': 'pause', 'expected_revision': 'v1'},
      {'action': 'resume', 'expected_revision': 'paused'},
    ]);
    expect(refreshes, 0);
  });

  testWidgets('小屏深色大字，逐笔二次确认且只写一次，确认后刷新', (tester) async {
    final gate = Completer<Object>();
    api.write = () => gate.future;
    await pump(tester);
    await tap(tester, '确认入账');
    expect(api.writes, isEmpty);
    expect(find.textContaining('现金'), findsOneWidget);
    await tester.tap(find.text('确认记入账本'));
    await tester.tap(find.text('确认记入账本'));
    expect(api.writes, [
      {'action': 'confirm', 'expected_revision': 'v1'},
    ]);
    api.read = () async => {
      'today': today,
      'list': [next],
    };
    gate.complete(next);
    await tester.pumpAndSettle();
    expect(refreshes, 1);
    expect(find.text('待处理 0'), findsOneWidget);
    expect(find.text('已入账'), findsOneWidget);
  });

  testWidgets('跳过遇到冲突刷新，旧服务失败可重试', (tester) async {
    await pump(tester);
    api.write = () async =>
        throw const ApiException(message: 'changed', statusCode: 409);
    api.read = () async =>
        throw const ApiException(message: 'unsupported', statusCode: 404);
    await tap(tester, '跳过本期');
    await tap(tester, '确定跳过本期');
    expect(api.reads, 2);
    expect(find.textContaining('暂不支持'), findsOneWidget);
    expect(find.textContaining('重新核对'), findsOneWidget);
    expect(refreshes, 0);
  });

  testWidgets('会话替换后迟到的写响应不会刷新新账本的周期列表', (tester) async {
    final gate = Completer<Object>();
    api.write = () => gate.future;
    await pump(tester);
    await tap(tester, '确认入账');
    await tester.tap(find.text('确认记入账本'));
    await tester.pump();
    final replacement = _Api();
    final scope = ProviderScope.containerOf(
      tester.element(find.byType(RecurringPanel)),
      listen: false,
    );
    scope.updateOverrides([
      recurringRepositoryProvider.overrideWithValue(
        RecurringRepository(replacement, () {}),
      ),
    ]);
    await tester.pump();
    gate.complete(next);
    await tester.pumpAndSettle();
    expect(find.text('已入账'), findsNothing);
    expect(find.text('房租'), findsNothing);
    expect(api.reads, 1);
    expect(replacement.reads, 0);
    expect(replacement.writes, isEmpty);
  });

  testWidgets('新增收入使用账本日期，失败后原内容可重试', (tester) async {
    await pump(tester);
    await tap(tester, '新增账单');
    await tap(tester, '收入');
    await tester.enterText(find.byType(TextFormField).first, '工资');
    await tester.enterText(find.byType(TextFormField).at(1), '20.29');
    api.write = () async => throw const FormatException();
    await tap(tester, '保存账单');
    expect(api.writes.single, containsPair('start_date', today));
    expect(api.writes.single, containsPair('type', 'income'));
    expect(api.writes.single, containsPair('amount', 20.29));
    await tap(tester, '保存账单');
    expect(api.writes.first, api.writes.last);
  });
}
