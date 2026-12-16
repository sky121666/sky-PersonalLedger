/// 金额在界面与计算中一律使用整数分，避免二进制浮点累计误差。
int debtCentsOf(num value) {
  if (!value.isFinite) {
    throw const DebtValidationException('金额无效');
  }
  return (value * 100).round();
}

int parseDebtCentsInput(String input, {String label = '金额'}) {
  final value = input.trim();
  if (value.isEmpty) {
    return 0;
  }
  if (!RegExp(r'^\d+(?:\.\d{1,2})?$').hasMatch(value)) {
    throw DebtValidationException('$label须为非负金额，最多保留两位小数');
  }
  final parts = value.split('.');
  final whole = int.tryParse(parts[0]);
  if (whole == null || whole > 90071992547409) {
    throw DebtValidationException('$label超出支持范围');
  }
  final fraction = parts.length > 1 ? parts[1].padRight(2, '0') : '00';
  final cents = whole * 100 + int.parse(fraction);
  if (cents < 0 || !_isSafeCents(cents)) {
    throw DebtValidationException('$label超出支持范围');
  }
  return cents;
}

int sumDebtCents(Iterable<int> values) {
  var total = 0;
  for (final value in values) {
    total += value;
    if (!_isSafeCents(total)) {
      throw const DebtValidationException('金额合计超出支持范围');
    }
  }
  return total;
}

double debtAmountFromCents(int cents) => cents / 100;

String formatDebtAmount(num amount) {
  final value = amount.isFinite ? amount : 0;
  final fixed = value.abs().toStringAsFixed(2);
  final parts = fixed.split('.');
  final integer = parts.first;
  final grouped = StringBuffer();
  for (var index = 0; index < integer.length; index++) {
    if (index > 0 && (integer.length - index) % 3 == 0) {
      grouped.write(',');
    }
    grouped.write(integer[index]);
  }
  return '${value < 0 ? '-' : ''}¥$grouped.${parts.last}';
}

String formatCents(int cents) => formatDebtAmount(cents / 100);

bool _isSafeCents(int value) => value >= 0 && value <= 9007199254740991;

class DebtValidationException implements Exception {
  const DebtValidationException(this.message);

  final String message;

  @override
  String toString() => message;
}

class DebtPaymentPartInput {
  const DebtPaymentPartInput({
    required this.planId,
    required this.principalCents,
    required this.bookedInterestCents,
    this.cashInterestCents = 0,
  });

  final String planId;
  final int principalCents;
  final int bookedInterestCents;
  final int cashInterestCents;

  int get totalCents =>
      principalCents + bookedInterestCents + cashInterestCents;

  Map<String, dynamic> toJson() => {
    'plan_id': planId,
    'principal': debtAmountFromCents(principalCents),
    'booked_interest': debtAmountFromCents(bookedInterestCents),
    'cash_interest': debtAmountFromCents(cashInterestCents),
  };
}

sealed class DebtCommand {
  const DebtCommand();

  String get kind;
  String get target;
  Map<String, dynamic> toJson();
}

class DebtPlanCommand extends DebtCommand {
  DebtPlanCommand({
    required this.name,
    required this.scope,
    required this.accountId,
    required this.originalCents,
    required this.openingCents,
    required this.bookedCents,
    this.estimatedCents,
  }) {
    final trimmed = name.trim();
    if (trimmed.isEmpty || trimmed.runes.length > 100) {
      throw const DebtValidationException('请输入 1 到 100 字的计划名称');
    }
    if (originalCents < 0 || openingCents < 0 || bookedCents < 0) {
      throw const DebtValidationException('本金与已入账利息不能为负');
    }
    if (openingCents > originalCents) {
      throw const DebtValidationException('开始追踪时本金不能超过原始本金');
    }
    if (scope == 'account' && (accountId == null || accountId!.isEmpty)) {
      throw const DebtValidationException('请选择可使用的多分期账户');
    }
    if (scope == 'standalone' && accountId != null && accountId!.isNotEmpty) {
      throw const DebtValidationException('独立计划不能关联账户');
    }
    if (scope != 'account' && scope != 'standalone') {
      throw const DebtValidationException('计划范围无效');
    }
  }

  final String name;
  final String scope;
  final String? accountId;
  final int originalCents;
  final int openingCents;
  final int bookedCents;
  final int? estimatedCents;

  @override
  String get kind => 'plan';

  @override
  String get target => accountId ?? 'standalone';

  @override
  Map<String, dynamic> toJson() => {
    'name': name.trim(),
    'scope': scope,
    if (accountId != null && accountId!.isNotEmpty) 'account_id': accountId,
    'original_principal': debtAmountFromCents(originalCents),
    'opening_principal': debtAmountFromCents(openingCents),
    'booked_interest': debtAmountFromCents(bookedCents),
    if (estimatedCents != null)
      'estimated_interest': debtAmountFromCents(estimatedCents!),
  };
}

