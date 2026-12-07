import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../../categories/application/category_controller.dart';
import '../../categories/data/category.dart';

final budgetRepositoryProvider = Provider<BudgetRepository>((ref) {
  return BudgetRepository(ref.watch(ledgerApiClientProvider));
});

final budgetDashboardProvider = FutureProvider.autoDispose<BudgetDashboard>((
  ref,
) async {
  final results = await Future.wait<Object?>([
    ref.watch(budgetRepositoryProvider).getList(),
    ref.watch(categoryRepositoryProvider).list(CategoryType.expense),
  ]);

  final budgetList =
      results[0] as BudgetListResponse? ??
      const BudgetListResponse(
        totalBudget: null,
        categoryBudgets: [],
        memberBudgets: [],
      );
  final categoryList =
      results[1] as CategoryListResult? ??
      const CategoryListResult(categories: []);

  return BudgetDashboard(
    budgetList: budgetList,
    expenseCategories: categoryList.categories,
  );
});

final memberBudgetsProvider = FutureProvider.autoDispose<List<BudgetItem>>((
  ref,
) async {
  final budgetList = await ref.watch(budgetRepositoryProvider).getList();
  return budgetList?.memberBudgets ?? const [];
});

class BudgetRepository {
  const BudgetRepository(this._apiClient);

  final ApiClient _apiClient;

  Future<BudgetListResponse?> getList({String? month}) {
    return _apiClient.get<BudgetListResponse>(
      '/budgets',
      queryParameters: month == null ? null : {'month': month},
      fromJsonT: BudgetListResponse.fromJson,
    );
  }

  Future<BudgetRevision> saveRevision(BudgetRevisionRequest request) async {
    final current = await getList();
    if (current?.metadata?.supportsRevisions != true) {
      throw const ApiException(message: '服务器暂不支持按月预算，请升级后再设置', statusCode: 409);
    }
    final saved = await _apiClient.post<BudgetRevision>(
      '/budgets/revisions',
      data: request.toJson(),
      fromJsonT: BudgetRevision.fromJson,
    );
    if (saved == null) {
      throw const FormatException('预算变更响应不完整，请重试确认原变更');
    }
    return saved;
  }

  Future<BudgetItem?> setTotalBudget({
    required double amount,
    required int alertThreshold,
    String? memberId,
  }) {
    return _apiClient.post<BudgetItem>(
      '/budgets/total',
      data: {
        'amount': amount,
        'alert_threshold': alertThreshold,
        if (memberId != null && memberId.isNotEmpty) 'member_id': memberId,
      },
      fromJsonT: BudgetItem.fromJson,
    );
  }

  Future<BudgetItem?> setCategoryBudget({
    required String categoryId,
    required double amount,
    required int alertThreshold,
    String? memberId,
  }) {
    return _apiClient.post<BudgetItem>(
      '/budgets/category',
      data: {
        'category_id': categoryId,
        'amount': amount,
        'alert_threshold': alertThreshold,
        if (memberId != null && memberId.isNotEmpty) 'member_id': memberId,
      },
      fromJsonT: BudgetItem.fromJson,
    );
  }

  Future<void> deleteBudget(String id) async {
    await _apiClient.delete<void>('/budgets/$id');
  }
}

class BudgetDashboard {
  const BudgetDashboard({
    required this.budgetList,
    required this.expenseCategories,
  });

  final BudgetListResponse budgetList;
  final List<Category> expenseCategories;

  List<Category> get availableExpenseCategories {
    if (budgetList.metadata?.supportsRevisions == true) {
      return expenseCategories;
    }
    final usedIds = budgetList.categoryBudgets
        .map((budget) => budget.categoryId)
        .whereType<String>()
        .toSet();
    return expenseCategories
        .where((category) => !usedIds.contains(category.id))
        .toList();
  }
}

class BudgetListResponse {
  const BudgetListResponse({
    required this.totalBudget,
    required this.categoryBudgets,
    this.memberBudgets = const [],
    this.metadata,
  });

