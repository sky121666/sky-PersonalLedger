import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/network/api_session.dart';
import 'package:personal_ledger/core/storage/ledger_revision.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';
import 'package:personal_ledger/features/transactions/presentation/offline_review_page.dart';
import 'package:personal_ledger/features/transactions/presentation/offline_review_store.dart';

class _Client extends Fake implements ApiClient {
  int user = 7;
  bool offline = false;
  @override
  final dio = Dio(BaseOptions(baseUrl: 'https://example.invalid/api/'));
  @override
  final session = ApiSession();
  @override
  Future<T?> get<T>(
    String path, {
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    expect(path, '/auth/profile');
    if (offline) throw const SocketException('offline');
    return fromJsonT!({'id': user});
  }
}

const data = <String, dynamic>{
  'id': 't',
  'user_id': 7,
  'type': 'expense',
  'amount': 1.23,
  'remark': '餐费',
  'account_id': 'a',
  'category_id': 'c',
  'to_account_id': null,
  'member_id': 'm',
  'paid_by_member_id': 'b',
  'account': {'name': '现金'},
  'category': {'name': '餐饮'},
  'source': 'manual',
  'transaction_date': '2026-01-01T01:02:03.123456789Z',
  'tags': '["x", "y"]',
  'images': '["a.jpg"]',
  'edit_version': 'v1',
};
TransactionItem item([Map<String, dynamic> extra = const {}]) =>
    TransactionItem.fromJson({...data, ...extra});

class _Repo extends Fake implements TransactionRepository {
  final writes = <Map<String, dynamic>>[];
  Map<String, dynamic> extra = {};
  ApiException? rejection;
  bool noRead = false, lost = false, conflict = false;
  Completer<void>? waiting, started;
  int reads = 0;
  @override
  Future<TransactionItem> getById(String id) async {
    reads++;
    if (noRead) throw const SocketException('offline');
    return item({'id': id, if (id == 'income') 'type': 'income', ...extra});
  }

