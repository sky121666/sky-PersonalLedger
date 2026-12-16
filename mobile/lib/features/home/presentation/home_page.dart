import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/router/app_route_paths.dart';
import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/adaptive_page_container.dart';
import '../../../app/widgets/app_state_views.dart';
import '../../../app/widgets/finance_dashboard_widgets.dart';
import '../../../app/widgets/ledger_icon.dart';
import '../../../app/widgets/premium_surface.dart';
import '../../../core/formatters/money_formatter.dart';
import '../../ai/data/ai_report_repository.dart';
import '../../inventory/data/inventory_attention.dart';
import '../../lendings/data/lending_repository.dart';
import '../../reminders/data/reminder_repository.dart';
import '../../statistics/data/statistics_models.dart';
import '../../transactions/data/transaction_models.dart';
import '../../transactions/presentation/quick_transaction_identity.dart';
import '../../transactions/presentation/quick_transaction_sheet.dart';
import '../../transactions/presentation/transaction_spending_text.dart';
import '../../transactions/presentation/transaction_drilldown.dart';
import '../../transactions/presentation/widgets/transaction_category_badge.dart';
import '../data/home_layout.dart';
import '../data/home_preset.dart';
import '../data/home_repository.dart';
import 'widgets/home_budget_focus.dart';
import 'widgets/home_card_content.dart';
import 'widgets/home_card_spacing.dart';
import 'widgets/home_dashboard_widgets.dart';
import 'widgets/home_optional_cards.dart';
import 'widgets/home_preset_charts.dart';
import 'widgets/home_preset_picker.dart';
import 'widgets/home_recent_activity.dart';
import 'widgets/home_flow_card.dart';

class HomePage extends ConsumerStatefulWidget {
  const HomePage({super.key, this.clock = DateTime.now});

  final DateTime Function() clock;

  @override
  ConsumerState<HomePage> createState() => _HomePageState();
}

class _HomePageState extends ConsumerState<HomePage> {
  StatisticsPeriod _selectedPeriod = StatisticsPeriod.month;
  bool _private = false;

  /// 构建首页概览页面。
  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final now = widget.clock();
    final query = HomeSummaryQuery(
      month: _formatPeriodMonth(now),
      period: _selectedPeriod,
    );
    final summaryState = ref.watch(homeSummaryByPeriodProvider(query));

    final preset = ref.watch(homePresetProvider).value;
    final titleStyle = Theme.of(context).textTheme.titleLarge
        ?.copyWith(fontWeight: FontWeight.w700);
    Future<void> refresh() async {
      final preferences = ref.read(homePresetProvider.notifier).reload();
      final active = ref.read(homePresetProvider).value;
      if (!_private && active != null) {
        final cards = ref.read(homeLayoutProvider(active)).visible;
        if (cards.contains(HomeLayoutCard.inventory)) {
          ref.invalidate(inventoryOverviewProvider);
          ref.invalidate(inventorySnoozesProvider);
          ref.invalidate(homeInventoryProvider);
        }
        if (cards.contains(HomeLayoutCard.ai)) {
          ref.invalidate(aiReportsProvider);
        }
        if (cards.contains(HomeLayoutCard.lending)) {
          ref.invalidate(lendingDashboardProvider);
        }
        if (cards.contains(HomeLayoutCard.reminders)) {
          ref.invalidate(reminderDashboardProvider);
        }
      }
      final latest = HomeSummaryQuery(
        month: _formatPeriodMonth(widget.clock()),
        period: _selectedPeriod,
      );
      // The home tab can stay mounted across a month or year boundary.
      if (latest != query) setState(() {});
      await Future.wait<void>([
        preferences,
        ref.refresh(homeSummaryByPeriodProvider(latest).future).then((_) {}),
      ]);
    }

    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 56,
        titleSpacing: 16,
        centerTitle: false,
        actionsIconTheme: IconThemeData(
          color: colorScheme.onSurfaceVariant,
          size: 21,
        ),
        actions: [
          IconButton(
            key: const ValueKey('home-toggle-amounts'),
            tooltip: _private ? '显示首页金额' : '隐藏首页金额',
            onPressed: () => setState(() => _private = !_private),
            icon: Icon(
              _private
                  ? Icons.visibility_off_outlined
                  : Icons.visibility_outlined,
              size: 21,
            ),
          ),
          HomePresetButton(
            accounts: summaryState.value?.accounts.activeAccounts ?? const [],
          ),
          const SizedBox(width: 8),
        ],
        title: preset == null
            ? Text('首页', style: titleStyle)
            : PopupMenuButton<StatisticsPeriod>(
                key: const ValueKey('home-period-selector'),
                tooltip: '统计周期',
                initialValue: _selectedPeriod,
                onSelected: (period) =>
                    setState(() => _selectedPeriod = period),
                itemBuilder: (_) => [
                  for (final p in StatisticsPeriod.values)
                    PopupMenuItem(value: p, child: Text(p.label)),
                ],
                child: SizedBox(
                  height: 48,
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: Text(
                          _selectedPeriod == StatisticsPeriod.month
                              ? '${now.year}年${now.month}月'
                              : _selectedPeriod.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: titleStyle,
                        ),
                      ),
                      Icon(
                        Icons.expand_more_rounded,
                        size: 20,
                        color: colorScheme.onSurfaceVariant,
                      ),
                    ],
                  ),
                ),
              ),
      ),
      body: summaryState.when(
        loading: () => const AppLoadingView(message: '正在加载首页数据...'),
        error: (error, stackTrace) => _HomeErrorView(
          message: '首页数据加载失败',
          onRefresh: refresh,
          onRetry: () => ref.invalidate(homeSummaryByPeriodProvider(query)),
        ),
        data: (summary) => _HomeContent(
          summary: summary,
          today: now,
          hideAmounts: _private,
          preset: preset,
          query: query,
          onPeriodChanged: (value) {
            setState(() => _selectedPeriod = value);
          },
          onRefresh: refresh,
        ),
      ),
    );
  }
}

