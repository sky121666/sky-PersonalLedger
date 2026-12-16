import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/formatters/money_formatter.dart';

import '../../../app/theme/app_theme.dart';
import '../../../app/theme/motion_tokens.dart';
import '../../../app/widgets/adaptive_page_container.dart';
import '../../../app/widgets/app_state_views.dart';
import '../../../app/widgets/finance_dashboard_widgets.dart';
import '../../../app/widgets/ledger_icon.dart' show ledgerCategoryColor;
import '../../../app/widgets/premium_surface.dart';
import '../../transactions/presentation/transaction_drilldown.dart';
import '../data/statistics_comparison.dart';
import '../data/statistics_models.dart';
import '../data/statistics_repository.dart';

part 'category_ring.dart';

class MobileStatisticsPage extends ConsumerStatefulWidget {
  const MobileStatisticsPage({super.key});

  @override
  ConsumerState<MobileStatisticsPage> createState() =>
      _MobileStatisticsPageState();
}

class _MobileStatisticsPageState extends ConsumerState<MobileStatisticsPage> {
  late DateTime _selectedMonth;
  StatisticsPeriod _selectedPeriod = StatisticsPeriod.month;
  String _categoryType = 'expense';

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _selectedMonth = DateTime(now.year, now.month);
  }

  String get _selectedMonthKey => _formatMonth(_selectedMonth);

  String get _previousMonthKey =>
      _formatMonth(DateTime(_selectedMonth.year, _selectedMonth.month - 1));

  @override
  Widget build(BuildContext context) {
    final query = StatisticsDashboardQuery(
      month: _selectedMonthKey,
      period: _selectedPeriod,
      categoryType: _categoryType,
    );
    final dashboardState = ref.watch(statisticsDashboardProvider(query));
    // 比较只在月度视图启用，且独立于主查询：加载失败或仍在请求时只隐藏
    // 比较条，不影响已经可用的统计面板。
    final previousTrendState =
        _selectedPeriod == StatisticsPeriod.month &&
            dashboardState.asData != null
        ? ref.watch(statisticsPreviousTrendProvider(_previousMonthKey))
        : null;
    final selectedMonthKey = _selectedMonthKey;
    final previousMonthKey = _previousMonthKey;
    final drilldownEnabled = _selectedPeriod == StatisticsPeriod.month;

    return Scaffold(
      appBar: AppBar(
        toolbarHeight: math.max(
          56,
          MediaQuery.textScalerOf(context).scale(22) * 1.4,
        ),
        titleSpacing: 16,
        centerTitle: false,
        title: Row(
          children: [
            ConstrainedBox(
              constraints: BoxConstraints(
                maxWidth: MediaQuery.sizeOf(context).width * .32,
              ),
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  '统计',
                  style: Theme.of(context).textTheme.titleLarge
                      ?.copyWith(fontWeight: FontWeight.w700),
                ),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Align(
                alignment: Alignment.centerRight,
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    maxWidth: MediaQuery.textScalerOf(context).scale(14) > 18
                        ? 240
                        : 180,
                  ),
                  child: _StatisticsPeriodSelector(
                    selectedPeriod: _selectedPeriod,
                    onChanged: (value) =>
                        setState(() => _selectedPeriod = value),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
      body: dashboardState.when(
        loading: () => const _StatisticsLoadingView(),
        error: (error, _) => _StatisticsErrorView(
          message: '统计数据加载失败',
          onRetry: () => ref.invalidate(statisticsDashboardProvider(query)),
          onRefresh: () =>
              ref.refresh(statisticsDashboardProvider(query).future),
        ),
        data: (dashboard) => _StatisticsContent(
          dashboard: dashboard,
          selectedMonth: _selectedMonth,
          selectedPeriod: _selectedPeriod,
          categoryType: _categoryType,
          monthKey: selectedMonthKey,
          comparison: drilldownEnabled
              ? samePeriodComparison(
                  selectedMonth: selectedMonthKey,
                  previousMonth: previousMonthKey,
                  currentItems: dashboard.trend.items,
                  previousItems: previousTrendState?.asData?.value?.items,
                  today: DateTime.now(),
                )
              : null,
          onPreviousMonth: _goPreviousMonth,
          onNextMonth: _canGoNextMonth ? _goNextMonth : null,
          onCategoryTypeChanged: (value) {
            setState(() => _categoryType = value);
          },
          onRefresh: () =>
              ref.refresh(statisticsDashboardProvider(query).future),
        ),
      ),
    );
  }

  bool get _canGoNextMonth {
    if (_selectedPeriod == StatisticsPeriod.history) {
      return false;
    }
    final now = DateTime.now();
    final currentAnchor = _selectedPeriod == StatisticsPeriod.year
        ? DateTime(now.year)
        : DateTime(now.year, now.month);
    final selectedAnchor = _selectedPeriod == StatisticsPeriod.year
        ? DateTime(_selectedMonth.year)
        : _selectedMonth;
    return selectedAnchor.isBefore(currentAnchor);
  }

  void _goPreviousMonth() {
    setState(() {
      _selectedMonth = _selectedPeriod == StatisticsPeriod.year
          ? DateTime(_selectedMonth.year - 1, _selectedMonth.month)
          : DateTime(_selectedMonth.year, _selectedMonth.month - 1);
    });
  }

  void _goNextMonth() {
    if (!_canGoNextMonth) {
      return;
    }
    setState(() {
      _selectedMonth = _selectedPeriod == StatisticsPeriod.year
          ? DateTime(_selectedMonth.year + 1, _selectedMonth.month)
          : DateTime(_selectedMonth.year, _selectedMonth.month + 1);
    });
  }
}

class _StatisticsContent extends StatelessWidget {
  const _StatisticsContent({
    required this.dashboard,
    required this.selectedMonth,
    required this.selectedPeriod,
    required this.categoryType,
    required this.monthKey,
    required this.comparison,
    required this.onPreviousMonth,
    required this.onNextMonth,
    required this.onCategoryTypeChanged,
    required this.onRefresh,
  });

  final StatisticsDashboard dashboard;
  final DateTime selectedMonth;
  final StatisticsPeriod selectedPeriod;
  final String categoryType;
  final String monthKey;
  final SamePeriodComparison? comparison;
  final VoidCallback onPreviousMonth;
  final VoidCallback? onNextMonth;
  final ValueChanged<String> onCategoryTypeChanged;
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context) {
    final rows = [
      _MonthHeader(
        selectedMonth: selectedMonth,
        selectedPeriod: selectedPeriod,
        overview: dashboard.overview,
        onPreviousMonth: onPreviousMonth,
        onNextMonth: onNextMonth,
        comparison: comparison,
      ),
      const SizedBox(height: 12),
      _TrendCard(
        key: ValueKey((selectedPeriod, monthKey)),
        trend: dashboard.trend,
        period: selectedPeriod,
        monthKey: monthKey,
        drilldownEnabled: selectedPeriod == StatisticsPeriod.month,
      ),
      const SizedBox(height: 12),
      _CategoryRankCard(
        key: ValueKey((selectedPeriod, monthKey, categoryType)),
        response: dashboard.categories,
        period: selectedPeriod,
        categoryType: categoryType,
        monthKey: monthKey,
        drilldownEnabled: selectedPeriod == StatisticsPeriod.month,
        onCategoryTypeChanged: onCategoryTypeChanged,
      ),
    ];

    return RefreshIndicator(
      onRefresh: onRefresh,
      child: AdaptivePageContainer(
        bottomSafeArea: false,
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
        child: SingleChildScrollView(
          key: const PageStorageKey<String>('statistics-scroll'),
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.only(
            bottom: MediaQuery.paddingOf(context).bottom + 16,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: rows,
          ),
        ),
      ),
    );
  }
}

class _StatisticsErrorView extends StatelessWidget {
  const _StatisticsErrorView({
    required this.message,
    required this.onRetry,
    required this.onRefresh,
  });

  final String message;
  final VoidCallback onRetry;
  final Future<void> Function() onRefresh;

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

class _StatisticsLoadingView extends StatelessWidget {
  const _StatisticsLoadingView();

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return AdaptivePageContainer(
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        children: [
          DecoratedBox(
            decoration: BoxDecoration(
              color: colorScheme.surface,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: colorScheme.outlineVariant),
            ),
            child: const Padding(
              padding: EdgeInsets.all(14),
              child: LinearProgressIndicator(minHeight: 3),
            ),
          ),
        ],
      ),
    );
  }
}

