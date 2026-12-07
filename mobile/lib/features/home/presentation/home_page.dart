import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/formatters/money_formatter.dart';
import 'package:go_router/go_router.dart';

import '../../../app/router/app_route_paths.dart';
import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/adaptive_page_container.dart';
import '../../../app/widgets/app_state_views.dart';
import '../../../app/widgets/finance_dashboard_widgets.dart';
import '../../../app/widgets/ledger_icon.dart';
import '../../../app/widgets/premium_surface.dart';
import '../../transactions/data/transaction_models.dart';
import '../../transactions/presentation/quick_transaction_identity.dart';
import '../../transactions/presentation/quick_transaction_sheet.dart';
import '../../transactions/presentation/transaction_spending_text.dart';
import '../../statistics/data/statistics_models.dart';
import '../data/home_repository.dart';
import 'widgets/home_dashboard_widgets.dart';

class HomePage extends ConsumerStatefulWidget {
  const HomePage({super.key});

  @override
  ConsumerState<HomePage> createState() => _HomePageState();
}

class _HomePageState extends ConsumerState<HomePage> {
  late DateTime _selectedMonth;
  StatisticsPeriod _selectedPeriod = StatisticsPeriod.month;

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _selectedMonth = DateTime(now.year, now.month);
  }

  /// 构建首页概览页面。
  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final query = HomeSummaryQuery(
      month: _formatPeriodMonth(_selectedMonth),
      period: _selectedPeriod,
    );
    final summaryState = ref.watch(homeSummaryByPeriodProvider(query));

    return Scaffold(
      backgroundColor: colorScheme.surface,
      appBar: AppBar(
        backgroundColor: colorScheme.surface,
        toolbarHeight: 76,
        title: Text('首页', style: Theme.of(context).textTheme.displaySmall),
      ),
      body: summaryState.when(
        loading: () => const AppLoadingView(message: '正在加载首页数据...'),
        error: (error, stackTrace) => _HomeErrorView(
          message: '首页数据加载失败',
          onRefresh: () =>
              ref.refresh(homeSummaryByPeriodProvider(query).future),
          onRetry: () => ref.invalidate(homeSummaryByPeriodProvider(query)),
        ),
        data: (summary) => _HomeContent(
          summary: summary,
          selectedPeriod: _selectedPeriod,
          onPeriodChanged: (value) {
            setState(() => _selectedPeriod = value);
          },
          onRefresh: () =>
              ref.refresh(homeSummaryByPeriodProvider(query).future),
        ),
      ),
    );
  }
}

class _HomeContent extends StatelessWidget {
  const _HomeContent({
    required this.summary,
    required this.selectedPeriod,
    required this.onPeriodChanged,
    required this.onRefresh,
  });

  final HomeSummary summary;
  final StatisticsPeriod selectedPeriod;
  final ValueChanged<StatisticsPeriod> onPeriodChanged;
  final Future<void> Function() onRefresh;

