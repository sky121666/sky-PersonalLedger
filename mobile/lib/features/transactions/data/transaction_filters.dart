import 'package:flutter/foundation.dart';

import 'transaction_models.dart';

/// 交易列表的服务端筛选条件。
///
/// 与后端 `service.ListTransactionRequest` 及 web 的
/// `TransactionListFilters` 对齐：所有条件都由服务端拼接查询，
/// 客户端只负责收集、校验形态与序列化。
///
/// [statistics] 为 `true` 时对应 `scope=statistics`，后端要求
/// [type] 必须是收入或支出，且不允许 [includeSystem]。
@immutable
class TransactionFilters {
  const TransactionFilters({
    this.keyword = '',
    this.type,
    this.accountId,
    this.categoryId,
    this.memberId,
    this.tagName,
    this.startDate,
    this.endDate,
    this.minAmount,
    this.maxAmount,
    this.statistics = false,
    this.unassignedMember = false,
    this.uncategorized = false,
    this.includeSystem = false,
  });

  /// 备注关键词，服务端按 `LIKE` 匹配。
  final String keyword;
  final TransactionType? type;
  final String? accountId;
  final String? categoryId;
  final String? memberId;
  final String? tagName;
  final DateTime? startDate;
  final DateTime? endDate;
  final double? minAmount;
  final double? maxAmount;

  /// 统计口径（`scope=statistics`），请求时同时携带 `with_summary=true`。
  final bool statistics;
  final bool unassignedMember;
  final bool uncategorized;
  final bool includeSystem;

  /// 生效的筛选条件数量；统计口径本身不算条件。
  int get count {
    var total = 0;
    if (keyword.trim().isNotEmpty) total++;
    if (type != null) total++;
    if (accountId != null && accountId!.isNotEmpty) total++;
    if (categoryId != null && categoryId!.isNotEmpty) total++;
    if (memberId != null && memberId!.isNotEmpty) total++;
    if (tagName != null && tagName!.isNotEmpty) total++;
    // 起止值共同构成一项，与列表上的范围标签一致。
    if (startDate != null || endDate != null) total++;
    if (minAmount != null || maxAmount != null) total++;
    if (unassignedMember) total++;
    if (uncategorized) total++;
    if (includeSystem) total++;
    return total;
  }

  bool get isEmpty => count == 0;

  bool get isNotEmpty => !isEmpty;

  /// 统计口径下 `with_summary` 才合法，其它模式一律不请求汇总。
  bool get withSummary => statistics;

  TransactionFilters copyWith({
    String? keyword,
    TransactionType? type,
    String? accountId,
    String? categoryId,
    String? memberId,
    String? tagName,
    DateTime? startDate,
    DateTime? endDate,
    double? minAmount,
    double? maxAmount,
    bool? statistics,
    bool? unassignedMember,
    bool? uncategorized,
    bool? includeSystem,
    bool clearType = false,
    bool clearAccount = false,
    bool clearCategory = false,
    bool clearMember = false,
    bool clearTag = false,
    bool clearStartDate = false,
    bool clearEndDate = false,
    bool clearMinAmount = false,
    bool clearMaxAmount = false,
  }) {
    return TransactionFilters(
      keyword: keyword ?? this.keyword,
      type: clearType ? null : type ?? this.type,
      accountId: clearAccount ? null : accountId ?? this.accountId,
      categoryId: clearCategory ? null : categoryId ?? this.categoryId,
      memberId: clearMember ? null : memberId ?? this.memberId,
      tagName: clearTag ? null : tagName ?? this.tagName,
      startDate: clearStartDate ? null : startDate ?? this.startDate,
      endDate: clearEndDate ? null : endDate ?? this.endDate,
      minAmount: clearMinAmount ? null : minAmount ?? this.minAmount,
      maxAmount: clearMaxAmount ? null : maxAmount ?? this.maxAmount,
      statistics: statistics ?? this.statistics,
      unassignedMember: unassignedMember ?? this.unassignedMember,
      uncategorized: uncategorized ?? this.uncategorized,
      includeSystem: includeSystem ?? this.includeSystem,
    );
  }

  /// 转换为 `/transactions` 的筛选查询参数（不含分页）。
  Map<String, dynamic> toQueryParameters() {
    return {
      if (statistics) 'scope': 'statistics',
      if (type != null) 'type': type!.value,
      if (keyword.trim().isNotEmpty) 'keyword': keyword.trim(),
      if (accountId != null && accountId!.isNotEmpty) 'account_id': accountId,
      if (categoryId != null && categoryId!.isNotEmpty)
        'category_id': categoryId,
      if (memberId != null && memberId!.isNotEmpty) 'member_id': memberId,
      if (tagName != null && tagName!.isNotEmpty) 'tag_name': tagName,
      if (startDate != null) 'start_date': _formatFilterDate(startDate!),
      if (endDate != null) 'end_date': _formatFilterDate(endDate!),
      if (minAmount != null && minAmount! >= 0) 'min_amount': minAmount,
      if (maxAmount != null && maxAmount! >= 0) 'max_amount': maxAmount,
      if (unassignedMember) 'unassigned_member': 'true',
      if (uncategorized) 'uncategorized': 'true',
      if (includeSystem) 'include_system': 'true',
      // 统计口径必须开启汇总才能得到全结果的服务端统计。
      if (statistics) 'with_summary': 'true',
    };
  }

  @override
  bool operator ==(Object other) {
    return other is TransactionFilters &&
        other.keyword == keyword &&
        other.type == type &&
        other.accountId == accountId &&
        other.categoryId == categoryId &&
        other.memberId == memberId &&
        other.tagName == tagName &&
        other.startDate == startDate &&
        other.endDate == endDate &&
        other.minAmount == minAmount &&
        other.maxAmount == maxAmount &&
        other.statistics == statistics &&
        other.unassignedMember == unassignedMember &&
        other.uncategorized == uncategorized &&
        other.includeSystem == includeSystem;
  }

  @override
  int get hashCode => Object.hash(
    keyword,
    type,
    accountId,
    categoryId,
    memberId,
    tagName,
    startDate,
    endDate,
    minAmount,
    maxAmount,
    statistics,
    unassignedMember,
    uncategorized,
    includeSystem,
  );

  @override
  String toString() =>
      'TransactionFilters(count: $count, statistics: $statistics)';
}

String _formatFilterDate(DateTime date) {
  final month = date.month.toString().padLeft(2, '0');
  final day = date.day.toString().padLeft(2, '0');
  return '${date.year}-$month-$day';
}
