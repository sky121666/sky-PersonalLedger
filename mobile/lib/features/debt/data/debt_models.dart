import 'debt_money.dart';

/// 后端 /debt/capabilities 的合同版本与能力声明。
class DebtCapabilities {
  const DebtCapabilities({
    required this.contractVersion,
    required this.multiplePlans,
    required this.explicitAllocation,
    required this.reversal,
    required this.managedAccounts,
    required this.externalCashInterest,
    this.operationHistory = false,
    this.reminderSpendingPolicyVersion,
    this.backupVersion,
  });

  final int contractVersion;
  final bool multiplePlans;
  final bool explicitAllocation;
  final bool reversal;
  final String managedAccounts;
  final bool externalCashInterest;
  final bool operationHistory;
  final int? reminderSpendingPolicyVersion;
  final String? backupVersion;

  /// 只有合同版本与三项写入能力全部确认时才允许发送财务操作。
  bool get supported =>
      contractVersion == 1 && multiplePlans && explicitAllocation && reversal;

  factory DebtCapabilities.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('分期能力响应格式不正确');
    }
    return DebtCapabilities(
      contractVersion: _toInt(json['contract_version']),
      multiplePlans: json['multiple_plans'] == true,
      explicitAllocation: json['explicit_allocation'] == true,
      reversal: json['reversal'] == true,
      managedAccounts: json['managed_accounts']?.toString() ?? 'unknown',
      externalCashInterest: json['external_cash_interest'] == true,
      operationHistory: json['operation_history'] == true,
      reminderSpendingPolicyVersion:
          json['reminder_spending_policy_version'] == null
          ? null
          : _toInt(json['reminder_spending_policy_version']),
      backupVersion: json['backup_version']?.toString(),
    );
  }
}

class DebtAccount {
  const DebtAccount({
    required this.id,
    required this.name,
    required this.type,
    required this.currentBalance,
    required this.unplannedDebt,
    required this.unappliedPayment,
    required this.debtUnclassified,
    required this.debtTrackingMode,
    required this.isArchived,
  });

  final String id;
  final String name;
  final String type;
  final double currentBalance;
  final double unplannedDebt;
  final double unappliedPayment;
  final double debtUnclassified;
  final String debtTrackingMode;
  final bool isArchived;

  bool get isManaged => debtTrackingMode == 'managed';
  bool get needsReview => debtCentsOf(debtUnclassified) != 0;
  bool get canWrite => isManaged && !isArchived && !needsReview;

  factory DebtAccount.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('账户响应格式不正确');
    }
    return DebtAccount(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      type: json['type']?.toString() ?? 'other',
      currentBalance: _toDouble(json['current_balance']),
      unplannedDebt: _toDouble(json['unplanned_debt']),
      unappliedPayment: _toDouble(json['unapplied_payment']),
      debtUnclassified: _toDouble(json['debt_unclassified']),
      debtTrackingMode: json['debt_tracking_mode']?.toString() ?? 'legacy',
      isArchived: json['is_archived'] == true,
    );
  }
}

class DebtPlan {
  const DebtPlan({
    required this.id,
    required this.accountId,
    required this.name,
    required this.originalPrincipal,
    required this.openingPrincipal,
    required this.principalBalance,
    required this.interestBalance,
    required this.estimatedInterest,
    required this.principalPaid,
    required this.interestPaid,
    required this.status,
    required this.version,
    required this.createdAt,
  });

  final String id;
  final String? accountId;
  final String name;
  final double originalPrincipal;
  final double openingPrincipal;
  final double principalBalance;
  final double interestBalance;
  final double? estimatedInterest;
  final double principalPaid;
  final double interestPaid;
  final String status;
  final int version;
  final DateTime? createdAt;

  bool get isCancelled => status == 'cancelled';
  bool get isCleared => status == 'cleared';
  bool get isStandalone => accountId == null;

  String get statusLabel => switch (status) {
    'active' => '还款中',
    'cleared' => '已还清',
    'cancelled' => '已取消',
    _ => status.isEmpty ? '状态未知' : status,
  };

  factory DebtPlan.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('分期计划响应格式不正确');
    }
    return DebtPlan(
      id: json['id']?.toString() ?? '',
      accountId: json['account_id']?.toString(),
      name: json['name']?.toString() ?? '',
      originalPrincipal: _toDouble(json['original_principal']),
      openingPrincipal: _toDouble(json['opening_principal']),
      principalBalance: _toDouble(json['principal_balance']),
      interestBalance: _toDouble(json['interest_balance']),
      estimatedInterest: json['estimated_interest'] == null
          ? null
          : _toDouble(json['estimated_interest']),
      principalPaid: _toDouble(json['principal_paid']),
      interestPaid: _toDouble(json['interest_paid']),
      status: json['status']?.toString() ?? '',
      version: _toInt(json['version']),
      createdAt: _toDate(json['created_at']),
    );
  }
}

