import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

import '../../../../app/theme/app_theme.dart';
import '../../../../core/formatters/money_formatter.dart';
import '../../../statistics/data/statistics_models.dart';
import '../../../transactions/presentation/transaction_drilldown.dart';
import '../../data/home_repository.dart';
import 'home_recent_activity.dart';

/// One focal value. The two monthly totals and the trace keep separate
/// hit targets because their filters cover different date ranges.
class HomeFlowCard extends StatelessWidget {
  const HomeFlowCard({
    super.key,
    required this.month,
    required this.recent,
    required this.compact,
    required this.leadExpense,
    required this.overview,
    required this.selectedPeriod,
    required this.onPeriodChanged,
  });

  final String month;
  final List<DayExpense> recent;
  final bool compact;
  final bool leadExpense;
  final StatisticsOverview overview;
  final StatisticsPeriod selectedPeriod;
  final ValueChanged<StatisticsPeriod>? onPeriodChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final monthly = selectedPeriod == StatisticsPeriod.month;
    final expanded = onPeriodChanged != null;
    final finance = AppTheme.financeColors(context);
    const ink = Colors.white;
    final softInk = ink.withValues(alpha: .82);
    final incomeInk = finance.flowIncome;
    final expenseInk = finance.flowExpense;
    void open(String type) => openTransactionDrilldown(
      context,
      source: 'home',
      month: month,
      type: type,
      label: type == 'income' ? '当月收入' : '当月支出',
    );
    final amount = Text(
      formatMoney(leadExpense ? overview.expense : overview.balance),
      maxLines: 1,
      style: theme.textTheme.displaySmall?.copyWith(
        color: ink,
        fontSize: 38,
        height: 1.14,
        fontWeight: FontWeight.w700,
        letterSpacing: -1.1,
        fontFeatures: const [FontFeature.tabularFigures()],
      ),
    );
    final hasTrace =
        monthly && recent.length >= 3 && recent.any((d) => d.expense > 0);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Material(
          color: finance.flowStart,
          clipBehavior: Clip.antiAlias,
          borderRadius: BorderRadius.circular(finance.appearance.cardRadius),
          child: Ink(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topRight,
                end: Alignment.bottomLeft,
                colors: [finance.flowEnd, finance.flowStart],
              ),
            ),
            padding: EdgeInsets.fromLTRB(
              18,
              compact ? 15 : 18,
              18,
              compact ? 10 : 16,
            ),
            child: LayoutBuilder(
              builder: (context, box) {
                final large = MediaQuery.textScalerOf(context).scale(14) > 19;
                final stack = large || box.maxWidth < 270;
                final traceWidth = (box.maxWidth * .31).clamp(90.0, 145.0);
                final hero = Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            leadExpense ? '当月支出' : '${selectedPeriod.label}结余',
                            style: theme.textTheme.bodyMedium?.copyWith(
                              color: softInk,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Container(
                          height: 11,
                          width: 1,
                          color: ink.withValues(alpha: .3),
                        ),
                        const SizedBox(width: 10),
                        Flexible(
                          child: Text(
                            '${overview.transactionCount} 笔',
                            style: theme.textTheme.labelMedium?.copyWith(
                              color: softInk,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 5),
                    FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: amount,
                    ),
                  ],
                );
                final headline = leadExpense && monthly
                    ? InkWell(
                        key: const ValueKey('home-flow-expense'),
                        borderRadius: BorderRadius.circular(10),
                        onTap: () => open('expense'),
                        child: hero,
                      )
                    : hero;
                final metrics = [
                  _Metric(
                    title: '收入',
                    icon: compact ? Icons.south_west_rounded : null,
                    amount: overview.income,
                    color: incomeInk,
                    onTap: monthly ? () => open('income') : null,
                    id: 'income',
                  ),
                  _Metric(
                    title: leadExpense ? '结余' : '支出',
                    icon: compact
                        ? (leadExpense
                              ? Icons.account_balance_wallet_outlined
                              : Icons.north_east_rounded)
                        : null,
                    amount: leadExpense ? overview.balance : overview.expense,
                    color: leadExpense ? ink : expenseInk,
                    onTap: monthly && !leadExpense
                        ? () => open('expense')
                        : null,
                    id: leadExpense ? 'balance' : 'expense',
                  ),
                ];
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (hasTrace && !stack)
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Expanded(child: headline),
                          const SizedBox(width: 12),
                          SizedBox(
                            width: traceWidth,
                            child: _ExpenseTrace(days: recent),
                          ),
                        ],
                      )
                    else
                      headline,
                    if (hasTrace && stack) ...[
                      const SizedBox(height: 6),
                      _ExpenseTrace(days: recent, wide: true),
                    ],
                    SizedBox(height: compact ? 12 : 16),
                    Divider(
                      height: 1,
                      thickness: 1,
                      color: ink.withValues(alpha: .16),
                    ),
                    const SizedBox(height: 6),
                    if (stack)
                      ...metrics
                    else
                      Row(
                        children: [
                          Expanded(child: metrics.first),
                          const SizedBox(width: 18),
                          Expanded(child: metrics.last),
                        ],
                      ),
                    if (!compact && overview.income + overview.expense > 0) ...[
                      const SizedBox(height: 8),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(3),
                        child: SizedBox(
                          height: 4,
                          child: Row(
                            children: [
                              for (final entry in [
                                (overview.income, incomeInk),
                                (overview.expense, expenseInk),
                              ])
                                if (entry.$1 > 0)
                                  Expanded(
                                    flex: math.max(
                                      1,
                                      (10000 *
                                              entry.$1 /
                                              (overview.income +
                                                  overview.expense))
                                          .round(),
                                    ),
                                    child: ColoredBox(color: entry.$2),
                                  ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ],
                );
              },
            ),
          ),
        ),
        if (expanded) ...[
          const SizedBox(height: 10),
          SegmentedButton<StatisticsPeriod>(
            key: const ValueKey('home-period-selector'),
            segments: [
              for (final period in StatisticsPeriod.values)
                ButtonSegment(value: period, label: Text(period.label)),
            ],
            selected: {selectedPeriod},
            showSelectedIcon: false,
            onSelectionChanged: (values) => onPeriodChanged!(values.first),
          ),
        ],
      ],
    );
  }
}

