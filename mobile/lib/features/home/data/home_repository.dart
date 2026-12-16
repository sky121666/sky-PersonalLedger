import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/providers/active_sources.dart';
import '../../../core/network/api_client.dart';
import '../../../core/providers/core_providers.dart';
import '../../accounts/data/account_type_rules.dart';
import '../../budgets/data/budget_repository.dart';
import '../../statistics/data/statistics_models.dart';
import '../../transactions/data/transaction_models.dart';

class Account {
  const Account({
    required this.id,
    required this.name,
    required this.type,
    required this.icon,
    required this.color,
    required this.currentBalance,
    required this.isArchived,
  });

  final String id;
  final String name;
  final String type;
  final String icon;
  final String color;
  final double currentBalance;
  final bool isArchived;

  bool get isDebt => isDebtAccountType(type);

  /// 从账户 JSON 构建账户模型。
  factory Account.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('账户响应格式不正确');
    }

    return Account(
      id: json['id'] as String? ?? '',
      name: json['name'] as String? ?? '未命名账户',
      type: json['type'] as String? ?? 'other',
      icon: json['icon'] as String? ?? '💳',
      color: json['color'] as String? ?? '#6366F1',
      currentBalance: _toDouble(json['current_balance']),
      isArchived: json['is_archived'] as bool? ?? false,
    );
  }
}

class AccountListResponse {
  const AccountListResponse({
    required this.list,
    required this.totalAssets,
    required this.totalLiabilities,
    required this.netAssets,
  });

  final List<Account> list;
  final double totalAssets;
  final double totalLiabilities;
  final double netAssets;

  List<Account> get activeAccounts {
    return list.where((account) => !account.isArchived).toList();
  }

  /// 从账户列表 JSON 构建账户汇总模型。
  factory AccountListResponse.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('账户列表响应格式不正确');
    }

    final rawList = json['list'];
    return AccountListResponse(
      list: rawList is List ? rawList.map(Account.fromJson).toList() : const [],
      totalAssets: _toDouble(json['total_assets']),
      totalLiabilities: _toDouble(json['total_liabilities']),
      netAssets: _toDouble(json['net_assets']),
    );
  }
}

class StatisticsOverview {
  const StatisticsOverview({
    required this.income,
    required this.expense,
    required this.balance,
    required this.transactionCount,
  });

  final double income;
  final double expense;
  final double balance;
  final int transactionCount;

  /// 从统计概览 JSON 构建本月收支模型。
  factory StatisticsOverview.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('统计概览响应格式不正确');
    }

    return StatisticsOverview(
      income: _toDouble(json['income']),
      expense: _toDouble(json['expense']),
      balance: _toDouble(json['balance']),
      transactionCount: json['transaction_count'] as int? ?? 0,
    );
  }
}

class BudgetSummary {
  const BudgetSummary({
    required this.totalAmount,
    required this.totalSpent,
    required this.percentage,
    required this.dailyAvailable,
    required this.daysRemaining,
    required this.overBudgetCategories,
    this.scopeBasis = '',
    this.metadata,
    this.alertThreshold,
  });

  final double? totalAmount;
  final double totalSpent;
  final double? percentage;
  final double? dailyAvailable;
  final int daysRemaining;
  final List<OverBudgetCategory> overBudgetCategories;
  final String scopeBasis;
  final BudgetMetadata? metadata;

  /// 新接口可选的总预算预警阈值（百分数）。旧接口不返回该字段时为 null。
  final int? alertThreshold;

  bool get hasKnownAllowance =>
      scopeBasis != 'unknown' &&
      scopeBasis != 'inactive' &&
      totalAmount != null &&
      percentage != null;

  bool get shouldDisplay => scopeBasis.isNotEmpty || (totalAmount ?? 0) > 0;

  double? get remainingAmount => hasKnownAllowance
      ? (_toCents(totalAmount!) - _toCents(totalSpent)) / 100
      : null;

