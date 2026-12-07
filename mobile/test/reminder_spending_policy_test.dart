import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/features/reminders/data/reminder_repository.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';

void main() {
  for (final capability in [null, 0, 2]) {
    test('未确认版本1能力时不发送新付款：$capability', () async {
      final f = fixture(capability);
      await expectLater(
        f.repository.recordPayment(
          'r1',
          amount: 1020,
          accountId: 'cash',
          principalAmount: 1000,
          interestAmount: 20,
          idempotencyKey: 'key-1',
          spendingPolicyVersion: 1,
          principalSpendingMode: 'repayment',
          interestSpendingMode: 'new_expense',
        ),
        throwsException,
      );
      expect(f.writes, isEmpty);
    });
  }

  test('能力确认后保留付款全额及显式本金利息口径和key', () async {
    final f = fixture(1);
    await f.repository.recordPayment(
      'r1',
      amount: 1020,
      accountId: 'cash',
      principalAmount: 1000,
      interestAmount: 20,
      idempotencyKey: 'key-1',
      spendingPolicyVersion: 1,
      principalSpendingMode: 'repayment',
      interestSpendingMode: 'already_recorded',
    );
    expect(f.paths, ['/debt/capabilities', '/reminders/r1/payment']);
    expect(f.writes.single, {
      'amount': 1020,
      'account_id': 'cash',
      'principal_amount': 1000,
      'interest_amount': 20,
      'idempotency_key': 'key-1',
      'spending_policy_version': 1,
      'principal_spending_mode': 'repayment',
      'interest_spending_mode': 'already_recorded',
    });
  });

  test('旧请求重试不要求新能力，也不添加新口径字段', () async {
    final f = fixture(null);
    await f.repository.recordPayment(
      'r1',
      amount: 1020,
      accountId: 'cash',
      principalAmount: 1000,
      interestAmount: 20,
      idempotencyKey: 'legacy-key',
    );
    expect(f.paths, ['/reminders/r1/payment']);
    expect(f.writes.single, {
      'amount': 1020,
      'account_id': 'cash',
      'principal_amount': 1000,
      'interest_amount': 20,
      'idempotency_key': 'legacy-key',
    });
  });

  for (final invalid in [
    (
      version: 0,
      principal: 'repayment',
      interest: 'new_expense',
      account: 'cash',
    ),
    (
      version: 2,
      principal: 'repayment',
      interest: 'new_expense',
      account: 'cash',
    ),
    (version: 1, principal: '', interest: 'new_expense', account: 'cash'),
    (version: 1, principal: 'repayment', interest: 'guess', account: 'cash'),
    (version: 1, principal: 'repayment', interest: 'new_expense', account: ''),
  ]) {
    test('无效口径在发送前拒绝：$invalid', () async {
      final f = fixture(1);
      await expectLater(
        f.repository.recordPayment(
          'r1',
          amount: 100,
          accountId: invalid.account,
          spendingPolicyVersion: invalid.version,
          principalSpendingMode: invalid.principal,
          interestSpendingMode: invalid.interest,
        ),
        throwsException,
      );
      expect(f.writes, isEmpty);
    });
  }

  test('消费值缺失与零分开，旧流水保持全额', () {
    final missing = TransactionItem.fromJson({
      'type': 'expense',
      'amount': 1020,
      'spending_policy_version': 1,
    });
    expect(missing.spendingAmount, isNull);
    final legacy = TransactionItem.fromJson({
      'type': 'expense',
      'amount': 1020,
    });
    expect(legacy.amount, 1020);
    expect(legacy.spendingAmount, isNull);
  });

  test('提醒清除默认通过PATCH显式空串，旧服务拒绝而不静默保存', () async {
    const request = ReminderFormRequest(
      name: 'loan',
      loanType: 'other',
      paymentDay: 1,
      advanceDays: 3,
      principalSpendingMode: '',
    );
    final supported = fixture(1);
    await supported.repository.updateReminder('r1', request);
    expect(supported.paths, ['/debt/capabilities', '/reminders/r1']);
    expect(supported.writes.single['principal_spending_mode'], '');
    final legacy = fixture(null);
    await expectLater(
      legacy.repository.updateReminder('r1', request),
      throwsException,
    );
    expect(legacy.writes, isEmpty);
    final saved = ReminderItem.fromJson({
      'id': 'r1',
      'principal_spending_mode': 'on_payment',
    });
    expect(
      ReminderFormRequest.fromReminder(
        saved,
      ).toJson()['principal_spending_mode'],
      'on_payment',
    );
    expect(
      ReminderFormRequest.fromReminder(
        saved,
      ).copyWith(principalSpendingMode: '').toJson()['principal_spending_mode'],
      '',
    );
  });

  test('交易解析保留零消费和真实付款，提醒只接受已保存的默认', () {
    final item = TransactionItem.fromJson({
      'id': 'tx',
      'type': 'expense',
      'amount': 1020,
      'spending_policy_version': 1,
      'spending_amount': 0,
      'principal_spending_mode': 'repayment',
      'interest_spending_mode': 'already_recorded',
    });
    expect(item.amount, 1020);
    expect(item.spendingPolicyVersion, 1);
    expect(item.spendingAmount, 0);
    expect(item.interestSpendingMode, 'already_recorded');
    expect(
      ReminderItem.fromJson({
        'account_id': 'debt',
        'principal_spending_mode': 'repayment',
      }).principalSpendingMode,
      'repayment',
    );
    expect(
      ReminderItem.fromJson({'account_id': 'debt'}).principalSpendingMode,
      isNull,
    );
  });
}

({
  ReminderRepository repository,
  List<Map<String, dynamic>> writes,
  List<String> paths,
})
fixture(int? capability) {
  final client = ApiClient(serverConfigService: _UnusedConfig());
  final writes = <Map<String, dynamic>>[];
  final paths = <String>[];
  client.dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (request, handler) {
        paths.add(request.path);
        if (request.method == 'POST' || request.method == 'PATCH') {
          writes.add(
            jsonDecode(jsonEncode(request.data)) as Map<String, dynamic>,
          );
        }
        handler.resolve(
          Response(
            requestOptions: request,
            statusCode: 200,
            data: {
              'code': 0,
              'data': request.path == '/debt/capabilities'
                  ? {
                      if (capability != null)
                        'reminder_spending_policy_version': capability,
                    }
                  : {'id': 'r1'},
            },
          ),
        );
      },
    ),
  );
  return (repository: ReminderRepository(client), writes: writes, paths: paths);
}

class _UnusedConfig implements ServerConfigService {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