  @override
  Future<TransactionItem> update(
    String id,
    TransactionFormData formData,
  ) async {
    final body = formData.toJson();
    writes.add(body);
    started?.complete();
    await waiting?.future;
    if (rejection != null) throw rejection!;
    extra = {...body, 'edit_version': 'v2'};
    if (conflict) {
      extra['remark'] = '他人修改';
      throw const ApiException(message: '冲突', statusCode: 409);
    }
    if (lost) throw const SocketException('lost');
    return item(extra);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late _Client client;
  late _Repo repo;
  late OfflineReviewStore store;
  late int refreshed;
  OfflineReviewStore create() =>
      OfflineReviewStore(client, repo, () => refreshed++);
  const edit = (amount: '0.29', remark: '  下午茶 ');
  Future<ReviewRow> prepare() async {
    await store.open();
    await store.retain([item()]);
    await store.edit(store.rows.single, edit);
    return store.rows.single;
  }

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    client = _Client();
    repo = _Repo();
    refreshed = 0;
    store = create();
  });
  test('限量、去重、排除关联及转账，失败不替换', () async {
    await store.open();
    await store.retain([
      item({'type': 'transfer'}),
      item({'debt_operation_id': 'op'}),
      item({'source': 'system'}),
      item({'lending_id': 'l'}),
      item({'reminder_id': 'r'}),
      item({'recurring_id': 's'}),
      item({'id': '0'}),
      for (var i = 0; i < 28; i++) item({'id': '$i'}),
    ]);
    expect(repo.reads, 20);
    expect(store.rows.last.original.id, '19');
    repo.extra = {'user_id': 9};
    await expectLater(store.retain([item()]), throwsFormatException);
    await store.open();
    expect(store.rows.length, 20);
  });
  test('同一已验证会话可断网重开、撤销、清除，拒绝假金额', () async {
    await prepare();
    client.offline = true;
    await store.open();
    final row = store.rows.single;
    expect(row.local, edit);
    for (final value in [
      '0',
      '-1',
      '0.001',
      '1e3',
      'NaN',
      '35184372088832.13',
      '90071992547409.92',
    ]) {
      await expectLater(
        store.edit(row, (amount: value, remark: '')),
        throwsFormatException,
      );
    }
    await expectLater(store.retain([item()]), throwsStateError);
    await expectLater(create().open(), throwsA(isA<SocketException>()));
    await store.edit(row, row.before);
    expect(store.rows.single.edit, isNull);
    await store.clear();
    await store.open();
    expect(store.rows, isEmpty);
    expect(repo.writes, isEmpty);
  });
  test('手动提交仅改金额备注，响应丢失后按真实读回确认', () async {
    final row = await prepare();
    final remote = await store.compare(row);
    expect(repo.writes, isEmpty);
    repo.lost = true;
    expect(await store.submit(row, remote), isTrue);
    final body = repo.writes.single;
    for (final key in [
      'member_id',
      'paid_by_member_id',
      'category_id',
      'account_id',
      'type',
      'tags',
      'images',
      'transaction_date',
    ]) {
      expect(body[key], data[key]);
    }
    expect(body['expected_revision'], 'v1');
    expect(body['amount'], 0.29);
    expect(body['remark'], edit.remark);
    expect(refreshed, 1);
    expect(store.rows.single.edit, isNull);
    await expectLater(store.submit(row, remote), throwsStateError);
  });
  test('读回失败持久化未知，重开后只核对不重发', () async {
    final row = await prepare();
    final remote = await store.compare(row);
    repo.noRead = true;
    await expectLater(
      store.submit(row, remote),
      throwsA(isA<SocketException>()),
    );
    store = create();
    await store.open();
    final pending = store.rows.single;
    expect(pending.uncertain, isTrue);
    await expectLater(store.edit(pending, pending.before), throwsStateError);
    repo.noRead = false;
    final actual = await store.compare(pending);
    expect(pending.canSubmit(actual), isFalse);
    await store.adopt(pending, actual);
    expect(store.rows.single.before, edit);
    expect(repo.writes.length, 1);
  });
  test('丢失附件及账户关联字段时只读，保留纳秒精度和附件顺序', () async {
    for (final field in ['images', 'category_id', 'to_account_id']) {
      final invalid = TransactionItem.fromJson({...data}..remove(field));
      expect(() => ReviewRow.checked(invalid, 7, 't'), throwsFormatException);
    }
    final row = await prepare();
    repo.extra = {'transaction_date': '2026-01-01T01:02:03.123456780Z'};
    expect(row.canSubmit(await store.compare(row)), isFalse);
    repo.extra = {'images': '[ "/uploads/a.jpg" ]'};
    expect(row.canSubmit(await store.compare(row)), isTrue);
  });
  test('明确拒绝读回原版本后恢复编辑，保留修改', () async {
    final row = await prepare();
    repo.rejection = const ApiException(
      message: 'missing',
      statusCode: 422,
      code: 42205,
    );
    await expectLater(
      store.submit(row, await store.compare(row)),
      throwsA(isA<ReviewDeclined>()),
    );
    expect(store.rows.single.uncertain, isFalse);
    expect(store.rows.single.local, edit);
    await store.edit(store.rows.single, (amount: '0.35', remark: '修改'));
    expect(repo.writes, hasLength(1));
  });
  test('版本冲突与附件变化均不可覆盖，允许采用服务器记录', () async {
    final row = await prepare();
    repo.extra = {'images': '[]'};
    final changed = await store.compare(row);
    await expectLater(store.submit(row, changed), throwsStateError);
    expect(repo.writes, isEmpty);
    repo.extra = {};
    repo.conflict = true;
    expect(await store.submit(row, await store.compare(row)), isFalse);
    final pending = store.rows.single;
    final remote = await store.compare(pending);
    expect(remote.before.remark, '他人修改');
    await expectLater(store.submit(pending, remote), throwsStateError);
    await store.adopt(pending, remote);
    expect(store.rows.single.edit, isNull);
    expect(repo.writes.length, 1);
  });
  test('并发防重，登出后丢弃迟到响应', () async {
    final row = await prepare();
    final remote = await store.compare(row);
    repo.started = Completer();
    repo.waiting = Completer();
    final future = store.submit(row, remote);
    await repo.started!.future;
    await expectLater(store.submit(row, remote), throwsStateError);
    client.session.invalidate();
    repo.waiting!.complete();
    await expectLater(future, throwsA(isA<SessionChangedException>()));
    expect(refreshed, 0);
    expect(repo.writes.length, 1);
  });
  test('用户、服务器、恢复隔离，旧页面不能提交', () async {
    final row = await prepare();
    final remote = await store.compare(row);
    client.user = 8;
    final other = create();
    await other.open();
    expect(other.rows, isEmpty);
    client.user = 7;
    final base = client.dio.options.baseUrl;
    client.dio.options.baseUrl = 'https://other.invalid';
    final server = create();
    await server.open();
    expect(server.rows, isEmpty);
    client.dio.options.baseUrl = base;
    await recordLedgerRevision(
      const FlutterSecureStorage(),
      ledgerOwner(client, 7),
      '12345678-1234-4567-8123-123456789abc',
    );
    await expectLater(
      store.submit(row, remote),
      throwsA(isA<SessionChangedException>()),
    );
    final restored = create();
    await restored.open();
    expect(restored.rows, isEmpty);
    expect(repo.writes, isEmpty);
  });
  test('单笔移除不影响其它待核对修改，旧行不能重用', () async {
    await store.open();
    await store.retain([
      item(),
      item({'id': 'income', 'type': 'income'}),
    ]);
    await store.edit(store.rows.last, edit);
    final row = store.rows.first;
    await store.remove(row);
    await expectLater(store.edit(row, edit), throwsStateError);
    await store.open();
    expect(store.rows.single.local, edit);
    expect(store.rows.single.original.type, TransactionType.income);
    expect(repo.writes, isEmpty);
  });
  test('重新验证身份不符时不发起写入', () async {
    final row = await prepare();
    final server = await store.compare(row);
    client.user = 8;
    await expectLater(
      store.submit(row, server),
      throwsA(isA<SessionChangedException>()),
    );
    expect(repo.writes, isEmpty);
  });
  test('损坏与过期副本不能覆盖', () async {
    await prepare();
    final stale = create();
    await stale.open();
    await store.edit(store.rows.single, store.rows.single.before);
    await expectLater(stale.clear(), throwsStateError);
    const disk = FlutterSecureStorage();
    final key = (await disk.readAll()).keys.single;
    await disk.write(key: key, value: '{');
    await expectLater(store.open(), throwsFormatException);
    expect(store.rows, isEmpty);
    await expectLater(store.clear(), throwsStateError);
    expect(await disk.read(key: key), '{');
    await disk.write(key: key, value: 'changed');
    await expectLater(store.clearDamaged(), throwsStateError);
    await expectLater(store.open(), throwsFormatException);
    await store.clearDamaged();
    expect(await disk.read(key: key), isNull);
  });
  testWidgets('离线查账在本机按金额、账户、收支和修改前后备注搜索', (tester) async {
    // Create the session's pending mutation future in the widget test zone.
    client = _Client();
    store = create();
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await store.open();
    await store.retain([
      item(),
      item({'id': 'income', 'type': 'income'}),
    ]);
    await store.edit(store.rows.first, (amount: '18.05', remark: '早餐'));
    final reads = repo.reads;
    client.offline = repo.noRead = true;
    await tester.pumpWidget(
      ProviderScope(
        overrides: [offlineReviewProvider.overrideWithValue(store)],
        child: MaterialApp(
          home: OfflineReviewPage(store: store, items: const []),
        ),
      ),
    );
    await tester.pumpAndSettle();
    for (final term in ['现金', '收入', '18.05', '早餐', '餐费', '找不到']) {
      await tester.enterText(find.byType(TextField), term);
      await tester.pumpAndSettle();
      if (term == '找不到') {
        expect(find.text('没有匹配的离线明细'), findsOneWidget);
        expect(find.byType(ListTile), findsNothing);
      } else {
        expect(
          find.byType(ListTile),
          findsNWidgets(['现金', '餐费'].contains(term) ? 2 : 1),
        );
      }
    }
    await tester.tap(find.byTooltip('清除搜索'));
    await tester.pumpAndSettle();
    expect(find.byType(ListTile), findsNWidgets(2));
    expect(repo.reads, reads);
    expect(repo.writes, isEmpty);
    expect(tester.takeException(), isNull);
  });