  /// 构建首页数据内容。
  @override
  Widget build(BuildContext context) {
    final accounts = summary.accounts.activeAccounts;
    final visibleAccounts = _prioritizedHomeAccounts(
      accounts
          .where((account) => account.currentBalance.abs() > 0.005)
          .toList(),
    ).take(2).toList();
    final rows = [
      _HomeRow(
        _MonthlyOverviewCard(
          overview: summary.overview,
          selectedPeriod: selectedPeriod,
          onPeriodChanged: onPeriodChanged,
        ),
      ),
      if (summary.trend.items.isNotEmpty)
        _HomeRow(_HomeTrendCard(trend: summary.trend, period: selectedPeriod)),
      _HomeRow(
        _TransactionsOverviewCard(recentItems: summary.recentTransactions),
      ),
      _HomeRow(_NetAssetsCard(accounts: summary.accounts)),
      if (visibleAccounts.isNotEmpty)
        _HomeRow(
          _AccountOverviewCard(
            accounts: visibleAccounts,
            totalCount: accounts.length,
          ),
        ),
      if (summary.budgetSummary.shouldDisplay)
        _HomeRow(_BudgetSummaryCard(summary: summary.budgetSummary)),
      if (summary.familySummaryUnavailable)
        _HomeRow(_FamilySummaryUnavailableNotice(onRetry: onRefresh)),
      if (summary.familySummary.totalExpense > 0 ||
          summary.familySummary.members.isNotEmpty)
        _HomeRow(FamilyHomeSummaryCard(summary: summary.familySummary)),
    ];

    return RefreshIndicator(
      onRefresh: onRefresh,
      child: AdaptivePageContainer(
        child: ListView.builder(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.only(bottom: 96),
          itemCount: rows.length,
          itemBuilder: (context, index) => Padding(
            padding: EdgeInsets.only(bottom: index == rows.length - 1 ? 0 : 10),
            child: rows[index].child,
          ),
        ),
      ),
    );
  }
}

class _FamilySummaryUnavailableNotice extends StatelessWidget {
  const _FamilySummaryUnavailableNotice({required this.onRetry});

  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Semantics(
      container: true,
      label: '家庭数据暂未加载',
      child: PremiumSurface(
        key: const ValueKey('home-family-summary-unavailable'),
        accentColor: AppTheme.financeColors(context).warning,
        child: Row(
          children: [
            Icon(
              Icons.info_outline_rounded,
              color: colorScheme.onSurfaceVariant,
              size: 20,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '家庭数据暂未加载',
                    style: Theme.of(context).textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '其他账本数据仍可正常使用',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: colorScheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
            ),
            TextButton(
              onPressed: onRetry,
              style: TextButton.styleFrom(
                minimumSize: const Size(56, 44),
                tapTargetSize: MaterialTapTargetSize.padded,
              ),
              child: const Text('重试'),
            ),
          ],
        ),
      ),
    );
  }
}

class _HomeRow {
  const _HomeRow(this.child);

  final Widget child;
}

class _HomeTrendCard extends StatelessWidget {
  const _HomeTrendCard({required this.trend, required this.period});

  final TrendResponse trend;
  final StatisticsPeriod period;

  @override
  Widget build(BuildContext context) {
    final financeColors = AppTheme.financeColors(context);
    return PremiumSurface(
      key: const ValueKey('home-cash-flow-trend'),
      accentColor: Theme.of(context).colorScheme.primary,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '收支趋势',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              _HomeTrendLegend(
                incomeColor: financeColors.income,
                expenseColor: financeColors.expense,
              ),
            ],
          ),
          const SizedBox(height: 10),
          CashFlowLineChart(
            height: 168,
            items: [
              for (final item in trend.items)
                CashFlowLineChartItem(
                  label: _homeTrendLabel(item.date, period),
                  income: item.income,
                  expense: item.expense,
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _HomeTrendLegend extends StatelessWidget {
  const _HomeTrendLegend({
    required this.incomeColor,
    required this.expenseColor,
  });

  final Color incomeColor;
  final Color expenseColor;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        _HomeLegendItem(label: '收入', color: incomeColor),
        const SizedBox(width: 10),
        _HomeLegendItem(label: '支出', color: expenseColor),
      ],
    );
  }
}

class _HomeLegendItem extends StatelessWidget {
  const _HomeLegendItem({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 7,
          height: 7,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
        const SizedBox(width: 4),
        Text(label, style: Theme.of(context).textTheme.labelSmall),
      ],
    );
  }
}

class _TransactionsOverviewCard extends StatelessWidget {
  const _TransactionsOverviewCard({required this.recentItems});

  static const _previewCount = 3;

  final List<TransactionItem> recentItems;

