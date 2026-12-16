import 'dart:convert';

class LedgerAccount {
  const LedgerAccount({
    required this.id,
    required this.name,
    required this.type,
    this.icon = '',
    this.color = '',
    this.currentBalance = 0,
    this.isArchived = false,
  });

  final String id;
  final String name;
  final String type;
  final String icon;
  final String color;
  final double currentBalance;
  final bool isArchived;

  /// 从账户接口 JSON 构建账户模型。
  factory LedgerAccount.fromJson(Map<String, dynamic> json) {
    return LedgerAccount(
      id: json['id'] as String? ?? '',
      name: json['name'] as String? ?? '',
      type: json['type'] as String? ?? '',
      icon: json['icon'] as String? ?? '',
      color: json['color'] as String? ?? '',
      currentBalance: _toDouble(json['current_balance']),
      isArchived: json['is_archived'] as bool? ?? false,
    );
  }
}

class LedgerCategory {
  const LedgerCategory({
    required this.id,
    required this.name,
    required this.type,
    this.icon = '',
    this.color = '',
  });

  final String id;
  final String name;
  final String type;
  final String icon;
  final String color;

  /// 从分类接口 JSON 构建分类模型。
  factory LedgerCategory.fromJson(Map<String, dynamic> json) {
    return LedgerCategory(
      id: json['id'] as String? ?? '',
      name: json['name'] as String? ?? '',
      type: json['type'] as String? ?? '',
      icon: json['icon'] as String? ?? '',
      color: json['color'] as String? ?? '',
    );
  }
}

class LedgerTag {
  const LedgerTag({required this.id, required this.name, this.color = ''});

  final String id;
  final String name;
  final String color;

  /// 从标签接口 JSON 构建标签模型。
  factory LedgerTag.fromJson(Map<String, dynamic> json) {
    return LedgerTag(
      id: json['id'] as String? ?? '',
      name: json['name'] as String? ?? '',
      color: json['color'] as String? ?? '',
    );
  }
}

enum TransactionType {
  expense,
  income,
  transfer;

  String get value => name;

  String get label {
    return switch (this) {
      TransactionType.expense => '支出',
      TransactionType.income => '收入',
      TransactionType.transfer => '转账',
    };
  }

  /// 将后端交易类型字符串转换为枚举。
  static TransactionType fromValue(String value) {
    return switch (value) {
      'income' => TransactionType.income,
      'transfer' => TransactionType.transfer,
      _ => TransactionType.expense,
    };
  }
}

class TransactionItem {
  const TransactionItem({
    required this.id,
    required this.type,
    required this.amount,
    required this.accountId,
    required this.transactionDate,
    this.categoryId,
    this.remark = '',
    this.images = '',
    this.hasImagesField = false,
    this.editVersion = '',
    this.coreSnapshot = const {},
    this.tags = const [],
    this.toAccountId,
    this.memberId,
    this.paidByMemberId,
    this.source = 'manual',
    this.lendingId,
    this.reminderId,
    this.account,
    this.toAccount,
    this.category,
    this.spendingPolicyVersion = 0,
    this.spendingAmount,
    this.principalSpendingMode,
    this.interestSpendingMode,
  });

  final String id;
  final TransactionType type;
  final double amount;
  final String accountId;
  final String? categoryId;
  final DateTime transactionDate;
  final String remark;
  final String images;
  // A default empty list is safe for display, but not for a replace-all PUT.
  final bool hasImagesField;
  final String editVersion;

  /// 保存原始核心字段，供附件响应丢失后核对；不据此生成或刷新版本。
  final Map<String, dynamic> coreSnapshot;
  final List<String> tags;
  final String? toAccountId;
  final String? memberId;
  final String? paidByMemberId;
  final String source;
  final String? lendingId;
  final String? reminderId;
  final LedgerAccount? account;
  final LedgerAccount? toAccount;
  final LedgerCategory? category;
  final int spendingPolicyVersion;
  final double? spendingAmount;
  final String? principalSpendingMode;
  final String? interestSpendingMode;

  String get typeLabel => type.label;

  bool get hasSpendingPolicy =>
      type == TransactionType.expense && spendingPolicyVersion == 1;

  double? get consumptionAmount => hasSpendingPolicy ? spendingAmount : amount;

  bool get isSystemSeed {
    return source.trim().toLowerCase() == 'system' ||
        remark.trimLeft().startsWith('期初余额:');
  }

  bool get isLendingLinked {
    return lendingId != null || source.trim().toLowerCase() == 'lending';
  }

  bool get isReminderLinked {
    return reminderId != null || source.trim().toLowerCase() == 'reminder';
  }

  bool get isManagedTransaction => isLendingLinked || isReminderLinked;

  String get displayTitle {
    if (type == TransactionType.transfer) {
      final from = account?.name ?? '转出账户';
      final to = toAccount?.name ?? '转入账户';
      return '$from → $to';
    }
    return category?.name ?? type.label;
  }