  final BudgetItem? totalBudget;
  final List<BudgetItem> categoryBudgets;
  final List<BudgetItem> memberBudgets;
  final BudgetMetadata? metadata;

  BudgetItem? scope({String? categoryId, String? memberId}) {
    for (final budget in [
      if (totalBudget != null) totalBudget!,
      ...categoryBudgets,
      ...memberBudgets,
    ]) {
      if ((budget.categoryId ?? '') == (categoryId ?? '') &&
          (budget.memberId ?? '') == (memberId ?? '')) {
        return budget;
      }
    }
    return null;
  }

  factory BudgetListResponse.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('预算列表响应格式不正确');
    }

    final rawCategoryBudgets = json['category_budgets'];
    final rawMemberBudgets = json['member_budgets'];
    final metadata = json['metadata'] == null
        ? null
        : BudgetMetadata.fromJson(json['metadata']);
    BudgetItem parseItem(Object? raw) => BudgetItem.fromJson(
      raw,
      requiresRevisionMetadata: metadata?.contractVersion == 1,
    );
    return BudgetListResponse(
      metadata: metadata,
      totalBudget: json['total_budget'] == null
          ? null
          : parseItem(json['total_budget']),
      categoryBudgets: rawCategoryBudgets is List
          ? rawCategoryBudgets.map(parseItem).toList()
          : const [],
      memberBudgets: rawMemberBudgets is List
          ? rawMemberBudgets.map(parseItem).toList()
          : const [],
    );
  }
}

class BudgetItem {
  const BudgetItem({
    required this.id,
    required this.categoryId,
    required this.categoryName,
    this.memberId,
    this.memberName = '',
    required this.amount,
    required this.spent,
    required this.remaining,
    required this.percentage,
    required this.alertThreshold,
    this.scopeBasis = '',
    this.latestRevision = 0,
    this.revision = 0,
    this.effectiveMonth = '',
    this.isActive = true,
  });

  final String id;
  final String? categoryId;
  final String categoryName;
  final String? memberId;
  final String memberName;
  final double? amount;
  final double spent;
  final double? remaining;
  final double? percentage;
  final int alertThreshold;
  final String scopeBasis;
  final int latestRevision;
  final int revision;
  final String effectiveMonth;
  final bool isActive;

  bool get hasKnownAllowance =>
      scopeBasis != 'unknown' &&
      scopeBasis != 'inactive' &&
      isActive &&
      amount != null &&
      remaining != null &&
      percentage != null;

  String? get basisLabel {
    if (scopeBasis == 'inactive') return '已停用';
    if (!hasKnownAllowance) return '额度未知';
    if (scopeBasis == 'current_settings_trial') return '按当前额度试算';
    if (scopeBasis == 'recorded') return '已记录额度';
    return null;
  }

  bool get isOverBudget => hasKnownAllowance && spent > amount! && amount! > 0;

  bool get isNearLimit => hasKnownAllowance && percentage! >= alertThreshold;

  factory BudgetItem.fromJson(
    Object? json, {
    bool requiresRevisionMetadata = false,
  }) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('预算响应格式不正确');
    }
    if (requiresRevisionMetadata &&
        (json['latest_revision'] is! int ||
            (json['latest_revision'] as int) < 0)) {
      throw const FormatException('预算版本信息不完整，请刷新后重试');
    }

    return BudgetItem(
      id: json['id'] as String? ?? '',
      categoryId: json['category_id'] as String?,
      categoryName: json['category_name'] as String? ?? '',
      memberId: json['member_id'] as String?,
      memberName: json['member_name'] as String? ?? '',
      amount: json['amount'] == null ? null : _toDouble(json['amount']),
      spent: _toDouble(json['spent']),
      remaining: json['remaining'] == null
          ? null
          : _toDouble(json['remaining']),
      percentage: json['percentage'] == null
          ? null
          : _toDouble(json['percentage']),
      alertThreshold: _toInt(json['alert_threshold'], fallback: 80),
      scopeBasis: json['scope_basis'] as String? ?? '',
      latestRevision: _toInt(json['latest_revision']),
      revision: _toInt(json['revision']),
      effectiveMonth: json['effective_month'] as String? ?? '',
      isActive: json['is_active'] as bool? ?? true,
    );
  }
}