class DebtOperation {
  const DebtOperation({
    required this.id,
    required this.kind,
    required this.accountId,
    required this.standalonePlanId,
    required this.sourceAccountId,
    required this.sourceKind,
    required this.amount,
    required this.unappliedAmount,
    required this.unplannedPayment,
    required this.paymentId,
    required this.reversalOf,
    required this.reversedBy,
    required this.occurredAt,
    required this.createdAt,
  });

  final String id;
  final String kind;
  final String? accountId;
  final String? standalonePlanId;
  final String? sourceAccountId;
  final String sourceKind;
  final double amount;
  final double unappliedAmount;
  final double unplannedPayment;
  final String? paymentId;
  final String? reversalOf;
  final String? reversedBy;
  final DateTime? occurredAt;
  final DateTime? createdAt;

  bool get isPayment => kind == 'payment' || kind == 'transfer_payment';
  bool get isReversed => reversedBy != null;
  bool get canReverse =>
      !isReversed && kind != 'account_open' && kind != 'reversal';

  String get kindLabel => switch (kind) {
    'account_open' => '账户期初',
    'plan_open' => '建立计划',
    'payment' => '登记付款',
    'transfer_payment' => '转账待分配',
    'allocation' => '付款分配',
    'interest_charge' => '利息入账',
    'account_change' => '账户变动',
    'reversal' => '纠错撤销',
    _ => '财务操作',
  };

  factory DebtOperation.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('分期操作响应格式不正确');
    }
    return DebtOperation(
      id: json['id']?.toString() ?? '',
      kind: json['kind']?.toString() ?? '',
      accountId: json['account_id']?.toString(),
      standalonePlanId: json['standalone_plan_id']?.toString(),
      sourceAccountId: json['source_account_id']?.toString(),
      sourceKind: json['source_kind']?.toString() ?? 'none',
      amount: _toDouble(json['amount']),
      unappliedAmount: _toDouble(json['unapplied_amount']),
      unplannedPayment: _toDouble(json['unplanned_payment']),
      paymentId: json['payment_id']?.toString(),
      reversalOf: json['reversal_of']?.toString(),
      reversedBy: json['reversed_by']?.toString(),
      occurredAt: _toDate(json['occurred_at']),
      createdAt: _toDate(json['created_at']),
    );
  }
}

class DebtAllocation {
  const DebtAllocation({
    required this.id,
    required this.planId,
    required this.operationId,
    required this.principalDelta,
    required this.interestDelta,
    required this.principalPaidDelta,
    required this.interestPaidDelta,
    required this.cashInterest,
  });

  final String id;
  final String planId;
  final String operationId;
  final double principalDelta;
  final double interestDelta;
  final double principalPaidDelta;
  final double interestPaidDelta;
  final double cashInterest;

  factory DebtAllocation.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('付款分配响应格式不正确');
    }
    return DebtAllocation(
      id: json['id']?.toString() ?? '',
      planId: json['plan_id']?.toString() ?? '',
      operationId: json['operation_id']?.toString() ?? '',
      principalDelta: _toDouble(json['principal_delta']),
      interestDelta: _toDouble(json['interest_delta']),
      principalPaidDelta: _toDouble(json['principal_paid_delta']),
      interestPaidDelta: _toDouble(json['interest_paid_delta']),
      cashInterest: _toDouble(json['cash_interest']),
    );
  }
}

class DebtAccountEffect {
  const DebtAccountEffect({
    required this.accountId,
    required this.type,
    required this.amount,
    required this.balanceBefore,
    required this.balanceAfter,
    required this.remark,
    required this.unplannedDebtDelta,
    required this.unappliedDelta,
  });

  final String accountId;
  final String type;
  final double amount;
  final double balanceBefore;
  final double balanceAfter;
  final String remark;
  final double unplannedDebtDelta;
  final double unappliedDelta;

  factory DebtAccountEffect.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('账户影响响应格式不正确');
    }
    return DebtAccountEffect(
      accountId: json['account_id']?.toString() ?? '',
      type: json['type']?.toString() ?? '',
      amount: _toDouble(json['amount']),
      balanceBefore: _toDouble(json['balance_before']),
      balanceAfter: _toDouble(json['balance_after']),
      remark: json['remark']?.toString() ?? '',
      unplannedDebtDelta: _toDouble(json['unplanned_debt_delta']),
      unappliedDelta: _toDouble(json['unapplied_delta']),
    );
  }
}

class DebtTransactionRef {
  const DebtTransactionRef({
    required this.id,
    required this.accountId,
    required this.type,
    required this.amount,
    required this.transactionDate,
    required this.remark,
  });

  final String id;
  final String accountId;
  final String type;
  final double amount;
  final DateTime? transactionDate;
  final String remark;

  factory DebtTransactionRef.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('关联流水响应格式不正确');
    }
    return DebtTransactionRef(
      id: json['id']?.toString() ?? '',
      accountId: json['account_id']?.toString() ?? '',
      type: json['type']?.toString() ?? '',
      amount: _toDouble(json['amount']),
      transactionDate: _toDate(json['transaction_date']),
      remark: json['remark']?.toString() ?? '',
    );
  }
}