  /// 从交易接口 JSON 构建交易模型。
  factory TransactionItem.fromJson(Map<String, dynamic> json) {
    return TransactionItem(
      id: json['id'] as String? ?? '',
      type: TransactionType.fromValue(json['type'] as String? ?? 'expense'),
      amount: _toDouble(json['amount']),
      accountId: json['account_id'] as String? ?? '',
      categoryId: json['category_id'] as String?,
      transactionDate: _parseDateTime(json['transaction_date']),
      remark: json['remark'] as String? ?? '',
      images: json['images'] as String? ?? '',
      hasImagesField: json['images'] is String,
      editVersion: json['edit_version'] as String? ?? '',
      coreSnapshot: Map.unmodifiable(
        Map<String, dynamic>.from(json)
          ..remove('images')
          ..remove('edit_version')
          ..remove('updated_at')
          ..remove('account')
          ..remove('to_account')
          ..remove('category'),
      ),
      tags: _parseTags(json['tags']),
      toAccountId: json['to_account_id'] as String?,
      memberId: json['member_id'] as String?,
      paidByMemberId: json['paid_by_member_id'] as String?,
      source: json['source'] as String? ?? 'manual',
      lendingId: json['lending_id'] as String?,
      reminderId: json['reminder_id'] as String?,
      account: json['account'] is Map<String, dynamic>
          ? LedgerAccount.fromJson(json['account'] as Map<String, dynamic>)
          : null,
      toAccount: json['to_account'] is Map<String, dynamic>
          ? LedgerAccount.fromJson(json['to_account'] as Map<String, dynamic>)
          : null,
      category: json['category'] is Map<String, dynamic>
          ? LedgerCategory.fromJson(json['category'] as Map<String, dynamic>)
          : null,
      spendingPolicyVersion:
          (json['spending_policy_version'] as num?)?.toInt() ?? 0,
      spendingAmount: _parseSpendingAmount(json['spending_amount']),
      principalSpendingMode: json['principal_spending_mode'] as String?,
      interestSpendingMode: json['interest_spending_mode'] as String?,
    );
  }
}

double? _parseSpendingAmount(Object? value) {
  final amount = value is num ? value.toDouble() : null;
  return amount != null && amount.isFinite && amount >= 0 ? amount : null;
}

/// Removes an explicit showcase seed prefix without truncating legitimate
/// remarks such as `SHOWCASE项目` or `展示柜购买`.
String cleanTransactionDisplayRemark(String remark) {
  return remark
      .trimLeft()
      .replaceFirst(
        RegExp(r'^(?:SHOWCASE|展示)(?:\s+|[-:：]\s*)', caseSensitive: false),
        '',
      )
      .trim();
}

/// 服务器按完整筛选结果（而非当前页）计算的收入/支出/结余汇总。
class TransactionSummary {
  const TransactionSummary({
    required this.income,
    required this.expense,
    required this.net,
  });

  final double income;
  final double expense;
  final double net;

  /// 从 `summary` 字段 JSON 构建汇总；后端未提供 `net` 时按收入减支出推算。
  factory TransactionSummary.fromJson(Map<String, dynamic> json) {
    final income = _toDouble(json['income']);
    final expense = _toDouble(json['expense']);
    return TransactionSummary(
      income: income,
      expense: expense,
      net: json['net'] == null ? income - expense : _toDouble(json['net']),
    );
  }
}

class TransactionListResult {
  const TransactionListResult({
    required this.list,
    required this.total,
    required this.page,
    required this.pageSize,
    this.summary,
  });

  final List<TransactionItem> list;
  final int total;
  final int page;
  final int pageSize;

  /// 仅在请求 `with_summary`（统计口径）时由后端返回。
  final TransactionSummary? summary;

  bool get hasMore => page * pageSize < total;

  TransactionListResult copyWith({
    List<TransactionItem>? list,
    int? total,
    int? page,
    int? pageSize,
    TransactionSummary? summary,
  }) {
    return TransactionListResult(
      list: list ?? this.list,
      total: total ?? this.total,
      page: page ?? this.page,
      pageSize: pageSize ?? this.pageSize,
      summary: summary ?? this.summary,
    );
  }

  /// 从交易列表接口 JSON 构建分页结果。
  factory TransactionListResult.fromJson(Map<String, dynamic> json) {
    final rawList = json['list'];
    final rawSummary = json['summary'];
    return TransactionListResult(
      list: rawList is List
          ? rawList
                .whereType<Map<String, dynamic>>()
                .map(TransactionItem.fromJson)
                .toList()
          : const [],
      total: json['total'] as int? ?? 0,
      page: json['page'] as int? ?? 1,
      pageSize: json['page_size'] as int? ?? 20,
      summary: rawSummary is Map<String, dynamic>
          ? TransactionSummary.fromJson(rawSummary)
          : null,
    );
  }
}

class TransactionListQuery {
  const TransactionListQuery({
    this.page = 1,
    this.pageSize = 20,
    this.type,
    this.accountId,
    this.categoryId,
    this.keyword,
    this.startDate,
    this.endDate,
    this.memberId,
    this.tagName,
    this.minAmount,
    this.maxAmount,
    this.statistics = false,
    this.unassignedMember = false,
    this.uncategorized = false,
    this.includeSystem = false,
    this.withSummary = false,
  });