class _MonthHeader extends StatelessWidget {
  const _MonthHeader({
    required this.selectedMonth,
    required this.selectedPeriod,
    required this.overview,
    required this.onPreviousMonth,
    required this.onNextMonth,
    required this.comparison,
  });

  final DateTime selectedMonth;
  final StatisticsPeriod selectedPeriod;
  final StatisticsOverviewData overview;
  final VoidCallback onPreviousMonth;
  final VoidCallback? onNextMonth;
  final SamePeriodComparison? comparison;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final previousAnchor = selectedPeriod == StatisticsPeriod.year
        ? DateTime(selectedMonth.year - 1, selectedMonth.month)
        : DateTime(selectedMonth.year, selectedMonth.month - 1);
    final nextAnchor = selectedPeriod == StatisticsPeriod.year
        ? DateTime(selectedMonth.year + 1, selectedMonth.month)
        : DateTime(selectedMonth.year, selectedMonth.month + 1);
    return PremiumSurface(
      key: const ValueKey('statistics-period-header'),
      accentColor: colorScheme.primary,
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(
                '结余',
                style: Theme.of(context).textTheme.labelLarge
                    ?.copyWith(color: colorScheme.onSurfaceVariant),
              ),
              Expanded(
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    if (selectedPeriod != StatisticsPeriod.history)
                      IconButton(
                        key: ValueKey(
                          'statistics-previous-period-${previousAnchor.year}-${previousAnchor.month.toString().padLeft(2, '0')}',
                        ),
                        onPressed: onPreviousMonth,
                        iconSize: 20,
                        icon: const Icon(Icons.chevron_left),
                        tooltip:
                            '切换到 ${_periodAnchorLabel(previousAnchor, selectedPeriod)}',
                      ),
                    const SizedBox(width: 2),
                    Flexible(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 44),
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(
                            _periodAnchorLabel(selectedMonth, selectedPeriod),
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(
                                  fontFeatures: const [
                                    FontFeature.tabularFigures(),
                                  ],
                                ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 2),
                    if (selectedPeriod != StatisticsPeriod.history)
                      IconButton(
                        key: ValueKey(
                          'statistics-next-period-${nextAnchor.year}-${nextAnchor.month.toString().padLeft(2, '0')}',
                        ),
                        onPressed: onNextMonth,
                        iconSize: 20,
                        icon: const Icon(Icons.chevron_right),
                        tooltip:
                            '切换到 ${_periodAnchorLabel(nextAnchor, selectedPeriod)}',
                      ),
                  ],
                ),
              ),
            ],
          ),
          _StatisticsBalanceHero(
            value: _formatCurrency(overview.balance),
            metrics: [
              _StatisticsMetricData(
                label: '收入',
                value: _formatCurrency(overview.income),
                color: financeColors.income,
              ),
              _StatisticsMetricData(
                label: '支出',
                value: _formatCurrency(overview.expense),
                color: financeColors.expense,
              ),
            ],
          ),
          if (comparison != null) ...[
            const SizedBox(height: 8),
            _SamePeriodComparisonStrip(comparison: comparison!),
          ],
        ],
      ),
    );
  }
}