  @override
  Widget build(BuildContext context) {
    return PremiumSurface(
      accentColor: AppTheme.financeColors(context).asset,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.receipt_long_outlined, size: 18),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '最近交易',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              IconButton(
                key: const ValueKey('home-recent-transactions-all'),
                onPressed: () => context.push(AppRoutePaths.transactions),
                icon: const Icon(Icons.arrow_forward_rounded),
                tooltip: '查看全部明细',
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (recentItems.isEmpty)
            const _HomeEmptyLine(text: '还没有交易')
          else
            for (final entry in recentItems.take(_previewCount).indexed) ...[
              if (entry.$1 > 0) const Divider(height: 1, indent: 40),
              _HomeTransactionRow(item: entry.$2),
            ],
        ],
      ),
    );
  }
}

class _HomeTransactionRow extends StatelessWidget {
  const _HomeTransactionRow({required this.item});

  final TransactionItem item;

  @override
  Widget build(BuildContext context) {
    final financeColors = AppTheme.financeColors(context);
    final isLending = item.isLendingLinked;
    final colorScheme = Theme.of(context).colorScheme;
    final color = isLending
        ? colorScheme.tertiary
        : switch (item.type) {
            TransactionType.income => financeColors.income,
            TransactionType.transfer => Theme.of(context).colorScheme.primary,
            TransactionType.expense => financeColors.expense,
          };
    final title = isLending ? '借贷往来' : item.displayTitle;
    final subtitle = _homeTransactionSubtitle(item);
    final spendingText = transactionSpendingText(item);
    final transactionIcon = IconBadge(
      icon: isLending ? Icons.handshake_outlined : _transactionIcon(item.type),
      color: color,
      size: 30,
      iconSize: 16,
    );
    return InkWell(
      key: ValueKey('home-transaction-${item.id}'),
      onTap: item.isManagedTransaction
          ? null
          : () => showQuickTransactionSheet(
              context,
              transaction: item,
              heroScope: 'home',
            ),
      borderRadius: BorderRadius.circular(12),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 48),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  item.isManagedTransaction
                      ? transactionIcon
                      : Hero(
                          tag: quickTransactionHeroTag(item.id, scope: 'home'),
                          child: transactionIcon,
                        ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        _formatSignedTransactionAmount(item),
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          color: color,
                          fontWeight: FontWeight.w600,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                ],
              ),
              if (subtitle.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(
                  subtitle,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(
                    context,
                  ).textTheme.bodySmall?.copyWith(color: colorScheme.outline),
                ),
              ],
              if (spendingText.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(
                  spendingText,
                  key: ValueKey('home-transaction-spending-${item.id}'),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

String _homeTransactionSubtitle(TransactionItem item) {
  final remark = cleanTransactionDisplayRemark(item.remark);
  if (item.type == TransactionType.transfer) {
    return remark.isEmpty ? '账户转移' : remark;
  }
  if (item.isLendingLinked) {
    final account = item.account?.name;
    final accountText = account == null || account.isEmpty ? '往来账户' : account;
    return remark.isEmpty ? accountText : '$accountText · $remark';
  }
  if (remark.isNotEmpty) {
    return remark;
  }
  return item.account?.name ?? '';
}

class _HomeEmptyLine extends StatelessWidget {
  const _HomeEmptyLine({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Text(
        text,
        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
          color: Theme.of(context).colorScheme.outline,
        ),
      ),
    );
  }
}

class _HomeErrorView extends StatelessWidget {
  const _HomeErrorView({
    required this.message,
    required this.onRefresh,
    required this.onRetry,
  });

  final String message;
  final Future<void> Function() onRefresh;
  final VoidCallback onRetry;

  /// 构建支持重试和下拉刷新的错误页。
  @override
  Widget build(BuildContext context) {
    final rows = [
      const SizedBox(height: 48),
      AppErrorView(message: message, onRetry: onRetry),
    ];
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: AdaptivePageContainer(
        child: ListView.builder(
          physics: const AlwaysScrollableScrollPhysics(),
          itemCount: rows.length,
          itemBuilder: (context, index) => rows[index],
        ),
      ),
    );
  }
}

class _NetAssetsCard extends StatelessWidget {
  const _NetAssetsCard({required this.accounts});