class _HomeContent extends ConsumerWidget {
  const _HomeContent({
    required this.summary,
    required this.today,
    required this.hideAmounts,
    required this.preset,
    required this.query,
    required this.onPeriodChanged,
    required this.onRefresh,
  });

  final HomeSummary summary;
  final DateTime today;
  final bool hideAmounts;
  final HomePreset? preset;
  final HomeSummaryQuery query;
  final ValueChanged<StatisticsPeriod> onPeriodChanged;
  final Future<void> Function() onRefresh;

  /// 构建首页数据内容。
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final selectedPeriod = query.period;
    final accounts = summary.accounts.activeAccounts;
    final visibleAccounts = _prioritizedHomeAccounts(
      accounts
          .where((account) => account.currentBalance.abs() > 0.005)
          .toList(),
    ).take(2).toList();
    // 预算数据来自当月口径，非当月不展示，避免混入其它周期的结余。
    final showBudget =
        selectedPeriod == StatisticsPeriod.month &&
        summary.budgetSummary.shouldDisplay;
    final current = selectedPeriod == StatisticsPeriod.month;
    final layout = preset == null
        ? null
        : ref.watch(homeLayoutProvider(preset!));
    final activityFirst = current && preset == HomePreset.transactions;
    final previousTrend =
        !hideAmounts &&
            current &&
            today.day < 7 &&
            layout?.visible.contains(HomeLayoutCard.activity) == true
        ? ref
              .watch(
                homePreviousTrendProvider((
                  summary: query,
                  month: _formatPeriodMonth(
                    DateTime(today.year, today.month - 1),
                  ),
                )),
              )
              .asData
              ?.value
        : null;
    HomeFlowCard flow(bool dense) => HomeFlowCard(
      month: query.month,
      recent:
          current &&
              layout != null &&
              !hideAmounts &&
              !layout.visible.contains(HomeLayoutCard.activity)
          ? recentExpenseDays(summary.trend, null, today)
          : const [],
      overview: summary.overview,
      selectedPeriod: selectedPeriod,
      onPeriodChanged: preset == null ? onPeriodChanged : null,
      compact: dense,
      leadExpense: activityFirst,
    );
    final recent = _TransactionsOverviewCard(
      recentItems: summary.recentTransactions,
      previewCount: activityFirst
          ? 5
          : preset == null
          ? 3
          : 2,
    );
    void budgets() => context.push(AppRoutePaths.budgets);
    void statistics() => context.push(AppRoutePaths.statistics);

