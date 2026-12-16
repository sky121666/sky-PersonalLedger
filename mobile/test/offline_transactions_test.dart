import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/storage/secure_storage_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/features/transactions/presentation/offline_capture_page.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/network/api_session.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';
import 'package:personal_ledger/features/transactions/application/offline_transactions.dart';
import 'package:personal_ledger/features/transactions/data/transaction_draft_store.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';
import 'package:personal_ledger/features/transactions/presentation/offline_sync_bar.dart';
import 'package:personal_ledger/features/transactions/presentation/quick_transaction_page.dart';

class _Client extends Fake implements ApiClient {
  int user = 7;
  bool offline = false;
  @override
  final dio = Dio(BaseOptions(baseUrl: 'https://ledger.invalid/'));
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

class _Repo extends Fake implements TransactionRepository {
  _Repo(this.client);
  final _Client client;
  final writes = <DraftFields>[];
  DraftFields receiptOverride = {};
  Object? failure;
  Completer<void>? wait;
  @override
  Future<List<LedgerAccount>> listAccounts() async {
    if (client.offline) throw const SocketException('offline');
    return const [LedgerAccount(id: 'a', name: '现金', type: 'cash')];
  }

  @override
  Future<List<LedgerCategory>> listCategories({String? type}) async => const [
    LedgerCategory(id: 'c', name: '餐饮', type: 'expense'),
  ];
  @override
  Future<List<LedgerTag>> listTags() async => [];
  @override
  Future<TransactionItem> create(TransactionFormData data) async {
    writes.add(data.toJson());
    await wait?.future;
    if (failure != null) throw failure!;
    if (client.offline) throw const SocketException('offline');
    return TransactionItem.fromJson({
      ...data.toJson(),
      'id': 'tx',
      'edit_version': 'v1',
      ...receiptOverride,
    });
  }
}

class _Disk extends Fake implements FlutterSecureStorage {
  bool ignoreWrites = false;
  String? raw;
  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.memberName == #write) {
      if (!ignoreWrites) raw = invocation.namedArguments[#value] as String;
      return Future<void>.value();
    }
    if (invocation.memberName == #read) return Future<String?>.value(raw);
    return super.noSuchMethod(invocation);
  }
}

DraftFields _request(TransactionType type) => {
  ...TransactionFormData(
    type: type,
    amount: 1.23,
    accountId: 'a',
    categoryId: 'c',
    toAccountId: 'b',
    transactionDate: DateTime.utc(2026),
    images: '[]',
    tags: ['b', 'a'],
  ).toJson(),
  'idempotency_key': newDraftId(),
};

Future<TransactionDraftStore> _draft(
  OfflineQueue queue,
  DraftFields body, {
  FlutterSecureStorage storage = const FlutterSecureStorage(),
}) async {
  final draft = TransactionDraftStore(
    queue.identity.client,
    null,
    identity: queue.identity,
    storage: storage,
  );
  expect(await draft.open(), isNull);
  await draft.save({'request': body, 'paths': []}, []);
  return draft;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late _Client client;
  late _Repo repo;
  late OfflineQueue queue;
  late int refreshed;
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    client = _Client();
    repo = _Repo(client);
    refreshed = 0;
    queue = OfflineQueue(OfflineIdentity(client), repo, () => refreshed++);
  });

  const config = ServerConfig(baseUrl: 'https://ledger.invalid');
  final secure = SecureStorageService();

  Future<void> warm() async {
    await secure.saveServerUrl(config.baseUrl);
    await secure.saveTokens(accessToken: 'synthetic', refreshToken: 'mock');
    client.dio.options.baseUrl = config.apiBaseUrl;
    queue.dispose();
    queue = OfflineQueue(OfflineIdentity(client), repo, () => refreshed++);
    await queue.options();
    expect(await OfflineCapture.open(client), isNotNull);
    await OfflineCapture.prepare(
      queue.identity,
      const [
        LedgerAccount(id: 'a', name: '现金', type: 'cash', currentBalance: 99),
        LedgerAccount(id: 'b', name: '储蓄', type: 'bank'),
        LedgerAccount(id: 'd', name: '停用', type: 'cash', isArchived: true),
      ],
      const [
        LedgerCategory(id: 'c', name: '餐饮', type: 'expense'),
        LedgerCategory(id: 'i', name: '工资', type: 'income'),
      ],
    );
  }

  _Client cold() {
    final other = _Client()..offline = true;
    other.dio.options.baseUrl = config.apiBaseUrl;
    other.session.invalidate();
    return other;
  }

  Future<int> add(
    OfflineCapture capture,
    String key, {
    String amount = '3.01',
  }) => capture.append(
    type: TransactionType.expense,
    amount: amount,
    account: 'a',
    destination: 'c',
    remark: '',
    date: DateTime.utc(2026),
    key: key,
  );

  test('冷启动只追加，幂等且不替换在线草稿，退出撤销缓存但保留队列', () async {
    await warm();
    final request = _request(TransactionType.income);
    final draft = await _draft(queue, request);
    final offline = cold();
    final capture = (await OfflineCapture.open(offline))!;
    expect(capture.accounts.map((a) => a.id), ['a', 'b']);
    expect(capture.accounts.first.currentBalance, 0);
    final key = newDraftId();
    expect(await Future.wait([add(capture, key), add(capture, key)]), [1, 1]);
    await expectLater(add(capture, key, amount: '4'), throwsStateError);
    expect(
      () => add(capture, newDraftId(), amount: '1.234'),
      throwsFormatException,
    );
    expect((await draft.open())!.fields['request'], request);
    expect(await (await OfflineCapture.open(cold()))!.count(), 1);
    await OfflineCapture.clear();
    await expectLater(
      add(capture, newDraftId()),
      throwsA(isA<SessionChangedException>()),
    );
    await queue.options();
    expect(await OfflineCapture.open(offline), isNull);
    await queue.sync();
    expect(queue.items.length, 1);
    expect(repo.writes, isEmpty);
  });

  test('缓存拒绝错误服务、凭据变更、失效会话和迟到写入', () async {
    await warm();
    final offline = cold();
    final capture = (await OfflineCapture.open(offline))!;
    offline.session.invalidate();
    await expectLater(capture.count(), throwsA(isA<SessionChangedException>()));
    final next = (await OfflineCapture.open(offline))!;
    offline.dio.options.baseUrl = 'https://other.invalid';
    expect(await OfflineCapture.open(offline), isNull);
    await expectLater(next.count(), throwsA(isA<SessionChangedException>()));
    offline.dio.options.baseUrl = config.apiBaseUrl;
    await secure.saveAccessToken('another');
    expect(await OfflineCapture.open(offline), isNull);
    await expectLater(
      add(next, newDraftId()),
      throwsA(isA<SessionChangedException>()),
    );
    await secure.clearTokens();
    expect(await OfflineCapture.open(offline), isNull);
    expect(queue.items, isEmpty);
  });

  testWidgets('退出立即遮住已打开的离线选项并隐藏入口', (t) async {
    await warm();
    await t.pumpWidget(
      ProviderScope(
        overrides: [apiClientProvider.overrideWithValue(cold())],
        child: const MaterialApp(home: Scaffold(body: OfflineCaptureButton())),
      ),
    );
    await t.pumpAndSettle();
    await t.tap(find.text('离线记账'));
    await t.pumpAndSettle();
    expect(find.byType(TextField), findsNWidgets(2));
    await OfflineCapture.clear();
    await t.pumpAndSettle();
    expect(find.byType(TextField), findsNothing);
    await t.pageBack();
    await t.pumpAndSettle();
    expect(find.text('离线记账'), findsNothing);
  });

  testWidgets('独立入口冷启动断网连记收支和转账，原用户逐笔核对后才补传', (t) async {
    await warm();
    queue.dispose();
    final offline = cold();
    t.view.physicalSize = const Size(320, 600);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    await t.pumpWidget(
      ProviderScope(
        overrides: [apiClientProvider.overrideWithValue(offline)],
        child: MaterialApp(
          theme: ThemeData.dark(),
          home: const Scaffold(body: OfflineCaptureButton()),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(find.byType(TextField), findsNothing);
    await t.tap(find.text('离线记账'));
    await t.pumpAndSettle();
    for (final type in TransactionType.values) {
      final chip = find.widgetWithText(ChoiceChip, type.label);
      await t.ensureVisible(chip);
      await t.tap(chip);
      await t.pumpAndSettle();
      await t.enterText(find.byType(TextField).first, '1.23');
      final save = find.text('保存到本机');
      await t.ensureVisible(save);
      await t.pumpAndSettle();
      await t.tap(save);
      await t.tap(save);
      await t.pumpAndSettle();
      expect(find.text('${type.index + 1} 笔待同步'), findsOneWidget);
    }
    await t.pageBack();
    await t.pumpAndSettle();
    expect(await secure.readAccessToken(), 'synthetic');
    expect(repo.writes, isEmpty);
    client.user = 8;
    final other = OfflineQueue(OfflineIdentity(client), repo, () {});
    await other.sync();
    expect(other.items, isEmpty);
    client.user = 7;
    final restored = OfflineQueue(OfflineIdentity(client), repo, () {});
    await restored.sync();
    expect(restored.items.length, 3);
    expect(restored.items.every(restored.needsReview), isTrue);
    expect(repo.writes, isEmpty);
    await restored.sync(approved: {restored.items.first.key});
    expect(restored.items.length, 2);
    await restored.sync(approved: restored.items.map((e) => e.key).toSet());
    expect(repo.writes.map((e) => e['type']), [
      'expense',
      'income',
      'transfer',
    ]);
    expect(repo.writes.last['to_account_id'], 'b');
    expect(restored.items, isEmpty);
  });

  test('只接受十进制正整分，拒绝附件和非普通来源', () {
    for (final text in [
      '1.001',
      '1e2',
      'NaN',
      '0',
      '-1',
      '90071992547409.92',
    ]) {
      expect(validLedgerAmount(text), isFalse);
    }
    for (final field in [
      {'images': '["x"]'},
      {'source': 'system'},
      {'expected_revision': 'v'},
    ]) {
      expect(
        () => OfflinePending(
          {..._request(TransactionType.expense), ...field},
          'x',
          false,
        ),
        throwsFormatException,
      );
    }
  });

  test('即使返回有效 ID 和版本，回执账户不符也保留原请求等待人工核对', () async {
    final body = _request(TransactionType.expense);
    await queue.enqueue(await _draft(queue, body), body);
    repo.receiptOverride = {'account_id': 'other'};
    await queue.sync();
    expect(queue.items.single.body, body);
    expect(queue.needsReview(queue.items.single), isTrue);
    await queue.sync();
    expect(repo.writes, [body]);
    repo.receiptOverride = {};
    await queue.sync(approved: {queue.items.single.key});
    expect(repo.writes, [body, body]);
    expect(queue.items, isEmpty);
  });

  test('连续三笔、未知结果、重试及并发草稿保持请求原样', () async {
    final bodies = TransactionType.values.map(_request).toList();
    await queue.options();
    client.offline = true;
    expect((await queue.options()).$1.single.id, 'a');
    for (final body in bodies) {
      final draft = await _draft(queue, body);
      await queue.enqueue(draft, body);
      await expectLater(queue.enqueue(draft, body), throwsStateError);
    }
    expect(queue.items.length, 3);
    final editor = TransactionDraftStore(
      client,
      null,
      identity: queue.identity,
    );
    expect(await editor.open(), isNull);
    await editor.save({'amount': '8'}, []);
    client.offline = false;
    repo.failure = TimeoutException('unknown');
    await Future.wait([queue.sync(), queue.sync()]);
    expect(repo.writes, [bodies.first]);
    expect(queue.items.length, 3);
    repo.failure = null;
    await queue.sync();
    expect(repo.writes, [bodies.first, ...bodies]);
    expect(queue.items, isEmpty);
    expect(refreshed, 1);
    await editor.save({'amount': '9'}, []);
    expect(
      (await TransactionDraftStore(client, null).open())!.fields['amount'],
      '9',
    );
  });

  test('未验证禁止入队，服务、用户及恢复后会话隔离', () async {
    client.offline = true;
    await expectLater(queue.options(), throwsA(isA<SocketException>()));
    final body = _request(TransactionType.income);
    await expectLater(_draft(queue, body), throwsA(isA<SocketException>()));
    client.offline = false;
    await queue.enqueue(await _draft(queue, body), body);
    for (final other in [
      _Client()..user = 8,
      _Client()..dio.options.baseUrl = 'https://other.invalid',
    ]) {
      final another = OfflineQueue(OfflineIdentity(other), repo, () {});
      await another.sync();
      expect(another.items, isEmpty);
    }
    queue.dispose();
    final restored = OfflineQueue(OfflineIdentity(client), repo, () {});
    await restored.sync();
    expect(restored.needsReview(restored.items.single), isTrue);
    expect(repo.writes, isEmpty);
    await restored.sync(approved: {restored.items.single.key});
    expect(repo.writes, [body]);
  });

  test('明确拒绝暂停自动补传，手动确认只重试原请求', () async {
    final body = _request(TransactionType.transfer);
    await queue.enqueue(await _draft(queue, body), body);
    repo.failure = const ApiException(message: 'invalid', statusCode: 422);
    await queue.sync();
    await queue.sync();
    expect(repo.writes, [body]);
    expect(queue.items.single.blocked, isTrue);
    repo.failure = null;
    await queue.sync(approved: {queue.items.single.key});
    expect(repo.writes, [body, body]);
    expect(queue.items, isEmpty);
  });

  test('写入未落盘保留原草稿和幂等键', () async {
    final disk = _Disk();
    final body = _request(TransactionType.expense);
    final draft = await _draft(queue, body, storage: disk);
    disk.ignoreWrites = true;
    await expectLater(queue.enqueue(draft, body), throwsStateError);
    expect((await draft.open())!.fields['request'], body);
    expect(await draft.pending(), isEmpty);
  });

  test('迟到响应不清队列、不发送下一笔', () async {
    for (final type in TransactionType.values) {
      final body = _request(type);
      await queue.enqueue(await _draft(queue, body), body);
    }
    repo.wait = Completer<void>();
    final sync = queue.sync();
    while (repo.writes.isEmpty) {
      await Future<void>.delayed(Duration.zero);
    }
    queue.dispose();
    repo.wait!.complete();
    await sync;
    expect(refreshed, 0);
    expect(repo.writes.length, 1);
    final restored = OfflineQueue(OfflineIdentity(client), repo, () {});
    await restored.sync();
    expect(restored.items.length, 3);
  });

  Future<void> shell(WidgetTester t) async {
    await t.pumpWidget(
      ProviderScope(
        overrides: [
          ledgerApiClientProvider.overrideWithValue(client),
          transactionRepositoryProvider.overrideWithValue(repo),
          familyMembersProvider.overrideWith((ref) async => []),
        ],
        child: MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: Column(
                children: [
                  const OfflineSyncBar(),
                  TextButton(
                    onPressed: () => Navigator.push(
                      context,
                      MaterialPageRoute<void>(
                        builder: (_) =>
                            const QuickTransactionPage(initialCategoryId: 'c'),
                      ),
                    ),
                    child: const Text('打开'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    await t.pumpAndSettle();
  }

  testWidgets('点击保存后断网，双击与手动补传共用同一请求', (t) async {
    await shell(t);
    await t.tap(find.text('打开'));
    await t.pumpAndSettle();
    await t.enterText(find.byKey(const ValueKey('transaction-amount')), '2.01');
    client.offline = true;
    final save = find.byKey(const ValueKey('transaction-save'));
    await t.tap(save);
    await t.tap(save);
    await t.pumpAndSettle();
    expect(find.text('1 笔待同步'), findsOneWidget);
    expect(repo.writes.length, 1);
    client.offline = false;
    await t.tap(find.text('重试'));
    await t.pumpAndSettle();
    expect(repo.writes.length, 2);
    expect(repo.writes.first, repo.writes.last);
    expect(find.text('1 笔待同步'), findsNothing);
  });

  testWidgets('恢复备份时撤销旧表单权限，旧队列不自动写入', (t) async {
    await shell(t);
    final container = ProviderScope.containerOf(
      t.element(find.byType(OfflineSyncBar)),
    );
    final initial = container.read(offlineTransactionsProvider);
    final old = container.read(offlineTransactionsProvider.notifier).session;
    final body = _request(TransactionType.income);
    await old.enqueue(await _draft(old, body), body);
    expect(initial.items, isEmpty);
    final pending = container.read(offlineTransactionsProvider).items;
    expect(pending, hasLength(1));
    expect(pending.clear, throwsUnsupportedError);
    expect(pending.single.body.clear, throwsUnsupportedError);
    container.read(ledgerDataRevisionProvider.notifier).bump();
    await t.pumpAndSettle();
    expect(old.identity.disposed, isTrue);
    expect(find.text('核对重试'), findsOneWidget);
    await t.pump(const Duration(minutes: 1));
    expect(repo.writes, isEmpty);
    await t.tap(find.text('核对重试'));
    await t.pumpAndSettle();
    await t.tap(find.text('确认重试'));
    await t.pumpAndSettle();
    expect(repo.writes, [body]);
  });

  testWidgets('主界面预热后断网连续记账，重连定时补传', (t) async {
    await shell(t);
    client.offline = true;
    for (final amount in ['1.23', '4.56']) {
      await t.tap(find.text('打开'));
      await t.pumpAndSettle();
      await t.enterText(
        find.byKey(const ValueKey('transaction-amount')),
        amount,
      );
      await t.tap(find.byKey(const ValueKey('transaction-save')));
      await t.pumpAndSettle();
    }
    expect(find.text('2 笔待同步'), findsOneWidget);
    expect(repo.writes, isEmpty);
    client.offline = false;
    await t.pump(const Duration(seconds: 6));
    await t.pumpAndSettle();
    expect(repo.writes.map((e) => e['amount']), [1.23, 4.56]);
    expect(find.text('2 笔待同步'), findsNothing);
  });
}