class _Metric extends StatelessWidget {
  const _Metric({
    required this.id,
    required this.title,
    required this.icon,
    required this.amount,
    required this.color,
    this.onTap,
  });
  final String id;
  final String title;
  final IconData? icon;
  final double amount;
  final Color color;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return InkWell(
      key: ValueKey('home-flow-$id'),
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 48),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Row(
              children: [
                if (icon != null) ...[
                  Icon(icon, color: color, size: 16),
                  const SizedBox(width: 4),
                ],
                Flexible(
                  child: Text(
                    title,
                    style: text.labelMedium?.copyWith(
                      color: Colors.white.withValues(alpha: .88),
                    ),
                  ),
                ),
                if (onTap != null)
                  Icon(
                    Icons.chevron_right_rounded,
                    size: 15,
                    color: Colors.white.withValues(alpha: .68),
                  ),
              ],
            ),
            const SizedBox(height: 3),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(
                formatMoney(amount),
                maxLines: 1,
                style: text.titleMedium?.copyWith(
                  color: color,
                  fontWeight: FontWeight.w600,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ExpenseTrace extends StatelessWidget {
  const _ExpenseTrace({required this.days, this.wide = false});
  final List<DayExpense> days;
  final bool wide;

  @override
  Widget build(BuildContext context) {
    final label = days.length == 7 ? '近7日支出' : '本月日支出';
    final cents = days.map((d) => (d.expense * 100).round()).toList();
    final total = cents.fold(0, (sum, v) => sum + v);
    final chart = CustomPaint(
      key: const ValueKey('home-expense-trace'),
      size: const Size(double.infinity, 36),
      painter: _TracePainter(
        cents,
        AppTheme.financeColors(context).flowHighlight,
      ),
    );
    final title = Text(
      label,
      style: Theme.of(context).textTheme.labelSmall
          ?.copyWith(color: Colors.white.withValues(alpha: .85)),
    );
    return Semantics(
      label: '$label，合计 ${formatMoney(total / 100)}，查看明细',
      button: true,
      child: InkWell(
        key: const ValueKey('home-open-recent-expenses'),
        borderRadius: BorderRadius.circular(10),
        onTap: () => openHomeExpenseRange(
          context,
          range: DateTimeRange(start: days.first.date, end: days.last.date),
          label: label,
        ),
        child: ExcludeSemantics(
          child: wide
              ? SizedBox(
                  height: 52,
                  child: Row(
                    children: [
                      Flexible(child: title),
                      const SizedBox(width: 10),
                      Expanded(child: chart),
                    ],
                  ),
                )
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [title, const SizedBox(height: 6), chart],
                ),
        ),
      ),
    );
  }
}

class _TracePainter extends CustomPainter {
  const _TracePainter(this.cents, this.ink);
  final Color ink;
  final List<int> cents;

  @override
  void paint(Canvas canvas, Size size) {
    final peak = cents.reduce(math.max);
    if (peak <= 0 || size.width <= 10) return;
    final points = [
      for (int i = 0; i < cents.length; i++)
        Offset(
          3 + (size.width - 8) * i / (cents.length - 1),
          size.height - 6 - (size.height - 10) * cents[i] / peak,
        ),
    ];
    // Horizontal tangents at the observations prevent overshoot between days.
    final line = Path()..moveTo(points.first.dx, points.first.dy);
    for (int i = 1; i < points.length; i++) {
      final a = points[i - 1], b = points[i], cx = (a.dx + b.dx) / 2;
      line.cubicTo(cx, a.dy, cx, b.dy, b.dx, b.dy);
    }
    final fill = Path.from(line)
      ..lineTo(points.last.dx, size.height)
      ..lineTo(points.first.dx, size.height)
      ..close();
    canvas.drawPath(
      fill,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [ink.withValues(alpha: .28), ink.withValues(alpha: 0)],
        ).createShader(Offset.zero & size),
    );
    canvas.drawPath(
      line,
      Paint()
        ..style = PaintingStyle.stroke
        ..color = ink
        ..strokeWidth = 2
        ..strokeCap = StrokeCap.round,
    );
    canvas.drawCircle(
      points.last,
      4.8,
      Paint()..color = ink.withValues(alpha: .24),
    );
    canvas.drawCircle(points.last, 2.6, Paint()..color = ink);
  }

  @override
  bool shouldRepaint(covariant _TracePainter oldDelegate) =>
      ink != oldDelegate.ink || !listEquals(cents, oldDelegate.cents);
}
