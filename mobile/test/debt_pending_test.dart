import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/storage/pending_write_store.dart';
import 'package:personal_ledger/features/debt/application/debt_controller.dart';
import 'package:personal_ledger/features/debt/data/debt_models.dart';
import 'package:personal_ledger/features/debt/data/debt_money.dart';
import 'package:personal_ledger/features/debt/data/debt_repository.dart';

DebtWorkspaceController _debt(
  DebtRepository repository,
  PendingWriteStore store,
) {
  return ProviderContainer.test(
    overrides: [
      debtRepositoryProvider.overrideWithValue(repository),
      pendingWriteStoreProvider('debt').overrideWithValue(store),
    ],
  ).read(debtWorkspaceProvider.notifier);
}

void main() {
  group('DebtWorkspaceController 跨进程待确认', () {
    test('五类命令的待确认记录可按原目标与原内容重建', () {
      final commands = <DebtCommand>[
        DebtPlanCommand(
          name: '装修分期',
          scope: 'account',
          accountId: 'acc-1',
          originalCents: 100000,
          openingCents: 80000,
          bookedCents: 1050,
          estimatedCents: 5000,
        ),
        DebtPaymentCommand(
          amountCents: 10000,
          sourceKind: 'account',
          sourceAccountId: 'acc-2',
          accountId: 'acc-1',
          allocations: const [
            DebtPaymentPartInput(
              planId: 'plan-1',
              principalCents: 6000,
              bookedInterestCents: 1000,
            ),
          ],
          unplannedCents: 2000,
          unappliedCents: 1000,
          occurredAt: DateTime.utc(2026, 1, 2),
        ),
        DebtAllocationCommand(
          operationId: 'op-1',
          allocations: const [
            DebtPaymentPartInput(
              planId: 'plan-1',
              principalCents: 4000,
              bookedInterestCents: 0,
            ),
          ],
          unplannedCents: 0,
          replaceOperationId: 'op-0',
        ),
        DebtInterestCommand(
          planId: 'plan-1',
          amountCents: 500,
          occurredAt: DateTime.utc(2026, 1, 3),
        ),
        const DebtReversalCommand('op-1'),
      ];

      for (final command in commands) {
        final record = encodePendingDebt(
          PendingDebtCommand(command: command, key: 'key-1', attempt: 2),
        );
        expect(record['request_id'], 'key-1');
        final decoded = decodePendingDebt(record);
        expect(decoded.key, 'key-1');
        expect(decoded.attempt, 2);
        expect(decoded.command.kind, command.kind);
        expect(decoded.command.target, command.target);
        expect(decoded.command.toJson(), command.toJson());
      }
    });

    test('先可靠保存含幂等键的记录，再首次发送', () async {
      final store = _FakeStore();
      final repo = _FakeDebtRepository();
      final controller = _debt(repo, store);
      await controller.load();

      Map<String, dynamic>? atSend;
      repo.onSend = (key) {
        atSend = Map<String, dynamic>.from(store.record ?? const {});
        expect(store.record, isNotNull);
        expect(store.record!['request_id'], key);
      };

      final ok = await controller.execute(
        DebtInterestCommand(planId: 'plan-1', amountCents: 500),
      );

      expect(ok, isTrue);
      expect(atSend, isNotNull);
      expect(atSend!['request_id'], repo.attempts.single);
      expect(store.record, isNull, reason: '确认成功后应清理记录');
    });

    test('重开应用只恢复待确认，不自动发送；手动确认沿用原请求与幂等键', () async {
      final store = _FakeStore();
      final repo = _FakeDebtRepository()..failuresRemaining = 1;
      final first = _debt(repo, store);
      await first.load();

      final command = DebtInterestCommand(planId: 'plan-1', amountCents: 700);
      expect(await first.execute(command), isFalse);
      expect(first.state.pending, isNotNull);
      expect(store.record, isNotNull);
      final key = repo.attempts.single;

      // 模拟进程重开：新控制器共享同一持久化存储。
      final second = _debt(repo, store);
      await second.start();

      expect(repo.attempts, hasLength(1), reason: '恢复后不得自动重发');
      expect(second.state.pending, isNotNull);
      expect(second.state.pending!.restored, isTrue);
      expect(second.state.pending!.key, key);
      expect(second.state.canWrite, isFalse);

      expect(await second.retryPending(), isTrue);

      expect(repo.attempts, hasLength(2));
      expect(repo.attempts.last, key);
      expect(repo.sent, hasLength(1));
      expect(repo.sent.single.key, key);
      final resent = repo.sent.single.command as DebtInterestCommand;
      expect(resent.planId, command.planId);
      expect(resent.amountCents, command.amountCents);
      expect(second.state.pending, isNull);
      expect(store.record, isNull);
    });

    test('断线后重开再遭拒绝也保留原交易，重试前先存下次数', () async {
      final store = MemoryPendingWriteStore();
      final repo = _FakeDebtRepository()..failuresRemaining = 1;
      final first = _debt(repo, store);
      await first.start();
      final command = DebtInterestCommand(planId: 'plan-1', amountCents: 700);
      final sending = first.execute(command);
      expect(await first.execute(command), isFalse);
      expect(await sending, isFalse);
      expect(store.record!['attempt'], 1);
      final next = _debt(repo, store);
      await next.start();
      repo.nextError = const ApiException(statusCode: 403, message: '权限已变更');
      expect(await next.retryPending(), isFalse);
      expect(store.record!['attempt'], 2);
      expect(next.state.canWrite, isFalse);
      expect(await next.retryPending(), isTrue);
      expect(repo.attempts, hasLength(3));
      expect(repo.attempts.toSet(), hasLength(1));
      expect(store.record, isNull);
    });

    test('重试前记录被替换或写入失败，均不得再发出交易', () async {
      final store = _FakeStore();
      final repo = _FakeDebtRepository()..failuresRemaining = 1;
      final controller = _debt(repo, store);
      await controller.start();
      await controller.execute(
        DebtInterestCommand(planId: 'a', amountCents: 100),
      );
      store.failWrite = true;
      expect(await controller.retryPending(), isFalse);
      expect(controller.state.storageBlocked, isTrue);
      store.failWrite = false;
      await controller.restorePending();
      store.record!['request_id'] = 'different';
      expect(await controller.retryPending(), isFalse);
      expect(repo.attempts, hasLength(1));
      expect(store.record!['request_id'], 'different');
    });

    test('初次明确拒绝清除记录并允许新操作，网络不明保留记录', () async {
      final store = _FakeStore();
      final repo = _FakeDebtRepository()
        ..nextError = const ApiException(message: '参数无效', statusCode: 400);
      final controller = _debt(repo, store);
      await controller.load();

      expect(
        await controller.execute(
          DebtInterestCommand(planId: 'plan-1', amountCents: 100),
        ),
        isFalse,
      );
      expect(controller.state.pending, isNull);
      expect(controller.state.storageBlocked, isFalse);
      expect(store.record, isNull);
      expect(controller.state.canWrite, isTrue);

      repo.nextError = const ApiException(
        message: '网络中断，结果未确认',
        statusCode: 500,
      );
      expect(
        await controller.execute(
          DebtInterestCommand(planId: 'plan-1', amountCents: 100),
        ),
        isFalse,
      );
      expect(controller.state.pending, isNotNull);
      expect(store.record, isNotNull);
      expect(controller.state.canWrite, isFalse);
    });

    test('保存失败绝不发送并暂停写入，重新读取可恢复', () async {
      final store = _FakeStore()..failWrite = true;
      final repo = _FakeDebtRepository();
      final controller = _debt(repo, store);
      await controller.load();

      expect(
        await controller.execute(
          DebtInterestCommand(planId: 'plan-1', amountCents: 100),
        ),
        isFalse,
      );
      expect(repo.attempts, isEmpty, reason: '未可靠保存前不得发送');
      expect(controller.state.pending, isNull);
      expect(controller.state.storageBlocked, isTrue);
      expect(controller.state.canWrite, isFalse);

      store.failWrite = false;
      await controller.restorePending();
      expect(controller.state.storageBlocked, isFalse);
      expect(store.record, isNull);
    });

    test('损坏记录阻断新写入但保留只读加载，手动重新读取可恢复', () async {
      final store = _FakeStore()..corrupt = true;
      final repo = _FakeDebtRepository();
      final controller = _debt(repo, store);
      await controller.start();

      expect(controller.state.storageBlocked, isTrue);
      expect(controller.state.pending, isNull);
      expect(controller.state.loaded, isTrue, reason: '读取页仍可用');
      expect(repo.attempts, isEmpty);

      store.corrupt = false;
      store.record = null;
      await controller.restorePending();
      expect(controller.state.storageBlocked, isFalse);
    });

    test('读取失败暂停写入，读取页仍可加载', () async {
      final store = _FakeStore()..failRead = true;
      final controller = _debt(_FakeDebtRepository(), store);
      await controller.start();

      expect(controller.state.storageBlocked, isTrue);
      expect(controller.state.loaded, isTrue);

      store.failRead = false;
      await controller.restorePending();
      expect(controller.state.storageBlocked, isFalse);
    });

    test('已确认但清理失败时保留记录，再次核对后安全清理', () async {
      final store = _FakeStore()..clearFailures = 1;
      final repo = _FakeDebtRepository();
      final controller = _debt(repo, store);
      await controller.load();

      final ok = await controller.execute(
        DebtInterestCommand(planId: 'plan-1', amountCents: 300),
      );

      expect(ok, isTrue);
      expect(repo.sent, hasLength(1));
      expect(controller.state.pending, isNotNull);
      expect(controller.state.pending!.confirmed, isTrue);
      expect(store.record, isNotNull);
      final key = repo.attempts.single;

      expect(await controller.retryPending(), isTrue);
      expect(repo.attempts, hasLength(2));
      expect(repo.attempts.last, key);
      expect(controller.state.pending, isNull);
      expect(store.record, isNull);
    });

    test('不同会话的存储互不可见，切换后不重发旧请求', () async {
      final oldStore = _FakeStore();
      final oldRepo = _FakeDebtRepository()..failuresRemaining = 1;
      final old = _debt(oldRepo, oldStore);
      await old.load();
      await old.execute(
        DebtInterestCommand(planId: 'plan-1', amountCents: 100),
      );
      expect(oldStore.record, isNotNull);

      final newRepo = _FakeDebtRepository();
      final next = _debt(newRepo, _FakeStore());
      await next.start();

      expect(next.state.pending, isNull);
      expect(newRepo.attempts, isEmpty);
    });
  });
}