    /// 预设月度区里的一张卡；数据不适用时返回 null，整卡不占行。
    Widget? monthlyCard(HomeCardSlot slot, bool dense) {
      final card = slot.card;
      switch (card) {
        case HomeLayoutCard.flow:
          return flow(dense);
        case HomeLayoutCard.spending:
          if (!current) return null;
          return ref
              .watch(homeSpendingProvider(query))
              .when(
                data: (data) => data == null
                    ? null
                    : HomeSpendingBreakdown(
                        data: data,
                        month: query.month,
                        onTap: statistics,
                      ),
                loading: () => null,
                error: (_, _) => _PanelRetry(
                  label: '支出去向',
                  retry: () => ref.invalidate(homeSpendingProvider(query)),
                ),
              );
        case HomeLayoutCard.budget:
          return showBudget
              ? _BudgetSummaryCard(
                  summary: summary.budgetSummary,
                  condensed: dense,
                )
              : null;
        case HomeLayoutCard.budgetFocus:
          if (!current) return null;
          return HomeBudgetFocus(
            summary: summary.budgetSummary,
            onTap: budgets,
          );
        case HomeLayoutCard.categoryBudgets:
          if (!current) return null;
          return ref
              .watch(homeCategoryBudgetsProvider(query))
              .when(
                data: (items) => HomeCategoryBudgets(
                  budgets: items,
                  month:
                      summary.budgetSummary.metadata?.currentMonth ??
                      query.month,
                  onTap: budgets,
                ),
                loading: () => null,
                error: (_, _) => _PanelRetry(
                  label: '分类预算',
                  retry: () =>
                      ref.invalidate(homeCategoryBudgetsProvider(query)),
                ),
              );
        case HomeLayoutCard.activity:
          if (!current) return null;
          return HomeRecentActivity(
            now: today,
            trend: summary.trend,
            previousTrend: previousTrend,
            recent: summary.recentTransactions,
            onStatistics: statistics,
            onDayTap: (day) => openTransactionDrilldown(
              context,
              source: 'home',
              month: day.substring(0, 7),
              day: day,
            ),
          );
        case HomeLayoutCard.recent:
          return recent;
        case HomeLayoutCard.trend:
          return summary.trend.items.isEmpty
              ? null
              : _HomeTrendCard(
                  trend: summary.trend,
                  period: selectedPeriod,
                  month: query.month,
                );
        case HomeLayoutCard.assets:
          return _NetAssetsCard(accounts: summary.accounts);
        case HomeLayoutCard.accounts:
          return visibleAccounts.isEmpty
              ? null
              : _AccountOverviewCard(
                  accounts: visibleAccounts,
                  totalCount: accounts.length,
                );
        case HomeLayoutCard.family:
          if (summary.familySummaryUnavailable) {
            return _FamilySummaryUnavailableNotice(onRetry: onRefresh);
          }
          return summary.familySummary.totalExpense > 0 ||
                  summary.familySummary.members.isNotEmpty
              ? FamilyHomeSummaryCard(summary: summary.familySummary)
              : null;
        case HomeLayoutCard.calendar:
          return current
              ? HomeCalendarCard(
                  trend: summary.trend,
                  month: query.month,
                  today: today,
                )
              : null;
        case HomeLayoutCard.account:
          return HomeAccountCard(
            accounts: summary.accounts,
            accountId: slot.accountId,
          );
        case HomeLayoutCard.inventory:
          return HomeInventoryCard.visible(ref);
        case HomeLayoutCard.reminders:
          return const HomeRemindersCard();
        case HomeLayoutCard.lending:
        case HomeLayoutCard.ai:
          return HomeReportCard(card: card);
      }
    }

    const legacy = [
      HomeLayoutCard.flow,
      HomeLayoutCard.budget,
      HomeLayoutCard.trend,
      HomeLayoutCard.recent,
      HomeLayoutCard.assets,
      HomeLayoutCard.accounts,
      HomeLayoutCard.family,
    ];
    final cards = <({bool small, Widget child})>[];
    for (final slot in layout?.slots ?? legacy.map(HomeCardSlot.new)) {
      final card = slot.card;
      if (layout?.isHidden(card) == true) continue;
      if (!current &&
          const {
            HomeLayoutCard.calendar,
            HomeLayoutCard.activity,
            HomeLayoutCard.budget,
            HomeLayoutCard.budgetFocus,
            HomeLayoutCard.categoryBudgets,
            HomeLayoutCard.spending,
          }.contains(card)) {
        continue;
      }
      final dense =
          (slot.density ?? layout?.density) == HomeLayoutDensity.compact;
      if (hideAmounts && card == HomeLayoutCard.inventory) continue;
      final child = hideAmounts
          ? PrivateHomeCard(card)
          : monthlyCard(slot, dense);
      if (child != null) {
        final small =
            dense &&
            !const {
              HomeLayoutCard.inventory,
              HomeLayoutCard.flow,
              HomeLayoutCard.trend,
              HomeLayoutCard.calendar,
              HomeLayoutCard.activity,
              HomeLayoutCard.recent,
            }.contains(card);
        cards.add((
          small: small,
          child: HomeCardSpacing(
            key: ValueKey('home-slot-${slot.id}'),
            expanded: layout != null && !dense,
            child: child,
          ),
        ));
      }
    }