/// 周期切换：44 高触控区 + 紧凑内边距，窄屏或大字时由 [FittedBox] 收敛文案。
class _StatisticsPeriodSelector extends StatelessWidget {
  const _StatisticsPeriodSelector({
    required this.selectedPeriod,
    required this.onChanged,
  });

  final StatisticsPeriod selectedPeriod;
  final ValueChanged<StatisticsPeriod> onChanged;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Stack(
      key: const ValueKey('statistics-period-selector'),
      children: [
        Positioned.fill(
          child: AnimatedAlign(
            key: const ValueKey('statistics-period-indicator'),
            duration: MediaQuery.disableAnimationsOf(context)
                ? Duration.zero
                : MotionTokens.short,
            curve: MotionTokens.curveEmphasized,
            alignment: AlignmentDirectional(selectedPeriod.index - 1.0, 0),
            child: FractionallySizedBox(
              widthFactor: 1 / 3,
              heightFactor: 0.76,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: colorScheme.primary.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(10),
                ),
              ),
            ),
          ),
        ),
        Row(
          children: [
            for (final period in StatisticsPeriod.values)
              Expanded(
                child: _StatisticsPeriodOption(
                  key: ValueKey('statistics-period-option-${period.apiValue}'),
                  period: period,
                  selected: period == selectedPeriod,
                  onTap: () => onChanged(period),
                ),
              ),
          ],
        ),
      ],
    );
  }
}