class BudgetMetadata {
  const BudgetMetadata({
    required this.contractVersion,
    required this.month,
    required this.currentMonth,
    required this.nextMonth,
    required this.monthTimezone,
    this.unknownScopeCount = 0,
  });

  final int contractVersion;
  final String month;
  final String currentMonth;
  final String nextMonth;
  final String monthTimezone;
  final int unknownScopeCount;

  bool get supportsRevisions =>
      contractVersion == 1 &&
      _validMonth(currentMonth) &&
      _validMonth(nextMonth) &&
      currentMonth != nextMonth &&
      monthTimezone.isNotEmpty;

  factory BudgetMetadata.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('预算月份信息格式不正确');
    }
    return BudgetMetadata(
      contractVersion: _toInt(json['contract_version']),
      month: json['month'] as String? ?? '',
      currentMonth: json['current_month'] as String? ?? '',
      nextMonth: json['next_month'] as String? ?? '',
      monthTimezone: json['month_timezone'] as String? ?? '',
      unknownScopeCount: _toInt(json['unknown_scope_count']),
    );
  }
}

class BudgetRevisionRequest {
  const BudgetRevisionRequest({
    this.categoryId,
    this.memberId,
    required this.effectiveMonth,
    required this.expectedRevision,
    required this.amount,
    required this.alertThreshold,
    required this.isActive,
  });

  final String? categoryId;
  final String? memberId;
  final String effectiveMonth;
  final int expectedRevision;
  final double amount;
  final int alertThreshold;
  final bool isActive;

  Map<String, dynamic> toJson() => {
    if (categoryId?.isNotEmpty == true) 'category_id': categoryId,
    if (memberId?.isNotEmpty == true) 'member_id': memberId,
    'effective_month': effectiveMonth,
    'expected_revision': expectedRevision,
    'amount': amount,
    'alert_threshold': alertThreshold,
    'is_active': isActive,
  };
}

class BudgetRevision {
  const BudgetRevision({
    required this.id,
    required this.budgetId,
    required this.revision,
    required this.effectiveMonth,
    required this.amount,
    required this.alertThreshold,
    required this.isActive,
  });

  final String id;
  final String budgetId;
  final int revision;
  final String effectiveMonth;
  final double amount;
  final int alertThreshold;
  final bool isActive;

  factory BudgetRevision.fromJson(Object? json) {
    if (json is! Map<String, dynamic> ||
        json['id'] is! String ||
        (json['id'] as String).isEmpty ||
        json['budget_id'] is! String ||
        (json['budget_id'] as String).isEmpty ||
        _toInt(json['revision']) <= 0 ||
        json['is_active'] is! bool ||
        json['amount'] == null) {
      throw const FormatException('预算变更响应不完整，请重试确认原变更');
    }
    return BudgetRevision(
      id: json['id'] as String,
      budgetId: json['budget_id'] as String,
      revision: _toInt(json['revision']),
      effectiveMonth: json['effective_month'] as String? ?? '',
      amount: _toDouble(json['amount']),
      alertThreshold: _toInt(json['alert_threshold'], fallback: 80),
      isActive: json['is_active'] as bool,
    );
  }
}

bool _validMonth(String value) =>
    RegExp(r'^\d{4}-(0[1-9]|1[0-2])$').hasMatch(value);

double _toDouble(Object? value) {
  if (value is num) {
    return value.toDouble();
  }
  if (value is String) {
    return double.tryParse(value) ?? 0;
  }
  return 0;
}

int _toInt(Object? value, {int fallback = 0}) {
  if (value is int) {
    return value;
  }
  if (value is num) {
    return value.toInt();
  }
  if (value is String) {
    return int.tryParse(value) ?? fallback;
  }
  return fallback;
}