class DebtOperationDetails {
  const DebtOperationDetails({
    required this.operation,
    required this.allocations,
    required this.accountEffects,
    required this.transactions,
    required this.unallocatedAmount,
    required this.activeAllocations,
  });

  final DebtOperation operation;
  final List<DebtAllocation> allocations;
  final List<DebtAccountEffect> accountEffects;
  final List<DebtTransactionRef> transactions;
  final double? unallocatedAmount;
  final List<DebtOperation>? activeAllocations;

  /// 后端须同时给出未分配额度与有效分配列表，才允许继续分配。
  bool get allocationReady =>
      unallocatedAmount != null &&
      activeAllocations != null &&
      debtCentsOf(unallocatedAmount!) >= 0;

  factory DebtOperationDetails.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('分期凭证响应格式不正确');
    }
    final rawAllocations = json['allocations'];
    final rawEffects = json['account_effects'];
    final rawTransactions = json['transactions'];
    final rawActive = json['active_allocations'];
    return DebtOperationDetails(
      operation: DebtOperation.fromJson(json['operation']),
      allocations: rawAllocations is List
          ? rawAllocations
                .whereType<Map<String, dynamic>>()
                .map(DebtAllocation.fromJson)
                .toList()
          : const [],
      accountEffects: rawEffects is List
          ? rawEffects
                .whereType<Map<String, dynamic>>()
                .map(DebtAccountEffect.fromJson)
                .toList()
          : const [],
      transactions: rawTransactions is List
          ? rawTransactions
                .whereType<Map<String, dynamic>>()
                .map(DebtTransactionRef.fromJson)
                .toList()
          : const [],
      unallocatedAmount: json['unallocated_amount'] == null
          ? null
          : _toDouble(json['unallocated_amount']),
      activeAllocations: rawActive is List
          ? rawActive
                .whereType<Map<String, dynamic>>()
                .map(DebtOperation.fromJson)
                .toList()
          : null,
    );
  }
}

class DebtBalanceSegment {
  const DebtBalanceSegment({
    required this.key,
    required this.label,
    required this.cents,
    required this.ratio,
  });

  final String key;
  final String label;
  final int cents;
  final double ratio;
}

/// 账户余额构成。累计已付是历史数据，永不进入当前欠款。
class DebtBalanceBreakdown {
  const DebtBalanceBreakdown({
    required this.balanceCents,
    required this.principalCents,
    required this.interestCents,
    required this.unplannedCents,
    required this.unappliedCents,
    required this.grossCents,
    required this.netCents,
    required this.differenceCents,
    required this.segments,
    required this.anomalies,
  });

  final int balanceCents;
  final int principalCents;
  final int interestCents;
  final int unplannedCents;
  final int unappliedCents;
  final int grossCents;
  final int netCents;
  final int differenceCents;
  final List<DebtBalanceSegment> segments;
  final List<String> anomalies;

  bool get reconciled => anomalies.isEmpty;
  bool get segmentable => anomalies.isEmpty && unappliedCents == 0;

  factory DebtBalanceBreakdown.from({
    required int balanceCents,
    required int principalCents,
    required int interestCents,
    required int unplannedCents,
    required int unappliedCents,
  }) {
    final anomalies = <String>[];
    if (principalCents < 0) anomalies.add('待还本金为负');
    if (interestCents < 0) anomalies.add('未付利息为负');
    if (unplannedCents < 0) anomalies.add('未归计划欠款为负');
    if (unappliedCents < 0) anomalies.add('未分配付款为负');

    final gross = principalCents + interestCents + unplannedCents;
    final net = gross - unappliedCents;
    final difference = balanceCents - net;
    if (difference != 0) anomalies.add('构成合计与账户欠款不一致');

    double ratio(int cents) =>
        anomalies.isEmpty && gross > 0 ? cents / gross : 0;
    final segments = [
      DebtBalanceSegment(
        key: 'principal',
        label: '待还本金',
        cents: principalCents,
        ratio: ratio(principalCents),
      ),
      DebtBalanceSegment(
        key: 'interest',
        label: '已入账未付利息',
        cents: interestCents,
        ratio: ratio(interestCents),
      ),
      DebtBalanceSegment(
        key: 'unplanned',
        label: '未归计划欠款',
        cents: unplannedCents,
        ratio: ratio(unplannedCents),
      ),
    ];
    return DebtBalanceBreakdown(
      balanceCents: balanceCents,
      principalCents: principalCents,
      interestCents: interestCents,
      unplannedCents: unplannedCents,
      unappliedCents: unappliedCents,
      grossCents: gross,
      netCents: net,
      differenceCents: difference,
      segments: segments,
      anomalies: anomalies,
    );
  }
}

int _toInt(Object? value) {
  if (value is int) return value;
  if (value is num) return value.toInt();
  return int.tryParse(value?.toString() ?? '') ?? 0;
}

double _toDouble(Object? value) {
  if (value is num) return value.toDouble();
  return double.tryParse(value?.toString() ?? '') ?? 0;
}

DateTime? _toDate(Object? value) {
  final raw = value?.toString();
  if (raw == null || raw.isEmpty) return null;
  return DateTime.tryParse(raw)?.toLocal();
}