    return RefreshIndicator(
      onRefresh: onRefresh,
      child: AdaptivePageContainer(
        bottomSafeArea: false,
        padding: EdgeInsets.fromLTRB(14, preset == null ? 16 : 4, 14, 0),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final screen = MediaQuery.sizeOf(context);
            final pair =
                screen.shortestSide >= 600 &&
                screen.width > screen.height &&
                constraints.maxWidth >= 760 &&
                MediaQuery.textScalerOf(context).scale(16) <= 20;
            final rows = <Widget>[];
            for (var i = 0; i < cards.length; i++) {
              final first = cards[i];
              if (pair &&
                  first.small &&
                  i + 1 < cards.length &&
                  cards[i + 1].small) {
                rows.add(
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(child: first.child),
                      const SizedBox(width: 12),
                      Expanded(child: cards[++i].child),
                    ],
                  ),
                );
              } else {
                rows.add(first.child);
              }
            }
            if (rows.isEmpty) {
              rows.add(
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 32),
                  child: Center(child: Text('本期暂无可显示的卡片')),
                ),
              );
            }
            return ListView.builder(
              key: ValueKey((preset, hideAmounts)),
              physics: const AlwaysScrollableScrollPhysics(),
              padding: EdgeInsets.only(
                bottom: MediaQuery.paddingOf(context).bottom + 24,
              ),
              itemCount: rows.length,
              itemBuilder: (context, index) => Padding(
                padding: EdgeInsets.only(
                  bottom: index == rows.length - 1 ? 0 : 10,
                ),
                child: rows[index],
              ),
            );
          },
        ),
      ),
    );
  }
}

class _PanelRetry extends StatelessWidget {
  const _PanelRetry({required this.label, required this.retry});
  final String label;
  final VoidCallback retry;

