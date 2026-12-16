import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/features/debt/data/debt_money.dart';
import 'package:personal_ledger/features/debt/data/debt_repository.dart';

void main() {
  late List<RequestOptions> requests;

  DebtRepository buildRepository() {
    requests = <RequestOptions>[];
    final client = ApiClient(serverConfigService: _UnusedConfig());
    client.dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (request, handler) {
          requests.add(request);
          handler.resolve(
            Response<Object?>(
              requestOptions: request,
              statusCode: 200,
              data: {'code': 0, 'message': 'ok', 'data': _responseFor(request)},
            ),
          );
        },
      ),
    );
    return DebtRepository(client);
  }

  test('读取合同能力、账户、计划、操作与凭证', () async {
    final repository = buildRepository();
    final capabilities = await repository.capabilities();
    final accounts = await repository.accounts();
    final plans = await repository.plans(accountId: 'acc-1');
    final operations = await repository.operations(
      accountId: 'acc-1',
      planId: 'plan-1',
      standaloneOnly: true,
      before: 'op-9',
    );
    final details = await repository.operationDetails('op-1');

    expect(capabilities.supported, isTrue);
    expect(capabilities.contractVersion, 1);
    expect(capabilities.operationHistory, isTrue);
    expect(accounts.first.debtTrackingMode, 'managed');
    expect(accounts.first.unplannedDebt, 500);
    expect(accounts.first.canWrite, isTrue);
    expect(plans.single.version, 3);
    expect(plans.single.interestBalance, 20);
    expect(operations.single.kind, 'payment');
    expect(operations.single.isPayment, isTrue);
    expect(details.unallocatedAmount, 40);
    expect(details.allocationReady, isTrue);
    expect(details.activeAllocations, isEmpty);

    expect(requests[0].path, '/debt/capabilities');
    expect(requests[1].path, '/accounts');
    expect(requests[1].queryParameters, {'include_archived': true});
    expect(requests[2].queryParameters, {'account_id': 'acc-1'});
    expect(requests[3].queryParameters, {
      'account_id': 'acc-1',
      'plan_id': 'plan-1',
      'standalone_only': true,
      'before': 'op-9',
    });
    expect(requests[4].path, '/debt/operations/op-1');
  });

  test('五种写入严格使用后端路径与幂等键', () async {
    final repository = buildRepository();
    final plan = DebtPlanCommand(
      name: '计划',
      scope: 'account',
      accountId: 'acc-1',
      originalCents: 100000,
      openingCents: 80000,
      bookedCents: 2000,
    );
    final payment = DebtPaymentCommand(
      accountId: 'acc-1',
      amountCents: 5000,
      sourceKind: 'account',
      sourceAccountId: 'acc-2',
      allocations: const [
        DebtPaymentPartInput(
          planId: 'plan-1',
          principalCents: 4000,
          bookedInterestCents: 1000,
        ),
      ],
      unplannedCents: 0,
      unappliedCents: 0,
    );
    final allocation = DebtAllocationCommand(
      operationId: 'op-1',
      allocations: const [
        DebtPaymentPartInput(
          planId: 'plan-1',
          principalCents: 4000,
          bookedInterestCents: 0,
        ),
      ],
      unplannedCents: 0,
    );
    final interest = DebtInterestCommand(planId: 'plan-1', amountCents: 1234);
    const reversal = DebtReversalCommand('op-1');

    await repository.send(plan, 'key-plan');
    await repository.send(payment, 'key-payment');
    await repository.send(allocation, 'key-allocation');
    await repository.send(interest, 'key-interest');
    await repository.send(reversal, 'key-reversal');

    expect(requests.map((request) => request.method), [
      'POST',
      'POST',
      'POST',
      'POST',
      'POST',
    ]);
    expect(requests.map((request) => request.path), [
      '/debt/plans',
      '/debt/payments',
      '/debt/operations/op-1/allocations',
      '/debt/plans/plan-1/interest',
      '/debt/operations/op-1/reverse',
    ]);
    expect(_data(requests[0])['idempotency_key'], 'key-plan');
    expect(_data(requests[0])['original_principal'], 1000.0);
    expect(_data(requests[1])['amount'], 50.0);
    expect(_data(requests[1])['allocations'], [
      {
        'plan_id': 'plan-1',
        'principal': 40.0,
        'booked_interest': 10.0,
        'cash_interest': 0.0,
      },
    ]);
    expect(_data(requests[2]), {
      'allocations': [
        {
          'plan_id': 'plan-1',
          'principal': 40.0,
          'booked_interest': 0.0,
          'cash_interest': 0.0,
        },
      ],
      'unplanned_amount': 0.0,
      'idempotency_key': 'key-allocation',
    });
    expect(_data(requests[3]), {
      'amount': 12.34,
      'idempotency_key': 'key-interest',
    });
    expect(_data(requests[4]), {'idempotency_key': 'key-reversal'});
  });

  test('缺少扩展读取字段时明确标记分配不可用', () async {
    final repository = buildRepository();
    final details = await repository.operationDetails('op-legacy');
    expect(details.unallocatedAmount, isNull);
    expect(details.activeAllocations, isNull);
    expect(details.allocationReady, isFalse);
  });
}

