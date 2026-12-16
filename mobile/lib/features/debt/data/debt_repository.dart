import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/providers/core_providers.dart';
import 'debt_models.dart';
import 'debt_money.dart';

final debtRepositoryProvider = Provider<DebtRepository>((ref) {
  return DebtRepository(ref.watch(ledgerApiClientProvider));
});

/// 后端只允许新建负债账户时选用多分期。旧服务沿用普通开户。
final managedDebtCreationProvider = FutureProvider.autoDispose<bool>((
  ref,
) async {
  final caps = await ref.watch(debtRepositoryProvider).capabilities();
  return caps.supported && caps.managedAccounts == 'new_accounts_only';
});

/// 严格对齐 web `debtApi.ts` 与后端 `/debt` 合同。
class DebtRepository {
  const DebtRepository(this._apiClient);

  final ApiClient _apiClient;

  Future<DebtCapabilities> capabilities() async {
    final value = await _apiClient.get<DebtCapabilities>(
      '/debt/capabilities',
      fromJsonT: DebtCapabilities.fromJson,
    );
    if (value == null) {
      throw const FormatException('分期能力响应为空');
    }
    return value;
  }

  Future<List<DebtAccount>> accounts() async {
    final value = await _apiClient.get<List<DebtAccount>>(
      '/accounts',
      queryParameters: const {'include_archived': true},
      fromJsonT: (json) {
        if (json is! Map<String, dynamic>) {
          throw const FormatException('账户列表响应格式不正确');
        }
        final raw = json['list'];
        if (raw is! List) {
          return const <DebtAccount>[];
        }
        return raw
            .whereType<Map<String, dynamic>>()
            .map(DebtAccount.fromJson)
            .toList();
      },
    );
    return value ?? const <DebtAccount>[];
  }

  Future<List<DebtPlan>> plans({String accountId = ''}) async {
    final value = await _apiClient.get<List<DebtPlan>>(
      '/debt/plans',
      queryParameters: {if (accountId.isNotEmpty) 'account_id': accountId},
      fromJsonT: (json) {
        if (json is! List) {
          throw const FormatException('分期计划响应格式不正确');
        }
        return json
            .whereType<Map<String, dynamic>>()
            .map(DebtPlan.fromJson)
            .toList();
      },
    );
    return value ?? const <DebtPlan>[];
  }

  Future<List<DebtOperation>> operations({
    String accountId = '',
    String planId = '',
    bool standaloneOnly = false,
    String before = '',
  }) async {
    final value = await _apiClient.get<List<DebtOperation>>(
      '/debt/operations',
      queryParameters: {
        if (accountId.isNotEmpty) 'account_id': accountId,
        if (planId.isNotEmpty) 'plan_id': planId,
        if (standaloneOnly) 'standalone_only': true,
        if (before.isNotEmpty) 'before': before,
      },
      fromJsonT: (json) {
        if (json is! List) {
          throw const FormatException('分期操作响应格式不正确');
        }
        return json
            .whereType<Map<String, dynamic>>()
            .map(DebtOperation.fromJson)
            .toList();
      },
    );
    return value ?? const <DebtOperation>[];
  }

  Future<DebtOperationDetails> operationDetails(String operationId) async {
    final value = await _apiClient.get<DebtOperationDetails>(
      '/debt/operations/$operationId',
      fromJsonT: DebtOperationDetails.fromJson,
    );
    if (value == null) {
      throw const FormatException('分期凭证响应为空');
    }
    return value;
  }

  Future<Object?> send(DebtCommand command, String idempotencyKey) {
    final body = {...command.toJson(), 'idempotency_key': idempotencyKey};
    return switch (command) {
      DebtPlanCommand() => _apiClient.post<Object?>(
        '/debt/plans',
        data: body,
        fromJsonT: (json) => json,
      ),
      DebtPaymentCommand() => _apiClient.post<Object?>(
        '/debt/payments',
        data: body,
        fromJsonT: (json) => json,
      ),
      DebtAllocationCommand() => _apiClient.post<Object?>(
        '/debt/operations/${command.operationId}/allocations',
        data: body,
        fromJsonT: (json) => json,
      ),
      DebtInterestCommand() => _apiClient.post<Object?>(
        '/debt/plans/${command.planId}/interest',
        data: body,
        fromJsonT: (json) => json,
      ),
      DebtReversalCommand() => _apiClient.post<Object?>(
        '/debt/operations/${command.operationId}/reverse',
        data: body,
        fromJsonT: (json) => json,
      ),
    };
  }
}
