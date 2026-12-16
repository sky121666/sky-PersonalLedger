import 'dart:async';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:personal_ledger/core/network/api_session.dart';
import 'package:dio/dio.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/storage/pending_write_store.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/accounts/application/account_adjustment_controller.dart';
import 'package:personal_ledger/features/accounts/data/account_adjustment.dart';
import 'package:personal_ledger/features/accounts/data/account.dart';
import 'package:personal_ledger/features/accounts/presentation/account_adjustment_sheet.dart';

void main() {
  final account = Account.fromJson({
    'id': 'wallet',
    'name': '钱包',
    'type': 'cash',
    'current_balance': 1.23,
  });
  test('使用账户路径和十进制金额，响应缺失或不匹配不能判为成功', () async {
    final client = _Client();
    final request = AccountAdjustment(
      accountId: 'wallet',
      before: 123,
      after: 0,
      reason: '清点',
    );
    await expectLater(request.send(client), throwsA(isA<ApiException>()));
    final first = client.body;
    expect(client.target, '/accounts/wallet/adjustments');
    expect(first, {
      'expected_balance': 1.23,
      'actual_balance': 0,
      'reason': '清点',
      'request_id': request.requestId,
    });
    client.result = {
      'account_id': 'wallet',
      'balance_before': 1.23,
      'balance_after': 0,
      'difference': 1.23,
      'log_id': 'receipt',
    };
    await expectLater(request.send(client), throwsA(isA<ApiException>()));
    client.result!['difference'] = -1.23;
    await request.send(client);
    expect(client.body, first);
  });
  test('仅允许普通资产，金额必须为整分', () {
    expect(canAdjustBalance(account), isTrue);
    for (final type in [
      'credit',
      'receivable',
      'payable',
      'mortgage',
      'loan',
      'unknown',
    ]) {
      expect(
        canAdjustBalance(Account.fromJson({'id': 'wallet', 'type': type})),
        isFalse,
      );
    }
    expect(
      canAdjustBalance(
        Account.fromJson({
          'id': 'wallet',
          'type': 'cash',
          'debt_tracking_mode': 'managed',
        }),
      ),
      isFalse,
    );
    expect(
      canAdjustBalance(
        Account.fromJson({'id': 'wallet', 'type': 'cash', 'is_archived': true}),
      ),
      isFalse,
    );
    for (final input in ['', '1e2', '1.201', '90071992547409.92']) {
      expect(adjustmentCents(input), isNull);
    }
    expect(adjustmentCents('0'), 0);
    expect(adjustmentCents('-0.09'), -9);
  });
  test('并发、账本切换和迟到响应隔离', () async {
    final container = ProviderContainer();
    addTearDown(container.dispose);
    final provider = adjustmentControllerProvider('wallet');
    final first = container.read(provider);
    container.read(ledgerDataRevisionProvider.notifier).bump();
    expect(container.read(provider), isNot(same(first)));
    expect(first.disposed, isTrue);
    final pending = Completer<void>();
    int refreshed = 0;
    final store = MemoryPendingWriteStore();
    final started = Completer<void>();
    final controller = AdjustmentController(
      'wallet',
      (_) {
        started.complete();
        return pending.future;
      },
      () => refreshed++,
      store: store,
    );
    final request = AccountAdjustment(
      accountId: 'wallet',
      before: 123,
      after: 0,
      reason: '清点',
    );
    final attempt = controller.submit(request);
    await expectLater(
      controller.submit(request),
      throwsA(isA<SessionChangedException>()),
    );
    await started.future;
    controller.disposed = true;
    pending.complete();
    await expectLater(attempt, throwsA(isA<SessionChangedException>()));
    expect(store.record, request.encode(1));
    expect(refreshed, 0);
  });
  AccountAdjustment adjustment() => AccountAdjustment(
    accountId: 'wallet',
    before: 123,
    after: -9,
    reason: '盘点零钱',
  );
  final storageFailure = throwsA(isA<PendingWriteException>());

  test('安全存储按账户和身份隔离，离线冷启动无法验明身份时阻止恢复，重新联网不自动发送', () async {
    FlutterSecureStorage.setMockInitialValues({});
    ProviderContainer open(_Client client) {
      final container = ProviderContainer(
        overrides: [ledgerApiClientProvider.overrideWithValue(client)],
      );
      addTearDown(container.dispose);
      return container;
    }

    final request = adjustment();
    final provider = adjustmentControllerProvider('wallet');
    final original = open(_Client());
    await expectLater(
      original.read(provider).submit(request),
      throwsA(isA<ApiException>()),
    );
    expect(
      await original
          .read(pendingWriteStoreProvider('adjustment:wallet'))
          .read(),
      request.encode(1),
    );
    final otherAccount = original.read(adjustmentControllerProvider('other'));
    await otherAccount.restore();
    expect(otherAccount.pending, isNull);
    final otherOwner = open(_Client()..owner = 2).read(provider);
    await otherOwner.restore();
    expect(otherOwner.pending, isNull);
    final client = _Client()..offline = true;
    final restarted = open(client).read(provider);
    await expectLater(restarted.restore(), storageFailure);
    expect(restarted.pending, isNull);
    client.offline = false;
    await restarted.restore();
    expect(restarted.pending!.encode(1), request.encode(1));
    expect(client.body, isNull);
    client.session.invalidate();
    await expectLater(
      restarted.submit(restarted.pending!),
      throwsA(isA<SessionChangedException>()),
    );
    expect(client.body, isNull);
  });
  test('写失败或回读不一致时不发送，不覆盖已有或损坏的记录', () async {
    final request = adjustment();
    for (final store in [
      _FaultStore()..failWrite = true,
      _FaultStore()..wrongReadback = true,
      MemoryPendingWriteStore(adjustment().encode(1)),
    ]) {
      final controller = AdjustmentController(
        'wallet',
        (_) async => fail('不应发送'),
        () => fail('不应刷新'),
        store: store,
      );
      final previous = store.record;
      await expectLater(controller.submit(request), storageFailure);
      if (previous != null) expect(store.record, previous);
    }
    for (final change in <PendingWriteRecord>[
      {'version': 2},
      {'account_id': 'other'},
      {'request_id': 'broken'},
      {'attempt': 0},
      {'before_cents': 123.0},
      {'after_cents': 123},
      {'reason': ' '},
      {'reason': 'x' * 501},
      {'extra': 1},
    ]) {
      final data = {...request.encode(1), ...change};
      final store = MemoryPendingWriteStore(data);
      final controller = AdjustmentController(
        'wallet',
        (_) async => fail('不应发送'),
        () {},
        store: store,
      );
      await expectLater(controller.restore(), storageFailure);
      await expectLater(controller.submit(request), storageFailure);
      expect(store.record, data);
    }
  });

  test('确认和拒绝后清理失败，重开仅清理，保留真实结果', () async {
    for (final reject in [false, true]) {
      final store = _FaultStore()..failClear = true;
      final request = adjustment();
      const stale = ApiException(message: '余额变化', statusCode: 409, code: 40900);
      var calls = 0;
      final controller = AdjustmentController(
        'wallet',
        (_) async {
          calls++;
          if (reject) throw stale;
        },
        () {},
        store: store,
      );
      await expectLater(controller.submit(request), storageFailure);
      expect(store.record, request.encode(1));
      await controller.restore();
      expect(controller.cleanupOnly, isTrue);
      expect(controller.rejected, reject);
      store.failClear = false;
      final cleanup = controller.submit(controller.pending!);
      if (reject) {
        await expectLater(cleanup, throwsA(same(stale)));
      } else {
        await cleanup;
      }
      expect(calls, 1);
      expect(store.record, isNull);
      expect(controller.pending, isNull);
    }
  });

  test('首次明确拒绝可修改，未知结果后重试遭拒仍保留原请求', () async {
    const invalid = ApiException(message: '无效', statusCode: 422, code: 42200);
    for (final retry in [false, true]) {
      final request = adjustment();
      final store = MemoryPendingWriteStore(retry ? request.encode(1) : null);
      final controller = AdjustmentController(
        'wallet',
        (_) async => throw invalid,
        () {},
        store: store,
      );
      await controller.restore();
      await expectLater(
        controller.submit(controller.pending ?? request),
        throwsA(same(invalid)),
      );
      expect(store.record, retry ? request.encode(2) : null);
      if (retry) {
        await expectLater(
          controller.finishReview(adjustment()),
          throwsA(isA<PendingWriteException>()),
        );
        await controller.finishReview(controller.pending!);
        expect(store.record, isNull);
      }
    }
  });

  test('迟到回执不能清理已更新的尝试，跨控制器并发不能重复发送', () async {
    final store = MemoryPendingWriteStore();
    final request = adjustment();
    final gate = Completer<void>(), started = Completer<void>();
    final first = AdjustmentController(
      'wallet',
      (_) async {
        started.complete();
        await gate.future;
      },
      () {},
      store: store,
    );
    final second = AdjustmentController(
      'wallet',
      (_) async => fail('重复发送'),
      () {},
      store: store,
    );
    final sending = first.submit(request);
    await started.future;
    await second.restore();
    await expectLater(
      second.submit(second.pending!),
      throwsA(isA<SessionChangedException>()),
    );
    await store.write(request.encode(2));
    gate.complete();
    await expectLater(sending, storageFailure);
    expect(store.record, request.encode(2));
  });

  testWidgets('离线后重启，余额已校准，窄屏只读核对原请求后手动重放', (tester) async {
    tester.view.physicalSize = const Size(320, 520);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final store = MemoryPendingWriteStore();
    final request = adjustment();
    final first = AdjustmentController(
      'wallet',
      (r) async {
        expect(store.record, r.encode(1));
        throw TimeoutException('offline');
      },
      () {},
      store: store,
    );
    await expectLater(first.submit(request), throwsA(isA<TimeoutException>()));
    first.disposed = true;
    final disk = MemoryPendingWriteStore(store.record);
    final sent = <AccountAdjustment>[];
    final restarted = AdjustmentController(
      'wallet',
      (r) async {
        expect(disk.record, request.encode(2));
        sent.add(r);
      },
      () {},
      store: disk,
    );
    final updated = Account.fromJson({
      'id': 'wallet',
      'name': '钱包',
      'type': 'cash',
      'current_balance': -0.09,
    });
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          adjustmentControllerProvider('wallet').overrideWithValue(restarted),
        ],
        child: MaterialApp(
          theme: ThemeData.dark(),
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => showAccountAdjustment(context, updated),
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    expect(sent, isEmpty);
    expect(find.byType(TextField), findsNothing);
    expect(find.text('原账面余额　¥1.23'), findsOneWidget);
    expect(find.text('实际余额　¥-0.09'), findsOneWidget);
    expect(find.text('校准原因　盘点零钱'), findsOneWidget);
    expect(find.text('请求编号　${request.requestId}'), findsOneWidget);
    await tester.ensureVisible(find.text('重试原请求'));
    await tester.tap(find.text('重试原请求'));
    await tester.pumpAndSettle();
    expect(sent.single.encode(1), request.encode(1));
    expect(disk.record, isNull);
    expect(tester.takeException(), isNull);
  });

  testWidgets('窄屏大字预览，二次确认，关闭重开后以同一请求重试', (tester) async {
    tester.view.physicalSize = const Size(320, 620);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final sent = <AccountAdjustment>[];
    int refreshed = 0;
    final controller = AdjustmentController(
      'wallet',
      (request) async {
        sent.add(request);
        if (sent.length == 1) throw TimeoutException('missing response');
      },
      () => refreshed++,
      store: MemoryPendingWriteStore(),
    );
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          adjustmentControllerProvider('wallet').overrideWithValue(controller),
        ],
        child: MaterialApp(
          theme: ThemeData.dark(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: const TextScaler.linear(1.7)),
            child: child!,
          ),
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => showAccountAdjustment(context, account),
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      ),
    );
    Future<void> tap(String label) async {
      final finder = find.text(label);
      await tester.ensureVisible(finder);
      await tester.pumpAndSettle();
      await tester.tap(finder);
      await tester.pumpAndSettle();
    }

    await tap('打开');
    await tester.enterText(find.byType(TextField).first, '0');
    await tester.enterText(find.byType(TextField).last, '清点');
    await tester.pumpAndSettle();
    expect(find.text('差额　-1.23 元'), findsOneWidget);
    await tap('核对差额');
    expect(sent, isEmpty);
    await tap('确认校准');
    expect(sent.single.after, 0);
    await tap('关闭');
    await tap('打开');
    await tap('重试原请求');
    expect(sent.length, 2);
    expect(sent.last, same(sent.first));
    expect(refreshed, 2);
    expect(controller.pending, isNull);
    expect(tester.takeException(), isNull);
  });
}

class _Client implements ApiClient {
  int owner = 1;
  bool offline = false;
  @override
  final dio = Dio(BaseOptions(baseUrl: 'https://example.invalid/api/v1'));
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
    if (offline) throw TimeoutException('offline');
    return fromJsonT!({'id': owner});
  }

  String? target;
  Object? body;
  Map<String, dynamic>? result;
  @override
  Future<T?> post<T>(
    String path, {
    Object? data,
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object? json)? fromJsonT,
  }) async {
    target = path;
    body = data;
    return result == null ? null : fromJsonT!(result);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FaultStore extends MemoryPendingWriteStore {
  bool failWrite = false, wrongReadback = false, failClear = false;
  @override
  Future<void> write(PendingWriteRecord record) async {
    if (failWrite) throw const PendingWriteException();
    await super.write(record);
  }

  @override
  Future<PendingWriteRecord?> read() async {
    final data = await super.read();
    if (data != null && wrongReadback) return {...data, 'after_cents': 22};
    return data;
  }

  @override
  Future<void> clear(String requestId) async {
    if (failClear) throw const PendingWriteException();
    await super.clear(requestId);
  }
}