Map<String, dynamic> _data(RequestOptions request) {
  final value = request.data;
  if (value is Map<String, dynamic>) return value;
  return Map<String, dynamic>.from(value as Map);
}

String _path(RequestOptions request) => request.path;

Object? _responseFor(RequestOptions request) {
  final path = _path(request);
  if (path == '/debt/capabilities') {
    return {
      'contract_version': 1,
      'multiple_plans': true,
      'explicit_allocation': true,
      'reversal': true,
      'managed_accounts': 'new_accounts_only',
      'external_cash_interest': false,
      'operation_history': true,
      'reminder_spending_policy_version': 1,
    };
  }
  if (path == '/accounts') {
    return {
      'list': [
        {
          'id': 'acc-1',
          'name': '信用卡',
          'type': 'credit',
          'current_balance': 1000,
          'unplanned_debt': 500,
          'unapplied_payment': 0,
          'debt_unclassified': 0,
          'debt_tracking_mode': 'managed',
          'is_archived': false,
        },
        {
          'id': 'acc-2',
          'name': '工资卡',
          'type': 'bank_card',
          'current_balance': 2000,
          'debt_tracking_mode': 'legacy',
        },
      ],
    };
  }
  if (path == '/debt/plans' && request.method == 'GET') {
    return [
      {
        'id': 'plan-1',
        'account_id': 'acc-1',
        'name': '12 期',
        'original_principal': 1000,
        'opening_principal': 800,
        'principal_balance': 700,
        'interest_balance': 20,
        'estimated_interest': 50,
        'principal_paid': 100,
        'interest_paid': 10,
        'status': 'active',
        'version': 3,
        'created_at': '2026-01-01T00:00:00Z',
      },
    ];
  }
  if (path == '/debt/operations' && request.method == 'GET') {
    return [
      {
        'id': 'op-1',
        'kind': 'payment',
        'account_id': 'acc-1',
        'source_kind': 'account',
        'source_account_id': 'acc-2',
        'amount': 100,
        'unapplied_amount': 0,
        'unplanned_payment': 0,
        'occurred_at': '2026-01-02T00:00:00Z',
        'created_at': '2026-01-02T00:00:00Z',
      },
    ];
  }
  if (path == '/debt/operations/op-1' && request.method == 'GET') {
    return {
      'operation': {
        'id': 'op-1',
        'kind': 'payment',
        'account_id': 'acc-1',
        'source_kind': 'account',
        'amount': 100,
        'unapplied_amount': 40,
        'unplanned_payment': 0,
        'occurred_at': '2026-01-02T00:00:00Z',
        'created_at': '2026-01-02T00:00:00Z',
      },
      'allocations': [
        {
          'id': 'alloc-1',
          'plan_id': 'plan-1',
          'operation_id': 'op-1',
          'principal_paid_delta': 60,
          'interest_paid_delta': 0,
          'cash_interest': 0,
        },
      ],
      'account_effects': [],
      'transactions': [],
      'unallocated_amount': 40,
      'active_allocations': [],
    };
  }
  if (path == '/debt/operations/op-legacy' && request.method == 'GET') {
    return {
      'operation': {
        'id': 'op-legacy',
        'kind': 'payment',
        'account_id': 'acc-1',
        'source_kind': 'account',
        'amount': 100,
        'unapplied_amount': 0,
        'unplanned_payment': 0,
        'created_at': '2026-01-02T00:00:00Z',
      },
      'allocations': [],
      'account_effects': [],
      'transactions': [],
    };
  }
  return {'id': 'created'};
}

class _UnusedConfig implements ServerConfigService {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