  testWidgets('320 暗色大字断网编辑后手动核对', (tester) async {
    client = _Client();
    store = create();
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [offlineReviewProvider.overrideWithValue(store)],
        child: MaterialApp(
          theme: ThemeData.dark(),
          home: MediaQuery(
            data: const MediaQueryData(textScaler: TextScaler.linear(1.6)),
            child: OfflineReviewPage(store: store, items: [item()]),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    Future<void> tap(Finder f) async {
      await tester.ensureVisible(f);
      await tester.pumpAndSettle();
      await tester.tap(f);
      await tester.pumpAndSettle();
    }

    await tap(find.text('保留当前明细'));
    client.offline = true;
    await tap(find.byType(ListTile));
    await tester.enterText(find.byType(TextField).first, '0.29');
    await tester.enterText(find.byType(TextField).last, '夜宵');
    await tester.pumpAndSettle();
    await tap(find.byType(BackButton));
    expect(find.text('本次修改还未保存。'), findsOneWidget);
    await tap(find.text('继续编辑'));
    await tap(find.text('仅保存到本机'));
    await tap(find.byType(ListTile));
    expect(repo.writes, isEmpty);
    client.offline = false;
    await tap(find.text('联网核对'));
    expect(repo.writes, isEmpty);
    await tap(find.text('放弃本机修改，采用线上记录'));
    expect(find.text('放弃本机修改？'), findsOneWidget);
    await tap(find.text('取消'));
    expect(store.rows.single.local.amount, '0.29');
    expect(repo.writes, isEmpty);
    await tap(find.text('确认提交这一笔'));
    expect(repo.writes.single['remark'], '夜宵');
    expect(tester.takeException(), isNull);
  });
}