class _FakeStore implements PendingWriteStore {
  Map<String, dynamic>? record;
  bool failRead = false;
  bool failWrite = false;
  bool corrupt = false;
  int clearFailures = 0;

  @override
  Future<Map<String, dynamic>?> read() async {
    if (failRead) {
      throw Exception('read failed');
    }
    if (corrupt) {
      return {'request_id': '', 'record_version': 1};
    }
    return record;
  }

  @override
  Future<void> write(Map<String, dynamic> value) async {
    if (failWrite) {
      throw Exception('write failed');
    }
    if (value['request_id'] is! String ||
        (value['request_id'] as String).isEmpty) {
      throw Exception('missing request_id');
    }
    record = Map<String, dynamic>.from(value);
  }

  @override
  Future<void> clear(String requestId) async {
    if (clearFailures > 0) {
      clearFailures -= 1;
      throw Exception('clear failed');
    }
    if (record?['request_id'] == requestId) {
      record = null;
    }
  }
}

class _Sent {
  const _Sent(this.command, this.key);

  final DebtCommand command;
  final String key;
}

class _FakeDebtRepository implements DebtRepository {
  static const _capabilities = DebtCapabilities(
    contractVersion: 1,
    multiplePlans: true,
    explicitAllocation: true,
    reversal: true,
    managedAccounts: 'new_accounts_only',
    externalCashInterest: false,
    operationHistory: true,
  );

  final sent = <_Sent>[];
  final attempts = <String>[];
  int failuresRemaining = 0;
  Object? nextError;
  void Function(String key)? onSend;

  @override
  Future<DebtCapabilities> capabilities() async => _capabilities;

  @override
  Future<List<DebtAccount>> accounts() async => const [];

  @override
  Future<List<DebtPlan>> plans({String accountId = ''}) async => const [];

  @override
  Future<List<DebtOperation>> operations({
    String accountId = '',
    String planId = '',
    bool standaloneOnly = false,
    String before = '',
  }) async => const [];

  @override
  Future<DebtOperationDetails> operationDetails(String operationId) async {
    throw UnimplementedError();
  }

  @override
  Future<Object?> send(DebtCommand command, String idempotencyKey) async {
    attempts.add(idempotencyKey);
    onSend?.call(idempotencyKey);
    if (nextError != null) {
      final error = nextError!;
      nextError = null;
      throw error;
    }
    if (failuresRemaining > 0) {
      failuresRemaining -= 1;
      throw const ApiException(message: '网络中断，结果未确认', statusCode: 500);
    }
    sent.add(_Sent(command, idempotencyKey));
    return {'id': 'created'};
  }
}