  /// 按整数分比较金额，避免浮点误差把一分钱超支误判为刚好用完。
  /// over=超支，exhausted=刚好用完，null=仍有结余。
  String? get remainingTier {
    final total = totalAmount;
    if (!hasKnownAllowance || total == null) return null;
    final remainingCents = _toCents(total) - _toCents(totalSpent);
    if (remainingCents < 0) return 'over';
    if (remainingCents == 0) return 'exhausted';
    return null;
  }

  /// 达到新接口提供的 alert_threshold 时视为预警。
  /// 旧接口未返回阈值时不臆测具体状态，避免误报。
  bool get isNearLimit {
    final threshold = alertThreshold;
    if (!hasKnownAllowance ||
        remainingTier != null ||
        threshold == null ||
        threshold <= 0) {
      return false;
    }
    final allowance = _toCents(totalAmount!);
    return allowance > 0 && _toCents(totalSpent) * 100 >= allowance * threshold;
  }

  String? get basisLabel {
    if (scopeBasis == 'inactive') return '已停用';
    if (!hasKnownAllowance) return '额度未知';
    if (scopeBasis == 'current_settings_trial') return '按当前额度试算';
    if (scopeBasis == 'recorded') return '已记录额度';
    return null;
  }

  /// 从预算摘要 JSON 构建预算模型。
  factory BudgetSummary.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('预算摘要响应格式不正确');
    }

    final rawOverBudgetCategories = json['over_budget_categories'];
    return BudgetSummary(
      totalAmount: json['total_amount'] == null
          ? null
          : _toDouble(json['total_amount']),
      totalSpent: _toDouble(json['total_spent']),
      percentage: json['percentage'] == null
          ? null
          : _toDouble(json['percentage']),
      dailyAvailable: json['daily_available'] == null
          ? null
          : _toDouble(json['daily_available']),
      daysRemaining: json['days_remaining'] as int? ?? 0,
      scopeBasis: json['scope_basis'] as String? ?? '',
      alertThreshold: json['alert_threshold'] == null
          ? null
          : _toInt(json['alert_threshold']),
      metadata: json['metadata'] == null
          ? null
          : BudgetMetadata.fromJson(json['metadata']),
      overBudgetCategories: rawOverBudgetCategories is List
          ? rawOverBudgetCategories.map(OverBudgetCategory.fromJson).toList()
          : const [],
    );
  }
}

class OverBudgetCategory {
  const OverBudgetCategory({
    required this.name,
    required this.percentage,
    this.status,
    this.overAmount,
  });

  final String name;
  final double percentage;

  /// 可选状态：near（接近额度）/ exhausted（刚好用完）/ over（超支）。
  /// 旧接口不返回该字段时为 null，保持兼容。
  final String? status;

  /// 可选超预算金额。旧接口不返回该字段时为 null。
  final double? overAmount;

  bool get isNear => status == 'near';
  bool get isExhausted => status == 'exhausted';
  bool get isOver => status == 'over';

  /// 从超预算分类 JSON 构建分类模型。
  factory OverBudgetCategory.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const FormatException('超预算分类响应格式不正确');
    }

    return OverBudgetCategory(
      name: json['name'] as String? ?? '未命名分类',
      percentage: _toDouble(json['percentage']),
      status: json['status'] as String?,
      overAmount: json['over_amount'] == null
          ? null
          : _toDouble(json['over_amount']),
    );
  }
}

class HomeSummary {
  const HomeSummary({
    required this.accounts,
    required this.overview,
    required this.budgetSummary,
    this.trend = const TrendResponse(
      items: [],
      totalIncome: 0,
      totalExpense: 0,
    ),
    this.recentTransactions = const [],
    this.familySummary = const FamilyHomeSummary.empty(),
    this.familySummaryUnavailable = false,
  });

