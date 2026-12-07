import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/reminders/application/reminder_payment_controller.dart';
import 'package:personal_ledger/features/reminders/data/reminder_repository.dart';

const original = ReminderPaymentRequest(
  amount: 1020,
  accountId: 'cash',
  principalAmount: 1000,
  interestAmount: 20,
  spendingPolicyVersion: 1,
  principalSpendingMode: 'repayment',
  interestSpendingMode: 'new_expense',
);

void main() {
  test('按分归一化拆分；一分利息及纯本金零消费都保留', () {
    final interest = ReminderPaymentRequest.newPayment(
      amount: 1000.01,
      accountId: 'cash',
      principalAmount: 1000,
      interestAmount: 0.01,
      principalSpendingMode: 'repayment',
      interestSpendingMode: 'new_expense',
    );
    expect(interest.amount, 1000.01);
    expect(interest.consumptionAmount, 0.01);
    final principal = ReminderPaymentRequest.newPayment(
      amount: 1000,
      accountId: 'cash',
      principalAmount: null,
      interestAmount: null,
      principalSpendingMode: 'repayment',
      interestSpendingMode: 'new_expense',
    );
    expect(principal.principalAmount, 1000);
    expect(principal.interestAmount, 0);
    expect(principal.consumptionAmount, 0);
    expect(
      () => ReminderPaymentRequest.newPayment(
        amount: 1000,
        accountId: 'cash',
        principalAmount: 999.99,
        interestAmount: 0.02,
        principalSpendingMode: 'repayment',
        interestSpendingMode: 'new_expense',
      ),
      throwsException,
    );
  });

  test('未知结果后参数和key冻结，即使后来4xx也不释放原请求', () async {
    final repository = _Repository();
    final container = ProviderContainer(
      overrides: [reminderRepositoryProvider.overrideWithValue(repository)],
    );
    addTearDown(container.dispose);
    final controller = container.read(
      reminderPaymentControllerProvider.notifier,
    );
    repository.error = const ApiException(message: 'response lost');
    await expectLater(controller.submit('r1', original), throwsException);
    final pending = container.read(reminderPaymentControllerProvider)['r1']!;
    expect(pending.request.idempotencyKey, matches(RegExp(r'^[a-f0-9-]{36}$')));
    repository.error = const ApiException(
      statusCode: 409,
      message: 'not confirmed',
    );
    await expectLater(
      controller.submit(
        'r1',
        const ReminderPaymentRequest(
          amount: 999,
          accountId: 'other',
          spendingPolicyVersion: 1,
          principalSpendingMode: 'on_payment',
          interestSpendingMode: 'already_recorded',
        ),
      ),
      throwsException,
    );
    expect(
      container.read(reminderPaymentControllerProvider)['r1']!.request,
      same(pending.request),
    );
    repository.error = null;
    await controller.submit('r1');
    expect(repository.calls, hasLength(3));
    expect(
      repository.calls.map((item) => item.idempotencyKey).toSet(),
      hasLength(1),
    );
    expect(
      repository.calls.every(
        (item) =>
            item.amount == 1020 &&
            item.accountId == 'cash' &&
            item.principalSpendingMode == 'repayment' &&
            item.interestSpendingMode == 'new_expense',
      ),
      isTrue,
    );
    expect(container.read(reminderPaymentControllerProvider), isEmpty);
  });

  test('第一次明确4xx拒绝可修正；408保留，旧版本请求也保持原字段', () async {
    final repository = _Repository();
    final container = ProviderContainer(
      overrides: [reminderRepositoryProvider.overrideWithValue(repository)],
    );
    addTearDown(container.dispose);
    final controller = container.read(
      reminderPaymentControllerProvider.notifier,
    );
    repository.error = const ApiException(statusCode: 400, message: 'invalid');
    await expectLater(controller.submit('r1', original), throwsException);
    expect(container.read(reminderPaymentControllerProvider), isEmpty);
    repository.error = const ApiException(statusCode: 408, message: 'timeout');
    const legacy = ReminderPaymentRequest(
      amount: 1000,
      accountId: 'cash',
      idempotencyKey: 'legacy-key',
    );
    await expectLater(controller.submit('r1', legacy), throwsException);
    repository.error = null;
    await controller.submit('r1');
    final replay = repository.calls.last;
    expect(replay.idempotencyKey, 'legacy-key');
    expect(replay.spendingPolicyVersion, 0);
    expect(replay.principalSpendingMode, isNull);
    expect(replay.interestSpendingMode, isNull);
  });

  test('进行中禁止双发，重建repository保留意图，切换账本会话隔离意图', () async {
    final repository = _Repository()..gate = Completer<void>();
    final container = ProviderContainer(
      overrides: [reminderRepositoryProvider.overrideWithValue(repository)],
    );
    addTearDown(container.dispose);
    final controller = container.read(
      reminderPaymentControllerProvider.notifier,
    );
    final first = controller.submit('r1', original);
    await expectLater(controller.submit('r1', original), throwsException);
    expect(repository.calls, hasLength(1));
    container.invalidate(reminderRepositoryProvider);
    expect(container.read(reminderPaymentControllerProvider)['r1'], isNotNull);
    container.read(ledgerSessionRevisionProvider.notifier).state++;
    expect(container.read(reminderPaymentControllerProvider), isEmpty);
    repository.gate!.complete();
    await first;
    expect(container.read(reminderPaymentControllerProvider), isEmpty);
  });
}

class _Repository implements ReminderRepository {
  final calls = <ReminderPaymentRequest>[];
  ApiException? error;
  Completer<void>? gate;

  @override
  Future<ReminderItem?> recordPayment(
    String id, {
    required double amount,
    String? accountId,
    double? principalAmount,
    double? interestAmount,
    String? idempotencyKey,
    int spendingPolicyVersion = 0,
    String? principalSpendingMode,
    String? interestSpendingMode,
  }) async {
    calls.add(
      ReminderPaymentRequest(
        amount: amount,
        accountId: accountId,
        principalAmount: principalAmount,
        interestAmount: interestAmount,
        idempotencyKey: idempotencyKey,
        spendingPolicyVersion: spendingPolicyVersion,
        principalSpendingMode: principalSpendingMode,
        interestSpendingMode: interestSpendingMode,
      ),
    );
    if (gate != null) await gate!.future;
    if (error != null) throw error!;
    return ReminderItem.fromJson({'id': id});
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