class DebtPaymentCommand extends DebtCommand {
  DebtPaymentCommand({
    required this.amountCents,
    required this.sourceKind,
    required this.allocations,
    required this.unplannedCents,
    required this.unappliedCents,
    this.accountId,
    this.standalonePlanId,
    this.sourceAccountId,
    this.occurredAt,
    bool externalCashInterest = false,
  }) {
    if (amountCents <= 0) {
      throw const DebtValidationException('付款金额须大于零');
    }
    final hasAccount = accountId != null && accountId!.isNotEmpty;
    final hasStandalone =
        standalonePlanId != null && standalonePlanId!.isNotEmpty;
    if (hasAccount == hasStandalone) {
      throw const DebtValidationException('请选择一个有效付款目标');
    }
    if (sourceKind != 'account' && sourceKind != 'external') {
      throw const DebtValidationException('付款来源无效');
    }
    if (sourceKind == 'account' &&
        (sourceAccountId == null || sourceAccountId!.isEmpty)) {
      throw const DebtValidationException('请选择真实付款账户');
    }
    if (sourceKind == 'account' && hasAccount && sourceAccountId == accountId) {
      throw const DebtValidationException('不能使用同一账户给自己还款');
    }
    var total = unplannedCents + unappliedCents;
    var cash = 0;
    final seen = <String>{};
    for (final part in allocations) {
      if (part.planId.isEmpty || !seen.add(part.planId)) {
        throw const DebtValidationException('分期计划重复或缺失，请重新加载');
      }
      if (part.principalCents < 0 ||
          part.bookedInterestCents < 0 ||
          part.cashInterestCents < 0) {
        throw const DebtValidationException('分配金额不能为负');
      }
      final partTotal = part.totalCents;
      if (partTotal <= 0) {
        throw const DebtValidationException('分配金额须大于零');
      }
      total += partTotal;
      cash += part.cashInterestCents;
    }
    if (total != amountCents) {
      throw const DebtValidationException('付款金额须等于各项分配合计，请核对差额');
    }
    if (hasStandalone) {
      final target = allocations.where(
        (part) => part.planId == standalonePlanId,
      );
      if (unplannedCents != 0 ||
          unappliedCents != 0 ||
          allocations.length != 1 ||
          target.isEmpty) {
        throw const DebtValidationException('独立计划付款须全部分配到该计划');
      }
    }
    if (sourceKind == 'external' && cash > 0 && !externalCashInterest) {
      throw const DebtValidationException('外部来源不支持当次利息，请选择真实付款账户');
    }
  }

  final int amountCents;
  final String sourceKind;
  final List<DebtPaymentPartInput> allocations;
  final int unplannedCents;
  final int unappliedCents;
  final String? accountId;
  final String? standalonePlanId;
  final String? sourceAccountId;
  final DateTime? occurredAt;

  @override
  String get kind => 'payment';

  @override
  String get target => standalonePlanId ?? accountId ?? '';

  @override
  Map<String, dynamic> toJson() => {
    if (accountId != null && accountId!.isNotEmpty) 'account_id': accountId,
    if (standalonePlanId != null && standalonePlanId!.isNotEmpty)
      'standalone_plan_id': standalonePlanId,
    'source_kind': sourceKind,
    if (sourceKind == 'account' &&
        sourceAccountId != null &&
        sourceAccountId!.isNotEmpty)
      'source_account_id': sourceAccountId,
    'amount': debtAmountFromCents(amountCents),
    'allocations': allocations.map((part) => part.toJson()).toList(),
    'unplanned_amount': debtAmountFromCents(unplannedCents),
    'unapplied_amount': debtAmountFromCents(unappliedCents),
    if (occurredAt != null)
      'occurred_at': occurredAt!.toUtc().toIso8601String(),
  };
}

class DebtAllocationCommand extends DebtCommand {
  DebtAllocationCommand({
    required this.operationId,
    required this.allocations,
    required this.unplannedCents,
    this.replaceOperationId,
  }) {
    if (operationId.isEmpty) {
      throw const DebtValidationException('缺少待分配的付款凭证');
    }
    var total = unplannedCents;
    final seen = <String>{};
    for (final part in allocations) {
      if (part.planId.isEmpty || !seen.add(part.planId)) {
        throw const DebtValidationException('分期计划重复或缺失，请重新加载');
      }
      if (part.cashInterestCents != 0) {
        throw const DebtValidationException('后续分配不能改变当次利息，请纠正原付款');
      }
      if (part.totalCents <= 0) {
        throw const DebtValidationException('分配金额须大于零');
      }
      total += part.totalCents;
    }
    if (total <= 0) {
      throw const DebtValidationException('分配合计须大于零');
    }
  }

  final String operationId;
  final List<DebtPaymentPartInput> allocations;
  final int unplannedCents;
  final String? replaceOperationId;

  @override
  String get kind => 'allocation';

  @override
  String get target => operationId;

  @override
  Map<String, dynamic> toJson() => {
    'allocations': allocations.map((part) => part.toJson()).toList(),
    'unplanned_amount': debtAmountFromCents(unplannedCents),
    if (replaceOperationId != null && replaceOperationId!.isNotEmpty)
      'replace_operation_id': replaceOperationId,
  };
}

class DebtInterestCommand extends DebtCommand {
  DebtInterestCommand({
    required this.planId,
    required this.amountCents,
    this.occurredAt,
  }) {
    if (planId.isEmpty) {
      throw const DebtValidationException('请选择分期计划');
    }
    if (amountCents <= 0) {
      throw const DebtValidationException('入账利息须大于零');
    }
  }

  final String planId;
  final int amountCents;
  final DateTime? occurredAt;

  @override
  String get kind => 'interest';

  @override
  String get target => planId;

  @override
  Map<String, dynamic> toJson() => {
    'amount': debtAmountFromCents(amountCents),
    if (occurredAt != null)
      'occurred_at': occurredAt!.toUtc().toIso8601String(),
  };
}

class DebtReversalCommand extends DebtCommand {
  const DebtReversalCommand(this.operationId);

  final String operationId;

  @override
  String get kind => 'reversal';

  @override
  String get target => operationId;

  @override
  Map<String, dynamic> toJson() => const {};
}