  final AccountListResponse accounts;
  final StatisticsOverview overview;
  final BudgetSummary budgetSummary;
  final TrendResponse trend;
  final List<TransactionItem> recentTransactions;
  final FamilyHomeSummary familySummary;
  final bool familySummaryUnavailable;
}

class HomeSummaryQuery {
  const HomeSummaryQuery({
    required this.month,
    this.period = StatisticsPeriod.month,
  });

  final String month;
  final StatisticsPeriod period;

  @override
  bool operator ==(Object other) {
    return other is HomeSummaryQuery &&
        other.month == month &&
        other.period == period;
  }

  @override
  int get hashCode => Object.hash(month, period);
}

class FamilyHomeSummary {
  const FamilyHomeSummary({
    required this.month,
    required this.totalExpense,
    required this.members,
  });

  const FamilyHomeSummary.empty()
    : month = '',
      totalExpense = 0,
      members = const [];

  final String month;
  final double totalExpense;
  final List<FamilyHomeMemberSummary> members;

  factory FamilyHomeSummary.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      return const FamilyHomeSummary.empty();
    }
    final rawMembers = json['members'];
    return FamilyHomeSummary(
      month: json['month'] as String? ?? '',
      totalExpense: _toDouble(json['total_expense']),
      members: rawMembers is List
          ? rawMembers.map(FamilyHomeMemberSummary.fromJson).toList()
          : const [],
    );
  }
}

class FamilyHomeMemberSummary {
  const FamilyHomeMemberSummary({
    required this.memberID,
    required this.name,
    required this.expenseTotal,
    required this.count,
  });

  final String memberID;
  final String name;
  final double expenseTotal;
  final int count;

  factory FamilyHomeMemberSummary.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      return const FamilyHomeMemberSummary(
        memberID: '',
        name: '成员',
        expenseTotal: 0,
        count: 0,
      );
    }
    return FamilyHomeMemberSummary(
      memberID: json['member_id'] as String? ?? '',
      name: json['name'] as String? ?? '成员',
      expenseTotal: _toDouble(json['expense_total']),
      count: json['count'] as int? ?? 0,
    );
  }
}

class HomeRepository {
  const HomeRepository(this._apiClient);

  final ApiClient _apiClient;

  static const _emptyAccounts = AccountListResponse(
    list: [],
    totalAssets: 0,
    totalLiabilities: 0,
    netAssets: 0,
  );

  static const _emptyOverview = StatisticsOverview(
    income: 0,
    expense: 0,
    balance: 0,
    transactionCount: 0,
  );

  static const _emptyBudgetSummary = BudgetSummary(
    totalAmount: null,
    totalSpent: 0,
    percentage: null,
    dailyAvailable: null,
    daysRemaining: 0,
    overBudgetCategories: [],
    scopeBasis: 'unknown',
  );

  /// 获取首页需要的账户、统计、预算和最近交易数据。
  Future<HomeSummary> getSummary({HomeSummaryQuery? query}) async {
    final periodQuery = queryParametersForPeriod(query);
    final results = await Future.wait<Object?>([
      _apiClient.get<AccountListResponse>(
        '/accounts',
        queryParameters: const {'include_archived': false},
        fromJsonT: AccountListResponse.fromJson,
      ),
      _apiClient.get<StatisticsOverview>(
        '/statistics/overview',
        queryParameters: periodQuery,
        fromJsonT: StatisticsOverview.fromJson,
      ),
      _apiClient.get<BudgetSummary>(
        '/budgets/summary',
        fromJsonT: BudgetSummary.fromJson,
      ),
      _getFamilySummaryOrEmpty(query),
      listRecentTransactions(),
      _apiClient.get<TrendResponse>(
        '/statistics/trend',
        queryParameters: periodQuery,
        fromJsonT: TrendResponse.fromJson,
      ),
    ]);

    final familyResult =
        results[3] as ({FamilyHomeSummary summary, bool unavailable});
    return HomeSummary(
      accounts: results[0] as AccountListResponse? ?? _emptyAccounts,
      overview: results[1] as StatisticsOverview? ?? _emptyOverview,
      budgetSummary: results[2] as BudgetSummary? ?? _emptyBudgetSummary,
      familySummary: familyResult.summary,
      familySummaryUnavailable: familyResult.unavailable,
      recentTransactions:
          results[4] as List<TransactionItem>? ?? const <TransactionItem>[],
      trend:
          results[5] as TrendResponse? ??
          const TrendResponse(items: [], totalIncome: 0, totalExpense: 0),
    );
  }