  final int page;
  final int pageSize;
  final TransactionType? type;
  final String? accountId;
  final String? categoryId;
  final String? keyword;
  final DateTime? startDate;
  final DateTime? endDate;
  final String? memberId;
  final String? tagName;
  final double? minAmount;
  final double? maxAmount;

  /// 统计口径；为 `true` 时序列化为 `scope=statistics`。
  final bool statistics;
  final bool unassignedMember;
  final bool uncategorized;
  final bool includeSystem;
  final bool withSummary;

  /// 转换为交易列表接口查询参数。
  Map<String, dynamic> toQueryParameters() {
    return {
      'page': page,
      'page_size': pageSize,
      if (statistics) 'scope': 'statistics',
      if (type != null) 'type': type!.value,
      if (accountId != null && accountId!.isNotEmpty) 'account_id': accountId,
      if (categoryId != null && categoryId!.isNotEmpty)
        'category_id': categoryId,
      if (keyword != null && keyword!.trim().isNotEmpty)
        'keyword': keyword!.trim(),
      if (startDate != null) 'start_date': _formatDate(startDate!),
      if (endDate != null) 'end_date': _formatDate(endDate!),
      if (memberId != null && memberId!.isNotEmpty) 'member_id': memberId,
      if (tagName != null && tagName!.isNotEmpty) 'tag_name': tagName,
      if (minAmount != null && minAmount! >= 0) 'min_amount': minAmount,
      if (maxAmount != null && maxAmount! >= 0) 'max_amount': maxAmount,
      if (unassignedMember) 'unassigned_member': 'true',
      if (uncategorized) 'uncategorized': 'true',
      if (includeSystem) 'include_system': 'true',
      if (withSummary) 'with_summary': 'true',
    };
  }
}

class TransactionFormData {
  const TransactionFormData({
    required this.type,
    required this.amount,
    required this.accountId,
    required this.transactionDate,
    this.toAccountId,
    this.categoryId,
    this.remark = '',
    this.images = '',
    this.tags = const [],
    this.memberId,
    this.paidByMemberId,
    this.expectedRevision,
  });

  final TransactionType type;
  final double amount;
  final String accountId;
  final String? toAccountId;
  final String? categoryId;
  final DateTime transactionDate;
  final String remark;
  final String images;
  final List<String> tags;
  final String? memberId;
  final String? paidByMemberId;
  final String? expectedRevision;

  /// 转换为新增或编辑交易接口请求体。
  Map<String, dynamic> toJson() {
    return {
      'type': type.value,
      'amount': amount,
      'account_id': accountId,
      'transaction_date': transactionDate.toUtc().toIso8601String(),
      'remark': remark.trim(),
      'images': images,
      if (expectedRevision != null) 'expected_revision': expectedRevision,
      'tags': jsonEncode(tags),
      if (memberId != null && memberId!.isNotEmpty) 'member_id': memberId,
      if (paidByMemberId != null && paidByMemberId!.isNotEmpty)
        'paid_by_member_id': paidByMemberId,
      if (type == TransactionType.transfer) 'to_account_id': toAccountId,
      if (type != TransactionType.transfer) 'category_id': categoryId,
    };
  }

  /// 从已有交易构建表单数据。
  factory TransactionFormData.fromTransaction(TransactionItem item) {
    return TransactionFormData(
      type: item.type,
      amount: item.amount,
      accountId: item.accountId,
      toAccountId: item.toAccountId,
      categoryId: item.categoryId,
      transactionDate: item.transactionDate,
      remark: item.remark,
      images: item.images,
      tags: item.tags,
      memberId: item.memberId,
      paidByMemberId: item.paidByMemberId,
      expectedRevision: item.editVersion,
    );
  }
}

double _toDouble(Object? value) {
  if (value is num) {
    return value.toDouble();
  }
  if (value is String) {
    return double.tryParse(value) ?? 0;
  }
  return 0;
}

DateTime _parseDateTime(Object? value) {
  final parsed = DateTime.tryParse(value?.toString() ?? '');
  return parsed?.toLocal() ?? DateTime.now();
}

List<String> _parseTags(Object? value) {
  if (value is List) {
    return _normalizeTags(value);
  }
  if (value is String && value.trim().isNotEmpty) {
    try {
      final decoded = jsonDecode(value);
      if (decoded is List) {
        return _normalizeTags(decoded);
      }
      if (decoded is String) {
        return _normalizeTags([decoded]);
      }
    } catch (_) {
      return _normalizeTags(value.split(','));
    }
  }
  return const [];
}

List<String> _normalizeTags(Iterable<Object?> values) {
  final seen = <String>{};
  return values
      .whereType<String>()
      .map((item) => item.trim())
      .where((item) => item.isNotEmpty && seen.add(item))
      .toList();
}

String _formatDate(DateTime date) {
  final month = date.month.toString().padLeft(2, '0');
  final day = date.day.toString().padLeft(2, '0');
  return '${date.year}-$month-$day';
}