class _StatisticsPeriodOption extends StatelessWidget {
  const _StatisticsPeriodOption({
    super.key,
    required this.period,
    required this.selected,
    required this.onTap,
  });

  final StatisticsPeriod period;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Semantics(
      button: true,
      selected: selected,
      label: period.label,
      onTap: onTap,
      child: ExcludeSemantics(
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(9),
          child: Container(
            constraints: const BoxConstraints(minHeight: 44),
            alignment: Alignment.center,
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                period.label,
                maxLines: 1,
                style: Theme.of(context).textTheme.labelLarge?.copyWith(
                  color: selected
                      ? colorScheme.primary
                      : colorScheme.onSurfaceVariant,
                  fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _StatisticsMetricData {
  const _StatisticsMetricData({
    required this.label,
    required this.value,
    required this.color,
  });

  final String label;
  final String value;
  final Color color;
}

class _StatisticsBalanceHero extends StatelessWidget {
  const _StatisticsBalanceHero({required this.value, required this.metrics});

  final String value;
  final List<_StatisticsMetricData> metrics;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final metricWidget = Wrap(
      spacing: 12,
      runSpacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        for (final metric in metrics) _StatisticsInlineMetric(data: metric),
      ],
    );
    return SizedBox(
      width: double.infinity,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              value,
              maxLines: 1,
              style: Theme.of(context).textTheme.displaySmall?.copyWith(
                color: colorScheme.onSurface,
                fontSize: 34,
                fontWeight: FontWeight.w700,
                letterSpacing: -1,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
          const SizedBox(height: 6),
          metricWidget,
        ],
      ),
    );
  }
}

/// 结余旁的收入/支出金额：与首页一致使用语义色和表格数字，保持低噪。
class _StatisticsInlineMetric extends StatelessWidget {
  const _StatisticsInlineMetric({required this.data});

  final _StatisticsMetricData data;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          data.label,
          style: Theme.of(context).textTheme.labelMedium?.copyWith(
            color: colorScheme.onSurfaceVariant,
            fontWeight: FontWeight.w500,
          ),
        ),
        const SizedBox(width: 4),
        Flexible(
          child: FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              data.value,
              maxLines: 1,
              style: Theme.of(context).textTheme.titleSmall?.copyWith(
                color: data.color,
                fontWeight: FontWeight.w600,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _TrendCard extends StatefulWidget {
  const _TrendCard({
    super.key,
    required this.trend,
    required this.period,
    required this.monthKey,
    required this.drilldownEnabled,
  });

  final TrendResponse trend;
  final StatisticsPeriod period;
  final String monthKey;
  final bool drilldownEnabled;

  @override
  State<_TrendCard> createState() => _TrendCardState();
}

class _TrendCardState extends State<_TrendCard> {
  String? _selectedDate;
  CashFlowSeries _series = CashFlowSeries.both;

  @override
  Widget build(BuildContext context) {
    final items = widget.trend.items;
    final period = widget.period;
    final drilldownEnabled = widget.drilldownEnabled;
    final monthKey = widget.monthKey;
    final active = items.where(
      (item) =>
          _series.showExpense && item.expense > 0 ||
          _series.showIncome && item.income > 0,
    );
    final selected =
        active.where((item) => item.date == _selectedDate).firstOrNull ??
        active.lastOrNull;
    // 没有正支出时不展示峰值，避免把全零支出日误标为「支出峰值」。
    final expenseItems = items.where((item) => item.expense > 0).toList();
    final peak = expenseItems.isEmpty
        ? null
        : expenseItems.reduce((a, b) => b.expense > a.expense ? b : a);

    return PremiumSurface(
      accentColor: Theme.of(context).colorScheme.primary,
      padding: const EdgeInsets.fromLTRB(14, 6, 14, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 8,
            children: [
              PopupMenuButton<CashFlowSeries>(
                key: const ValueKey('statistics-series'),
                initialValue: _series,
                tooltip: '切换趋势',
                onSelected: (value) => setState(() => _series = value),
                itemBuilder: (_) => [
                  for (final mode in CashFlowSeries.values)
                    PopupMenuItem(value: mode, child: Text(mode.label)),
                ],
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 48),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: Text(
                          _series.label,
                          style: Theme.of(context).textTheme.titleMedium
                              ?.copyWith(fontWeight: FontWeight.w600),
                        ),
                      ),
                      const Icon(Icons.expand_more_rounded, size: 18),
                    ],
                  ),
                ),
              ),
              if (peak != null && _series.showExpense)
                _ExpensePeakStrip(
                  date: peak.date,
                  amount: peak.expense,
                  period: period,
                  onTap: drilldownEnabled
                      ? () => openTransactionDrilldown(
                          context,
                          source: 'statistics',
                          month: monthKey,
                          day: peak.date,
                          type: 'expense',
                          label: _peakDateLabel(peak.date, period),
                        )
                      : null,
                ),
            ],
          ),
          const SizedBox(height: 6),
          if (active.isEmpty)
            _EmptyLine(
              text: switch (_series) {
                CashFlowSeries.both => '无趋势',
                CashFlowSeries.income => '暂无收入',
                CashFlowSeries.expense => '暂无支出',
              },
            )
          else
            CashFlowLineChart(
              height: 148,
              series: _series,
              selectedIndex: drilldownEnabled && selected != null
                  ? items.indexOf(selected)
                  : null,
              semanticLabel: drilldownEnabled
                  ? '${_series.label}，选择日期后可查看当日明细'
                  : null,
              onDayTap: !drilldownEnabled
                  ? null
                  : (index) =>
                        setState(() => _selectedDate = items[index].date),
              items: [
                for (final item in items)
                  CashFlowLineChartItem(
                    label: _trendLabel(item.date, period),
                    income: item.income,
                    expense: item.expense,
                  ),
              ],
            ),
          if (drilldownEnabled && selected != null)
            _DayReadout(
              item: selected,
              series: _series,
              onTap: _series != CashFlowSeries.both
                  ? () => openTransactionDrilldown(
                      context,
                      source: 'statistics',
                      month: monthKey,
                      day: selected.date,
                      type: _series.name,
                    )
                  : () => openTrendDay(
                      context,
                      source: 'statistics',
                      month: monthKey,
                      item: selected,
                    ),
            ),
        ],
      ),
    );
  }
}