  @override
  Widget build(BuildContext context) => TextButton.icon(
    onPressed: retry,
    icon: const Icon(Icons.refresh_rounded),
    label: Text('重新加载$label'),
  );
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
        padding: HomeCardSpacing.padding(context),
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
                    style: Theme.of(context).textTheme.titleSmall
                        ?.copyWith(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '其他账本数据仍可正常使用',
                    style: Theme.of(context).textTheme.bodySmall
                        ?.copyWith(color: colorScheme.onSurfaceVariant),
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

class _HomeTrendCard extends StatelessWidget {
  const _HomeTrendCard({
    required this.trend,
    required this.period,
    required this.month,
  });

  final String month;

  final TrendResponse trend;
  final StatisticsPeriod period;

  @override
  Widget build(BuildContext context) {
    final financeColors = AppTheme.financeColors(context);
    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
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
                  style: Theme.of(context).textTheme.titleMedium
                      ?.copyWith(fontWeight: FontWeight.w600),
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
            onDayTap: period != StatisticsPeriod.month
                ? null
                : (index) => openTrendDay(
                    context,
                    source: 'home',
                    month: month,
                    item: trend.items[index],
                  ),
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
  const _TransactionsOverviewCard({
    required this.recentItems,
    required this.previewCount,
  });

  final int previewCount;

  final List<TransactionItem> recentItems;

  @override
  Widget build(BuildContext context) {
    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
      accentColor: AppTheme.financeColors(context).asset,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                Icons.receipt_long_outlined,
                size: 18,
                color: Theme.of(context).colorScheme.primary,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '最近交易',
                  style: Theme.of(context).textTheme.titleMedium
                      ?.copyWith(fontWeight: FontWeight.w700),
                ),
              ),
              IconButton(
                key: const ValueKey('home-recent-transactions-all'),
                onPressed: () => context.push(AppRoutePaths.transactions),
                alignment: Alignment.centerRight,
                padding: EdgeInsets.zero,
                icon: const Icon(Icons.chevron_right_rounded, size: 20),
                tooltip: '查看全部明细',
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (recentItems.isEmpty)
            const _HomeEmptyLine(text: '还没有交易')
          else
            for (final entry in recentItems.take(previewCount).indexed) ...[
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
    final transactionIcon = TransactionCategoryBadge(
      item: item,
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
                      style: Theme.of(context).textTheme.bodyMedium
                          ?.copyWith(fontWeight: FontWeight.w700),
                    ),
                  ),
                  Expanded(
                    child: Align(
                      alignment: Alignment.centerRight,
                      child: FittedBox(
                        alignment: Alignment.centerRight,
                        fit: BoxFit.scaleDown,
                        child: Text(
                          _formatSignedTransactionAmount(item),
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(
                                color: color,
                                fontWeight: FontWeight.w600,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              if (subtitle.isNotEmpty) ...[
                const SizedBox(height: 4),
                Padding(
                  padding: const EdgeInsets.only(left: 40),
                  child: Text(
                    subtitle,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall
                        ?.copyWith(color: colorScheme.onSurfaceVariant),
                  ),
                ),
              ],
              if (spendingText.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(
                  spendingText,
                  key: ValueKey('home-transaction-spending-${item.id}'),
                  style: Theme.of(context).textTheme.bodySmall
                      ?.copyWith(color: colorScheme.onSurfaceVariant),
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
  if (remark.isNotEmpty && remark != item.displayTitle) {
    return remark;
  }
  final account = item.account?.name ?? '';
  return account == item.displayTitle ? '' : account;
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
        style: Theme.of(context).textTheme.bodyMedium
            ?.copyWith(color: Theme.of(context).colorScheme.outline),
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
      padding: HomeCardSpacing.padding(
        context,
        const EdgeInsets.fromLTRB(14, 12, 14, 12),
      ),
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
                    style: Theme.of(context).textTheme.titleMedium
                        ?.copyWith(fontWeight: FontWeight.w600),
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
  const _BudgetSummaryCard({required this.summary, required this.condensed});

  final bool condensed;

  final BudgetSummary summary;

  /// 构建预算摘要卡片：标题 + 结余主值 + 紧凑明细 + 可见进度条。
  @override
  Widget build(BuildContext context) {
    final hasBudget = summary.hasKnownAllowance;
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final tier = summary.remainingTier;
    final isOver = tier == 'over';
    final accent = isOver
        ? colorScheme.error
        : summary.isNearLimit || tier == 'exhausted'
        ? financeColors.warning
        : financeColors.brand;
    final remaining = summary.remainingAmount;
    final mainValue = switch (tier) {
      'over' => '超支 ${_formatCurrency((remaining ?? 0).abs())}',
      'exhausted' => '刚好用完',
      _ =>
        hasBudget
            ? '剩余 ${_formatCurrency(remaining ?? 0)}'
            : (summary.basisLabel ?? '额度未知'),
    };
    final compact = hasBudget
        ? '已用 ${_formatCurrency(summary.totalSpent)} / '
              '${_formatCurrency(summary.totalAmount!)} · '
              '剩 ${summary.daysRemaining} 天'
              "${tier == null && summary.dailyAvailable != null ? ' · 日可用 ${_formatCurrency(summary.dailyAvailable!)}' : ''}"
        : '已用 ${_formatCurrency(summary.totalSpent)}';
    final hints = <String>[
      if (hasBudget &&
          summary.basisLabel != null &&
          (!condensed || summary.scopeBasis != 'recorded'))
        summary.basisLabel!,
      if (hasBudget && summary.isNearLimit && !isOver) '接近额度',
    ];

    return Semantics(
      container: true,
      label: '预算摘要，$mainValue，$compact',
      child: PremiumSurface(
        key: const ValueKey('home-budget-summary-card'),
        onTap: () => context.push(AppRoutePaths.budgets),
        accentColor: accent,
        padding: EdgeInsets.symmetric(
          horizontal: 16,
          vertical: condensed ? 12 : 16,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                if (condensed) ...[
                  Icon(
                    Icons.track_changes_rounded,
                    size: 18,
                    color: colorScheme.primary,
                  ),
                  const SizedBox(width: 6),
                ],
                Text(
                  condensed ? '预算' : '预算摘要',
                  style: Theme.of(context).textTheme.titleMedium
                      ?.copyWith(fontWeight: FontWeight.w700),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Align(
                    alignment: Alignment.centerRight,
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        mainValue,
                        textAlign: TextAlign.right,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(
                              color: accent,
                              fontWeight: FontWeight.w700,
                              fontFeatures: const [
                                FontFeature.tabularFigures(),
                              ],
                            ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            if (condensed && hasBudget) ...[
              HomeBudgetPaceBar(summary: summary, showCaption: false),
              const SizedBox(height: 4),
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                spacing: 10,
                runSpacing: 4,
                children: [
                  Text(
                    tier == null && summary.dailyAvailable != null
                        ? '日可用 ${_formatCurrency(summary.dailyAvailable!)}'
                        : '已用 ${_formatCurrency(summary.totalSpent)}',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  if (summary.daysRemaining > 0)
                    Text(
                      '剩 ${summary.daysRemaining} 天',
                      style: Theme.of(context).textTheme.bodySmall
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                ],
              ),
            ] else
              Text(
                compact,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: colorScheme.onSurfaceVariant,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            if (hints.isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(
                hints.join(' · '),
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: summary.isNearLimit && !isOver
                      ? financeColors.warning
                      : colorScheme.onSurfaceVariant,
                ),
              ),
            ],
            if (!condensed && summary.metadata?.month.isNotEmpty == true) ...[
              const SizedBox(height: 2),
              Text(
                summary.metadata!.month,
                style: Theme.of(context).textTheme.labelSmall
                    ?.copyWith(color: colorScheme.outline),
              ),
            ],
            if (hasBudget) ...[
              if (!condensed) ...[
                const SizedBox(height: 10),
                HomeBudgetPaceBar(summary: summary),
              ],
              if (summary.overBudgetCategories.isNotEmpty) ...[
                const SizedBox(height: 10),
                _BudgetCategoryAlert(categories: summary.overBudgetCategories),
              ],
            ],
          ],
        ),
      ),
    );
  }
}

class _BudgetCategoryAlert extends StatelessWidget {
  const _BudgetCategoryAlert({required this.categories});

  final List<OverBudgetCategory> categories;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final hasOver = categories.any((item) => item.isOver);
    final hasNotice = categories.any((item) => item.isNear || item.isExhausted);
    final accent = hasOver
        ? colorScheme.error
        : hasNotice
        ? AppTheme.financeColors(context).warning
        : colorScheme.outline;
    final title = hasOver ? '超支提醒' : '预算提醒';
    final details = categories
        .map((item) {
          final suffix = switch (item.status) {
            'over' =>
              item.overAmount != null && item.overAmount! > 0
                  ? '（超支 ${_formatCurrency(item.overAmount!)}）'
                  : '（超支）',
            'exhausted' => '（刚好用完）',
            'near' => '（接近额度）',
            // 旧接口无状态字段时不臆测，避免把接近额度误报成超支。
            _ => '',
          };
          return '${item.name}$suffix';
        })
        .join('、');
    final text = '$title：$details';

    return Semantics(
      container: true,
      label: text,
      child: Container(
        key: const ValueKey('home-budget-category-alert'),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: Color.alphaBlend(
            accent.withValues(alpha: hasOver ? 0.08 : 0.06),
            colorScheme.surface,
          ),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: accent.withValues(alpha: 0.18)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(
              hasOver
                  ? Icons.warning_amber_rounded
                  : Icons.info_outline_rounded,
              color: accent,
              size: 18,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                text,
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: hasOver ? accent : colorScheme.onSurface,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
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
      padding: HomeCardSpacing.padding(
        context,
        const EdgeInsets.fromLTRB(14, 12, 14, 12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '账户概览',
                  style: Theme.of(context).textTheme.titleMedium
                      ?.copyWith(fontWeight: FontWeight.w600),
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
                      style: Theme.of(context).textTheme.titleSmall
                          ?.copyWith(fontWeight: FontWeight.w600),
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
        style: Theme.of(context).textTheme.bodyMedium
            ?.copyWith(color: Theme.of(context).colorScheme.outline),
      ),
    );
  }
}

/// 格式化人民币金额。
String _formatCurrency(double value) {
  return formatMoney(value);
}

String _formatSignedTransactionAmount(TransactionItem item) {
  final prefix = switch (item.type) {
    TransactionType.income => '+',
    TransactionType.expense => '-',
    TransactionType.transfer => '',
  };
  return '$prefix${_formatCurrency(item.amount)}';
}