  final AccountListResponse accounts;

  /// 构建账户净值卡片。
  @override
  Widget build(BuildContext context) {
    final financeColors = AppTheme.financeColors(context);
    final colorScheme = Theme.of(context).colorScheme;
    return PremiumSurface(
      key: const ValueKey('home-net-assets-card'),
      accentColor: financeColors.asset,
      semanticLabel:
          '账户汇总，仅汇总账户资产与负债，资产 ${_formatCurrency(accounts.totalAssets)}，负债 ${_formatCurrency(accounts.totalLiabilities)}，账户净值 ${_formatCurrency(accounts.netAssets)}',
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      onTap: () => context.push(AppRoutePaths.accounts),
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    '账户汇总',
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                Icon(
                  Icons.arrow_forward_rounded,
                  color: colorScheme.onSurfaceVariant,
                  size: 20,
                ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: _CompactFinanceMetric(
                    label: '资产',
                    value: _formatCurrency(accounts.totalAssets),
                    icon: Icons.account_balance_wallet_outlined,
                    color: financeColors.asset,
                  ),
                ),
                const SizedBox(height: 44, child: VerticalDivider(width: 16)),
                Expanded(
                  child: _CompactFinanceMetric(
                    label: '负债',
                    value: _formatCurrency(accounts.totalLiabilities),
                    icon: Icons.credit_card_outlined,
                    color: accounts.totalLiabilities > 0
                        ? financeColors.expense
                        : colorScheme.outline,
                  ),
                ),
                const SizedBox(height: 44, child: VerticalDivider(width: 16)),
                Expanded(
                  child: _CompactFinanceMetric(
                    label: '账户净值',
                    value: _formatCurrency(accounts.netAssets),
                    icon: Icons.query_stats_rounded,
                    color: accounts.netAssets >= 0
                        ? financeColors.asset
                        : colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _CompactFinanceMetric extends StatelessWidget {
  const _CompactFinanceMetric({
    required this.label,
    required this.value,
    required this.icon,
    required this.color,
  });

  final String label;
  final String value;
  final IconData icon;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 52),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, color: colorScheme.onSurfaceVariant, size: 14),
              const SizedBox(width: 5),
              Expanded(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                    fontWeight: FontWeight.w400,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          FittedBox(
            alignment: Alignment.centerLeft,
            fit: BoxFit.scaleDown,
            child: Text(
              value,
              maxLines: 1,
              style: Theme.of(context).textTheme.labelLarge?.copyWith(
                fontWeight: FontWeight.w600,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _MonthlyOverviewCard extends StatelessWidget {
  const _MonthlyOverviewCard({
    required this.overview,
    required this.selectedPeriod,
    required this.onPeriodChanged,
  });

  final StatisticsOverview overview;
  final StatisticsPeriod selectedPeriod;
  final ValueChanged<StatisticsPeriod> onPeriodChanged;

  /// 构建本月收支卡片。
  @override
  Widget build(BuildContext context) {
    final financeColors = AppTheme.financeColors(context);
    final colorScheme = Theme.of(context).colorScheme;
    return PremiumSurface(
      accentColor: financeColors.income,
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Expanded(
                child: Text(
                  '${selectedPeriod.label}结余',
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
              Text(
                '${overview.transactionCount} 笔',
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: colorScheme.onSurfaceVariant,
                  fontWeight: FontWeight.w400,
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              _formatCurrency(overview.balance),
              style: Theme.of(context).textTheme.displaySmall?.copyWith(
                color: colorScheme.onSurface,
                fontSize: 40,
                fontWeight: FontWeight.w700,
                letterSpacing: -1.2,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              Expanded(
                child: _InlineMoneyMetric(
                  label: '收入',
                  value: _formatCurrency(overview.income),
                  color: financeColors.income,
                ),
              ),
              const SizedBox(height: 36, child: VerticalDivider(width: 24)),
              Expanded(
                child: _InlineMoneyMetric(
                  label: '支出',
                  value: _formatCurrency(overview.expense),
                  color: financeColors.expense,
                ),
              ),
            ],
          ),
          if (overview.income + overview.expense > 0) ...[
            const SizedBox(height: 14),
            _CashFlowBar(overview: overview),
          ],
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            child: SegmentedButton<StatisticsPeriod>(
              key: const ValueKey('home-period-selector'),
              segments: const [
                ButtonSegment(value: StatisticsPeriod.month, label: Text('当月')),
                ButtonSegment(value: StatisticsPeriod.year, label: Text('今年')),
                ButtonSegment(
                  value: StatisticsPeriod.history,
                  label: Text('往年'),
                ),
              ],
              selected: {selectedPeriod},
              showSelectedIcon: false,
              onSelectionChanged: (values) => onPeriodChanged(values.first),
            ),
          ),
        ],
      ),
    );
  }
}

class _InlineMoneyMetric extends StatelessWidget {
  const _InlineMoneyMetric({
    required this.label,
    required this.value,
    required this.color,
  });

  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: colorScheme.onSurfaceVariant,
            fontWeight: FontWeight.w400,
          ),
        ),
        const SizedBox(height: 3),
        Text(
          value,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context).textTheme.titleMedium?.copyWith(
            color: color,
            fontWeight: FontWeight.w600,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}

class _CashFlowBar extends StatelessWidget {
  const _CashFlowBar({required this.overview});

  final StatisticsOverview overview;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final totalFlow = overview.income + overview.expense;
    final incomeRatio = totalFlow > 0 ? overview.income / totalFlow : 0.0;
    final expenseRatio = totalFlow > 0 ? overview.expense / totalFlow : 0.0;

    if (totalFlow <= 0) {
      return Text(
        '暂无现金流',
        style: Theme.of(
          context,
        ).textTheme.bodySmall?.copyWith(color: colorScheme.outline),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(999),
          child: SizedBox(
            height: 4,
            child: Row(
              children: [
                Expanded(
                  flex: (incomeRatio * 100).round().clamp(1, 100),
                  child: ColoredBox(color: financeColors.income),
                ),
                Expanded(
                  flex: (expenseRatio * 100).round().clamp(1, 100),
                  child: ColoredBox(color: financeColors.expense),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

String _formatPeriodMonth(DateTime date) {
  final month = date.month.toString().padLeft(2, '0');
  return '${date.year}-$month';
}

String _homeTrendLabel(String value, StatisticsPeriod period) {
  if (period == StatisticsPeriod.month) {
    final date = DateTime.tryParse(value);
    if (date != null) {
      return date.day.toString();
    }
    return value.length >= 2 ? value.substring(value.length - 2) : value;
  }
  if (period == StatisticsPeriod.year) {
    final parts = value.split('-');
    return parts.length >= 2 ? '${int.tryParse(parts[1]) ?? parts[1]}月' : value;
  }
  return value.length >= 4 ? value.substring(0, 4) : value;
}

class _BudgetSummaryCard extends StatelessWidget {
  const _BudgetSummaryCard({required this.summary});

  final BudgetSummary summary;

  /// 构建预算摘要卡片。
  @override
  Widget build(BuildContext context) {
    final hasBudget = summary.hasKnownAllowance;
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);

    return PremiumSurface(
      key: const ValueKey('home-budget-summary-card'),
      accentColor: financeColors.warning,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '预算摘要',
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      hasBudget
                          ? '${_formatCurrency(summary.totalSpent)} / ${_formatCurrency(summary.totalAmount!)}'
                          : '${summary.basisLabel} · 已用 ${_formatCurrency(summary.totalSpent)}',
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    if (hasBudget && summary.basisLabel != null) ...[
                      const SizedBox(height: 2),
                      Text(summary.basisLabel!),
                    ],
                    if (summary.metadata?.month.isNotEmpty == true) ...[
                      const SizedBox(height: 2),
                      Text(
                        '${summary.metadata!.month} · ${summary.metadata!.monthTimezone}',
                      ),
                    ],
                    if (hasBudget) ...[
                      const SizedBox(height: 2),
                      Text(
                        '已设置 ${summary.percentage!.toStringAsFixed(0)}%',
                        style: Theme.of(context).textTheme.labelMedium
                            ?.copyWith(
                              color: financeColors.warning,
                              fontWeight: FontWeight.w600,
                            ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
          if (hasBudget) ...[
            const SizedBox(height: 14),
            LayoutBuilder(
              builder: (context, constraints) {
                final compact = constraints.maxWidth < 420;
                final gap = compact ? 8.0 : 10.0;
                final width = compact
                    ? constraints.maxWidth
                    : (constraints.maxWidth - gap * 2) / 3;
                return Wrap(
                  spacing: gap,
                  runSpacing: gap,
                  children: [
                    SizedBox(
                      width: width,
                      child: _BudgetInfoItem(
                        icon: Icons.account_balance_wallet_outlined,
                        color: financeColors.warning,
                        label: '剩余预算',
                        value: _formatCurrency(summary.remainingAmount!),
                      ),
                    ),
                    SizedBox(
                      width: width,
                      child: _BudgetInfoItem(
                        icon: Icons.today_outlined,
                        color: financeColors.asset,
                        label: '日可用',
                        value: summary.dailyAvailable == null
                            ? '未知'
                            : _formatCurrency(summary.dailyAvailable!),
                      ),
                    ),
                    SizedBox(
                      width: width,
                      child: _BudgetInfoItem(
                        icon: Icons.hourglass_bottom_outlined,
                        color: colorScheme.tertiary,
                        label: '剩余天数',
                        value: '${summary.daysRemaining} 天',
                      ),
                    ),
                  ],
                );
              },
            ),
            if (summary.overBudgetCategories.isNotEmpty) ...[
              const SizedBox(height: 12),
              _BudgetOverrunAlert(
                names: summary.overBudgetCategories
                    .map((item) => item.name)
                    .join('、'),
              ),
            ],
          ],
        ],
      ),
    );
  }
}

class _BudgetOverrunAlert extends StatelessWidget {
  const _BudgetOverrunAlert({required this.names});

  final String names;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: Color.alphaBlend(
          colorScheme.error.withValues(alpha: 0.08),
          colorScheme.surface,
        ),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: colorScheme.error.withValues(alpha: 0.16)),
      ),
      child: Row(
        children: [
          Icon(Icons.warning_amber_rounded, color: colorScheme.error, size: 18),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              '超预算：$names',
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: colorScheme.error,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _AccountOverviewCard extends StatelessWidget {
  const _AccountOverviewCard({
    required this.accounts,
    required this.totalCount,
  });

  final List<Account> accounts;
  final int totalCount;

  /// 构建账户概览卡片。
  @override
  Widget build(BuildContext context) {
    final financeColors = AppTheme.financeColors(context);
    return PremiumSurface(
      key: const ValueKey('home-account-overview-card'),
      accentColor: financeColors.asset,
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '账户概览',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              Text(
                '$totalCount 个',
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (accounts.isEmpty)
            const _EmptyCardLine(text: '还没有账户')
          else
            ...accounts.map(
              (account) => Padding(
                padding: EdgeInsets.only(
                  bottom: account == accounts.last ? 0 : 8,
                ),
                child: _AccountLine(account: account),
              ),
            ),
        ],
      ),
    );
  }
}

class _AccountLine extends StatelessWidget {
  const _AccountLine({required this.account});

  final Account account;

  /// 构建账户列表行。
  @override
  Widget build(BuildContext context) {
    final financeColors = AppTheme.financeColors(context);
    final colorScheme = Theme.of(context).colorScheme;
    final accent = account.isDebt ? financeColors.expense : financeColors.asset;
    final typeLabel = account.isDebt ? '负债' : '资产';
    return Semantics(
      label:
          '${account.name}，$typeLabel，余额${_formatCurrency(account.currentBalance)}',
      child: ExcludeSemantics(
        child: Container(
          key: ValueKey('home-account-line-${account.id}'),
          constraints: const BoxConstraints(minHeight: 52),
          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(14)),
          child: Row(
            children: [
              SizedBox(
                width: 26,
                height: 26,
                child: Center(
                  child: LedgerIcon(
                    icon: account.type,
                    color: accent,
                    size: 18,
                    fallback: account.isDebt
                        ? Icons.credit_card_outlined
                        : Icons.account_balance_wallet_outlined,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      account.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      account.isArchived ? '$typeLabel · 已归档' : typeLabel,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Text(
                _formatCurrency(account.currentBalance),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.titleSmall?.copyWith(
                  color: account.isDebt ? financeColors.expense : null,
                  fontWeight: FontWeight.w600,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

List<Account> _prioritizedHomeAccounts(List<Account> accounts) {
  final indexed = accounts.indexed.toList();
  indexed.sort((left, right) {
    final leftAccount = left.$2;
    final rightAccount = right.$2;
    final leftScore = _homeAccountPriority(leftAccount);
    final rightScore = _homeAccountPriority(rightAccount);
    final scoreCompare = rightScore.compareTo(leftScore);
    if (scoreCompare != 0) {
      return scoreCompare;
    }
    final balanceCompare = rightAccount.currentBalance.abs().compareTo(
      leftAccount.currentBalance.abs(),
    );
    if (balanceCompare != 0) {
      return balanceCompare;
    }
    return left.$1.compareTo(right.$1);
  });
  return indexed.map((entry) => entry.$2).toList();
}

int _homeAccountPriority(Account account) {
  var score = 0;
  if (account.currentBalance.abs() > 0.005) {
    score += 4;
  }
  if (account.isDebt) {
    score += 2;
  }
  if (account.type == 'cash' || account.type == 'bank') {
    score += 1;
  }
  return score;
}

class _BudgetInfoItem extends StatelessWidget {
  const _BudgetInfoItem({
    required this.icon,
    required this.color,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final Color color;
  final String label;
  final String value;

  /// 构建预算信息项。
  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      constraints: const BoxConstraints(minHeight: 62),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHigh,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Icon(icon, color: color, size: 18),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: colorScheme.onSurfaceVariant,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.right,
            style: Theme.of(context).textTheme.titleSmall?.copyWith(
              fontWeight: FontWeight.w600,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _EmptyCardLine extends StatelessWidget {
  const _EmptyCardLine({required this.text});

  final String text;

  /// 构建卡片空状态文本。
  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Text(
        text,
        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
          color: Theme.of(context).colorScheme.outline,
        ),
      ),
    );
  }
}

/// 格式化人民币金额。
String _formatCurrency(double value) {
  return formatMoney(value);
}

IconData _transactionIcon(TransactionType type) {
  return switch (type) {
    TransactionType.income => Icons.south_west_rounded,
    TransactionType.transfer => Icons.swap_horiz_rounded,
    TransactionType.expense => Icons.north_east_rounded,
  };
}

String _formatSignedTransactionAmount(TransactionItem item) {
  final prefix = switch (item.type) {
    TransactionType.income => '+',
    TransactionType.expense => '-',
    TransactionType.transfer => '',
  };
  return '$prefix${_formatCurrency(item.amount)}';
}