/// 上月同期支出比较条。金额与百分比都基于分计算，视觉上保持低噪。
class _SamePeriodComparisonStrip extends StatelessWidget {
  const _SamePeriodComparisonStrip({required this.comparison});

  final SamePeriodComparison comparison;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final percent = comparison.percent;
    final isUp = percent != null && percent > 0;
    final isDown = percent != null && percent < 0;
    final deltaColor = isUp
        ? financeColors.expense
        : isDown
        ? financeColors.income
        : colorScheme.onSurfaceVariant;
    final deltaText = percent == null
        ? ''
        : isUp
        ? '较上月同期增加${_formatPercent(percent.abs())}'
        : isDown
        ? '较上月同期减少${_formatPercent(percent.abs())}'
        : '较上月同期持平';
    final summary =
        '截至 ${comparison.cutoffDay} 日支出 '
        '${_formatCurrency(comparison.currentExpense)} · 上月同期 '
        '${_formatCurrency(comparison.previousExpense)}';

    return Semantics(
      container: true,
      key: const ValueKey('statistics-same-period-comparison'),
      label: deltaText.isEmpty ? summary : '$summary，$deltaText',
      child: ExcludeSemantics(
        child: Wrap(
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 8,
          runSpacing: 4,
          children: [
            Text(
              summary,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
            if (percent != null)
              Container(
                key: const ValueKey('statistics-same-period-delta'),
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                decoration: BoxDecoration(
                  color: colorScheme.surfaceContainerHighest,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      isUp
                          ? Icons.arrow_upward_rounded
                          : isDown
                          ? Icons.arrow_downward_rounded
                          : Icons.remove,
                      size: 14,
                      color: deltaColor,
                    ),
                    const SizedBox(width: 2),
                    Text(
                      _formatPercent(percent.abs()),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: deltaColor,
                        fontWeight: FontWeight.w600,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// 支出峰值：突出显示支出最高日期与金额（统计页比首页更强调）。
class _ExpensePeakStrip extends StatelessWidget {
  const _ExpensePeakStrip({
    required this.date,
    required this.amount,
    required this.period,
    this.onTap,
  });

  final String date;
  final double amount;
  final StatisticsPeriod period;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final label = _peakDateLabel(date, period);
    return Semantics(
      container: true,
      button: onTap != null,
      key: const ValueKey('statistics-expense-peak'),
      label: '支出峰值 $label ${_formatCurrency(amount)}',
      onTap: onTap,
      child: ExcludeSemantics(
        child: InkWell(
          key: const ValueKey('statistics-expense-peak-drilldown'),
          onTap: onTap,
          borderRadius: BorderRadius.circular(12),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Wrap(
              runAlignment: WrapAlignment.center,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 6,
              children: [
                Text(
                  '支出峰值 · $label',
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Flexible(
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerRight,
                        child: Text(
                          _formatCurrency(amount),
                          maxLines: 1,
                          style: Theme.of(context).textTheme.titleSmall
                              ?.copyWith(
                                color: AppTheme.financeColors(context).expense,
                                fontWeight: FontWeight.w700,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                        ),
                      ),
                    ),
                    if (onTap != null) ...[
                      const SizedBox(width: 4),
                      Icon(
                        Icons.chevron_right,
                        size: 16,
                        color: colorScheme.onSurfaceVariant,
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _DayReadout extends StatelessWidget {
  const _DayReadout({
    required this.item,
    required this.onTap,
    required this.series,
  });
  final CashFlowSeries series;
  final TrendItem item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final financeColors = AppTheme.financeColors(context);
    final income = _formatCurrency(item.income);
    final expense = _formatCurrency(item.expense);
    return Semantics(
      button: true,
      liveRegion: true,
      excludeSemantics: true,
      label: [
        item.date,
        if (series.showIncome) '收入 $income',
        if (series.showExpense) '支出 $expense',
        '查看明细',
      ].join('，'),
      onTap: onTap,
      child: InkWell(
        key: const ValueKey('statistics-selected-day'),
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Row(
            children: [
              Expanded(
                child: Wrap(
                  spacing: 10,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      '${_dayLabel(item.date)}日',
                      style: Theme.of(context).textTheme.titleSmall,
                    ),
                    if (series.showIncome)
                      _StatisticsInlineMetric(
                        data: _StatisticsMetricData(
                          label: '收入',
                          value: income,
                          color: financeColors.income,
                        ),
                      ),
                    if (series.showExpense)
                      _StatisticsInlineMetric(
                        data: _StatisticsMetricData(
                          label: '支出',
                          value: expense,
                          color: financeColors.expense,
                        ),
                      ),
                  ],
                ),
              ),
              Icon(
                Icons.chevron_right,
                size: 18,
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CategoryRankCard extends StatefulWidget {
  const _CategoryRankCard({
    super.key,
    required this.response,
    required this.period,
    required this.categoryType,
    required this.monthKey,
    required this.drilldownEnabled,
    required this.onCategoryTypeChanged,
  });

  final CategoryStatResponse response;
  final StatisticsPeriod period;
  final String categoryType;
  final String monthKey;
  final bool drilldownEnabled;
  final ValueChanged<String> onCategoryTypeChanged;

  @override
  State<_CategoryRankCard> createState() => _CategoryRankCardState();
}

class _CategoryRankCardState extends State<_CategoryRankCard> {
  static const _collapsedItemCount = 5;

  bool _showAll = false;
  String? _selectedId;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final accentColor = colorScheme.primary;
    final rankedItems = [...widget.response.items]
      ..sort((a, b) => b.amount.compareTo(a.amount));
    final visibleItems = _showAll
        ? rankedItems
        : rankedItems.take(_collapsedItemCount).toList();
    final expandable = rankedItems.length > _collapsedItemCount;
    // A partial ranking must not inflate the visible categories to 100%.
    final total = widget.response.total;
    final valid = _canPlotCategories(rankedItems, total);
    final sectors = valid
        ? rankedItems.where((item) => item.amount > 0).toList()
        : <CategoryStatItem>[];
    final selected = sectors.indexWhere(
      (item) => item.categoryId == _selectedId,
    );
    final rows = Column(
      children: [
        for (final entry in visibleItems.indexed)
          _StatisticsDrilldownRow(
            key: ValueKey(
              'statistics-category-drilldown-${entry.$2.categoryId}',
            ),
            enabled: widget.drilldownEnabled,
            selected: selected == entry.$1,
            semanticLabel:
                '查看${_categoryDisplayName(entry.$2)}${widget.categoryType == 'income' ? '收入' : '支出'}明细，${_formatCurrency(entry.$2.amount)}，${entry.$2.count} 笔，占比 ${entry.$2.percentage.isFinite ? _formatPercent(entry.$2.percentage.clamp(0, 100).toDouble()) : '—'}',
            onTap: () => _openCategoryDrilldown(context, entry.$2),
            child: CategoryRankTile(
              key: ValueKey('statistics-category-rank-${entry.$2.categoryId}'),
              name: entry.$2.categoryName,
              icon: entry.$2.icon,
              amount: _formatCurrency(entry.$2.amount),
              percentage: entry.$2.percentage,
              count: entry.$2.count,
              color: _categoryAccentColor(context, entry.$2),
              rank: entry.$1 + 1,
            ),
          ),
      ],
    );
    return PremiumSurface(
      key: const ValueKey('statistics-category-rank-card'),
      accentColor: accentColor,
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '分类排行',
                  style: Theme.of(context).textTheme.titleMedium
                      ?.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FittedBox(
                  alignment: Alignment.centerRight,
                  fit: BoxFit.scaleDown,
                  child: _CategoryRankTotalPill(
                    amount: _formatCurrency(widget.response.total),
                  ),
                ),
              ),
            ],
          ),
          SizedBox(
            width: double.infinity,
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                SegmentedButton<String>(
                  key: const ValueKey('statistics-category-type-selector'),
                  segments: const [
                    ButtonSegment(value: 'expense', label: Text('支出')),
                    ButtonSegment(value: 'income', label: Text('收入')),
                  ],
                  selected: {widget.categoryType},
                  showSelectedIcon: false,
                  style: ButtonStyle(
                    animationDuration: MediaQuery.disableAnimationsOf(context)
                        ? Duration.zero
                        : MotionTokens.short,
                    minimumSize: const WidgetStatePropertyAll(Size(52, 44)),
                    side: const WidgetStatePropertyAll(BorderSide.none),
                    backgroundColor: WidgetStateProperty.resolveWith(
                      (states) => states.contains(WidgetState.selected)
                          ? colorScheme.primary.withValues(alpha: 0.1)
                          : Colors.transparent,
                    ),
                    tapTargetSize: MaterialTapTargetSize.padded,
                  ),
                  onSelectionChanged: (values) {
                    // 收起后切换口径，避免把上一组分类的展开状态带过去。
                    setState(() => _showAll = false);
                    widget.onCategoryTypeChanged(values.first);
                  },
                ),
                if (expandable)
                  TextButton.icon(
                    key: const ValueKey('statistics-category-expand'),
                    onPressed: () => setState(() {
                      _showAll = !_showAll;
                      if (!_showAll && selected >= _collapsedItemCount) {
                        _selectedId = null;
                      }
                    }),
                    style: TextButton.styleFrom(
                      minimumSize: const Size(0, 44),
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                    ),
                    icon: Icon(
                      _showAll
                          ? Icons.expand_less_rounded
                          : Icons.expand_more_rounded,
                      size: 18,
                    ),
                    label: Text(
                      _showAll ? '收起' : '查看全部 ${rankedItems.length} 项',
                    ),
                  ),
              ],
            ),
          ),
          if (rankedItems.isEmpty)
            const _EmptyLine(text: '无分类')
          else if (widget.drilldownEnabled && valid)
            _CategoryRing(
              items: sectors,
              total: total,
              selected: selected,
              rows: rows,
              onSelect: (index) => setState(() {
                _selectedId = index < 0 ? null : sectors[index].categoryId;
                if (index >= _collapsedItemCount) _showAll = true;
              }),
              onOpen: (item) => _openCategoryDrilldown(context, item),
            )
          else ...[
            if (widget.drilldownEnabled) const _EmptyLine(text: '分类金额无法绘制占比'),
            rows,
          ],
        ],
      ),
    );
  }

  void _openCategoryDrilldown(BuildContext context, CategoryStatItem item) {
    final categoryId = item.categoryId.trim();
    final label = _categoryDisplayName(item);
    openTransactionDrilldown(
      context,
      source: 'statistics',
      month: widget.monthKey,
      categoryId: categoryId.isEmpty ? null : categoryId,
      type: widget.categoryType,
      uncategorized: categoryId.isEmpty,
      label: label,
    );
  }
}

/// 分类行/峰值的低噪点击层：只在月度视图启用，保留整行语义和键位。
class _StatisticsDrilldownRow extends StatelessWidget {
  const _StatisticsDrilldownRow({
    super.key,
    this.selected = false,
    required this.enabled,
    required this.semanticLabel,
    required this.onTap,
    required this.child,
  });

  final bool enabled;
  final bool selected;
  final String semanticLabel;
  final VoidCallback onTap;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (!enabled) {
      return child;
    }
    final colorScheme = Theme.of(context).colorScheme;
    return Semantics(
      container: true,
      button: true,
      selected: selected ? true : null,
      label: semanticLabel,
      onTap: onTap,
      child: ExcludeSemantics(
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(10),
          hoverColor: colorScheme.primary.withValues(alpha: 0.04),
          highlightColor: colorScheme.primary.withValues(alpha: 0.06),
          child: Container(
            decoration: selected
                ? BoxDecoration(
                    color: colorScheme.primary.withValues(alpha: 0.09),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: colorScheme.primary),
                  )
                : null,
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
            child: child,
          ),
        ),
      ),
    );
  }
}

String _categoryDisplayName(CategoryStatItem item) =>
    _displayCategoryName(item.categoryName);

String _displayCategoryName(String name) {
  final trimmed = name.trim();
  return trimmed.isEmpty ? '未分类' : trimmed;
}

/// 分类色与首页、明细共用，缺失时按分类 ID 选取稳定色。
Color _categoryAccentColor(BuildContext context, CategoryStatItem item) {
  final colorScheme = Theme.of(context).colorScheme;
  final series = AppTheme.financeColors(context).series;
  final fallback = series.isEmpty
      ? colorScheme.primary
      : series[item.categoryId.codeUnits.fold<int>(
          0,
          (hash, unit) => (hash * 31 + unit) % series.length,
        )];
  return ledgerCategoryColor(item.color, fallback, colorScheme);
}

class _CategoryRankTotalPill extends StatelessWidget {
  const _CategoryRankTotalPill({required this.amount});

  final String amount;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Text(
      amount,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: Theme.of(context).textTheme.labelMedium?.copyWith(
        color: colorScheme.onSurfaceVariant,
        fontWeight: FontWeight.w600,
        fontFeatures: const [FontFeature.tabularFigures()],
      ),
    );
  }
}

class _EmptyLine extends StatelessWidget {
  const _EmptyLine({required this.text});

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

String _formatCurrency(double value) {
  return formatMoney(value);
}

String _formatMonth(DateTime date) {
  final month = date.month.toString().padLeft(2, '0');
  return '${date.year}-$month';
}

String _formatPercent(double value) {
  if (!value.isFinite) {
    return '—';
  }
  return value == value.roundToDouble()
      ? '${value.toInt()}%'
      : '${value.toStringAsFixed(1)}%';
}

String _formatMonthLabel(DateTime date) {
  return '${date.year}年${date.month}月';
}

String _periodAnchorLabel(DateTime date, StatisticsPeriod period) {
  return switch (period) {
    StatisticsPeriod.month => _formatMonthLabel(date),
    StatisticsPeriod.year => '${date.year}年',
    StatisticsPeriod.history => '${date.year}年前',
  };
}

String _peakDateLabel(String value, StatisticsPeriod period) {
  if (period == StatisticsPeriod.month) {
    final date = DateTime.tryParse(value);
    if (date != null) {
      return '${date.month}月${date.day}日';
    }
  }
  return _trendLabel(value, period);
}

String _dayLabel(String value) {
  final date = DateTime.tryParse(value);
  if (date == null) {
    return value.length >= 2 ? value.substring(value.length - 2) : value;
  }
  return date.day.toString();
}

String _trendLabel(String value, StatisticsPeriod period) {
  if (period == StatisticsPeriod.month) {
    return _dayLabel(value);
  }
  if (period == StatisticsPeriod.year) {
    final parts = value.split('-');
    return parts.length >= 2 ? '${int.tryParse(parts[1]) ?? parts[1]}月' : value;
  }
  return value.length >= 4 ? value.substring(0, 4) : value;
}