  Future<({FamilyHomeSummary summary, bool unavailable})>
  _getFamilySummaryOrEmpty(HomeSummaryQuery? query) async {
    try {
      final summary =
          await _apiClient.get<FamilyHomeSummary>(
            '/family/summary',
            queryParameters: queryParametersForPeriod(query),
            fromJsonT: FamilyHomeSummary.fromJson,
          ) ??
          const FamilyHomeSummary.empty();
      return (summary: summary, unavailable: false);
    } catch (_) {
      return (summary: const FamilyHomeSummary.empty(), unavailable: true);
    }
  }

  Future<List<TransactionItem>> listRecentTransactions() async {
    final result = await _apiClient.get<TransactionListResult>(
      '/transactions',
      queryParameters: const {'page': 1, 'page_size': 20},
      fromJsonT: (json) =>
          TransactionListResult.fromJson(json as Map<String, dynamic>? ?? {}),
    );
    return (result?.list ?? const <TransactionItem>[])
        .where((item) => !item.isSystemSeed)
        .take(5)
        .toList();
  }

  Future<List<TransactionItem>> listTransactionsForDate(DateTime date) async {
    final dateText = _formatDate(date);
    final result = await _apiClient.get<TransactionListResult>(
      '/transactions',
      queryParameters: {
        'page': 1,
        'page_size': 50,
        'start_date': dateText,
        'end_date': dateText,
      },
      fromJsonT: (json) =>
          TransactionListResult.fromJson(json as Map<String, dynamic>? ?? {}),
    );
    return (result?.list ?? const <TransactionItem>[])
        .where((item) => !item.isSystemSeed)
        .toList();
  }
}

final homeRepositoryProvider = Provider<HomeRepository>((ref) {
  return HomeRepository(ref.watch(ledgerApiClientProvider));
});

final homeSummaryProvider = FutureProvider<HomeSummary>((ref) {
  return ref.watch(homeRepositoryProvider).getSummary();
});

final homeSummaryByPeriodProvider =
    FutureProvider.family<HomeSummary, HomeSummaryQuery>((ref, query) {
      ref.read(activeSourcesProvider).track(query, ref);
      return ref.watch(homeRepositoryProvider).getSummary(query: query);
    });

final homeDateTransactionsProvider =
    FutureProvider.family<List<TransactionItem>, DateTime>((ref, date) {
      return ref.watch(homeRepositoryProvider).listTransactionsForDate(date);
    });

/// 将动态数值转换为 double。
double _toDouble(Object? value) {
  if (value is num) {
    return value.toDouble();
  }
  if (value is String) {
    return double.tryParse(value) ?? 0;
  }
  return 0;
}

/// 将动态整数值转换为 int（兼容后端数字与字符串）。
int _toInt(Object? value) {
  if (value is int) return value;
  if (value is num) return value.round();
  if (value is String) return int.tryParse(value) ?? 0;
  return 0;
}

/// 金额转换为整数分，供精确比较使用。
int _toCents(double value) => (value * 100).round();

String _formatDate(DateTime date) {
  final month = date.month.toString().padLeft(2, '0');
  final day = date.day.toString().padLeft(2, '0');
  return '${date.year}-$month-$day';
}

Map<String, String>? queryParametersForPeriod(HomeSummaryQuery? query) {
  if (query == null) {
    return null;
  }
  return {'month': query.month, 'period': query.period.apiValue};
}
