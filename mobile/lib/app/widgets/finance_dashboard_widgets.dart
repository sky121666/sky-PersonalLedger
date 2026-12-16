import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';
import 'animated_money_text.dart';
import 'ledger_icon.dart' show ledgerCategoryFallbackIcon;
import 'premium_surface.dart';

class FinanceHeroCard extends StatelessWidget {
  const FinanceHeroCard({
    required this.label,
    required this.amount,
    required this.metrics,
    this.accentColor,
    this.semanticLabel,
    super.key,
  });

  final String label;
  final double amount;
  final List<FinanceMetricData> metrics;
  final Color? accentColor;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final effectiveAccentColor =
        accentColor ?? AppTheme.financeColors(context).asset;
    return Semantics(
      label: semanticLabel,
      child: PremiumSurface(
        accentColor: effectiveAccentColor,
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    label,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      color: colorScheme.onSurfaceVariant,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            AnimatedMoneyText(
              amount: amount,
              style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                fontWeight: FontWeight.w700,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
            const SizedBox(height: 10),
            Column(
              children: [
                for (final entry in metrics.indexed) ...[
                  MetricPill(
                    label: entry.$2.label,
                    value: entry.$2.value,
                    icon: entry.$2.icon,
                    color: entry.$2.color,
                  ),
                  if (entry.$1 != metrics.length - 1) const Divider(indent: 24),
                ],
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class MetricPill extends StatelessWidget {
  const MetricPill({
    required this.label,
    required this.value,
    required this.icon,
    required this.color,
    this.expanded = false,
    super.key,
  });

  final String label;
  final String value;
  final IconData icon;
  final Color color;
  final bool expanded;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final content = Container(
      constraints: const BoxConstraints(minHeight: 40),
      padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 4),
      child: Row(
        children: [
          Icon(icon, size: 16, color: color),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          const SizedBox(width: 12),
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

    if (!expanded) {
      return content;
    }
    return Expanded(child: content);
  }
}

class ProgressRing extends StatelessWidget {
  const ProgressRing({
    required this.value,
    required this.color,
    required this.center,
    this.size = 86,
    super.key,
  });

  final double value;
  final Color color;
  final Widget center;
  final double size;

  @override
  Widget build(BuildContext context) {
    final clamped = value.clamp(0.0, 1.0);
    return SizedBox.square(
      dimension: size,
      child: Stack(
        alignment: Alignment.center,
        children: [
          CustomPaint(
            size: Size.square(size),
            painter: _ProgressRingPainter(
              value: clamped,
              color: color,
              trackColor: Theme.of(context).colorScheme.surfaceContainerHighest,
            ),
          ),
          center,
        ],
      ),
    );
  }
}

class IconBadge extends StatelessWidget {
  const IconBadge({
    required this.icon,
    required this.color,
    this.size = 42,
    this.iconSize = 22,
    this.tinted = false,
    super.key,
  });

  final bool tinted;
  final IconData icon;
  final Color color;
  final double size;
  final double iconSize;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final fill = tinted
        ? color.withValues(
            alpha: colorScheme.brightness == Brightness.dark ? 0.17 : 0.10,
          )
        : colorScheme.surfaceContainerHigh;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: fill,
        borderRadius: BorderRadius.circular(size <= 34 ? 9 : 10),
      ),
      child: Icon(icon, size: iconSize, color: color),
    );
  }
}

class RoundedBarChart extends StatelessWidget {
  const RoundedBarChart({
    required this.items,
    required this.maxValue,
    this.height = 164,
    this.semanticLabel,
    super.key,
  });

  final List<RoundedBarChartItem> items;
  final double maxValue;
  final double height;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) {
      return const SizedBox.shrink();
    }
    return Semantics(
      container: true,
      label: semanticLabel ?? _defaultSemanticLabel,
      child: SizedBox(
        height: height,
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              for (final item in items)
                Padding(
                  padding: const EdgeInsets.only(right: 12),
                  child: _RoundedBarChartColumn(
                    item: item,
                    maxValue: maxValue,
                    height: height,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  String get _defaultSemanticLabel {
    final values = items
        .map((item) {
          final primary = item.primaryValue.toStringAsFixed(0);
          final secondary = item.secondaryValue.toStringAsFixed(0);
          return '${item.label}，主值 $primary，副值 $secondary';
        })
        .join('；');
    return '柱状图，$values';
  }
}

class RoundedBarChartItem {
  const RoundedBarChartItem({
    required this.label,
    required this.primaryValue,
    required this.secondaryValue,
    required this.primaryColor,
    required this.secondaryColor,
  });

  final String label;
  final double primaryValue;
  final double secondaryValue;
  final Color primaryColor;
  final Color secondaryColor;
}

enum CashFlowSeries {
  both('收支趋势'),
  expense('支出趋势'),
  income('收入趋势');

  const CashFlowSeries(this.label);
  final String label;
  bool get showIncome => this != expense;
  bool get showExpense => this != income;
}

class CashFlowLineChart extends StatelessWidget {
  const CashFlowLineChart({
    required this.items,
    this.onDayTap,
    this.selectedIndex,
    this.series = CashFlowSeries.both,
    this.height = 188,
    this.semanticLabel,
    super.key,
  });

  final List<CashFlowLineChartItem> items;
  final ValueChanged<int>? onDayTap;
  final int? selectedIndex;
  final CashFlowSeries series;
  bool _active(CashFlowLineChartItem item) =>
      series.showExpense && item.expense > 0 ||
      series.showIncome && item.income > 0;

  String _description(CashFlowLineChartItem item) => [
    item.label,
    if (series.showIncome) '收入 ${item.income.toStringAsFixed(2)}',
    if (series.showExpense) '支出 ${item.expense.toStringAsFixed(2)}',
  ].join('，');
  final double height;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) {
      return const SizedBox.shrink();
    }
    final financeColors = AppTheme.financeColors(context);
    final colorScheme = Theme.of(context).colorScheme;
    return Semantics(
      container: true,
      label:
          semanticLabel ??
          (onDayTap == null
              ? '收支趋势，${items.map((item) => '${item.label}收入${item.income.toStringAsFixed(2)}支出${item.expense.toStringAsFixed(2)}').join('；')}'
              : '收支趋势，按日期查看明细'),
      child: SizedBox(
        height: height,
        width: double.infinity,
        child: CustomPaint(
          painter: _CashFlowLineChartPainter(
            items: items,
            selectedIndex: selectedIndex,
            series: series,
            incomeColor: financeColors.income,
            expenseColor: financeColors.expense,
            gridColor: financeColors.chartGrid,
            labelColor: financeColors.chartAxis,
            labelStyle: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: financeColors.chartAxis,
              fontSize: 10,
              fontWeight: FontWeight.w400,
            ),
            surfaceColor: colorScheme.surface,
          ),
          child: onDayTap == null
              ? null
              : Padding(
                  padding: const EdgeInsets.only(
                    left: _chartLeft,
                    right: _chartRight,
                  ),
                  child: LayoutBuilder(
                    builder: (context, box) {
                      return GestureDetector(
                        excludeFromSemantics: true,
                        behavior: HitTestBehavior.opaque,
                        onHorizontalDragUpdate:
                            selectedIndex == null || box.maxWidth <= 0
                            ? null
                            : (details) {
                                final i =
                                    (details.localPosition.dx.clamp(
                                              0.0,
                                              box.maxWidth,
                                            ) /
                                            box.maxWidth *
                                            (items.length - 1))
                                        .round();
                                if (i != selectedIndex && _active(items[i])) {
                                  onDayTap!(i);
                                }
                              },
                        child: Row(
                          textDirection: TextDirection.ltr,
                          children: [
                            for (final (i, item) in items.indexed)
                              Expanded(
                                // The first and last points sit at the plot edges.
                                flex: i == 0 || i == items.length - 1 ? 1 : 2,
                                child: !_active(item)
                                    ? const SizedBox.shrink()
                                    : Semantics(
                                        button: true,
                                        selected: selectedIndex == null
                                            ? null
                                            : selectedIndex == i,
                                        label: _description(item),
                                        child: GestureDetector(
                                          key: ValueKey('cashflow-day-$i'),
                                          behavior: HitTestBehavior.opaque,
                                          onTap: () => onDayTap!(i),
                                          child: const SizedBox.expand(),
                                        ),
                                      ),
                              ),
                          ],
                        ),
                      );
                    },
                  ),
                ),
        ),
      ),
    );
  }
}

const _chartLeft = 38.0;
const _chartRight = 8.0;

class CashFlowLineChartItem {
  const CashFlowLineChartItem({
    required this.label,
    required this.income,
    required this.expense,
  });

  final String label;
  final double income;
  final double expense;
}

/// 分类排行在小屏或放大字号时将金额移到第二行。
class CategoryRankTile extends StatelessWidget {
  const CategoryRankTile({
    super.key,
    required this.name,
    required this.icon,
    required this.amount,
    required this.percentage,
    required this.count,
    required this.color,
    this.rank,
  });

  final String name;
  final String icon;
  final String amount;
  final double percentage;
  final int count;
  final Color color;
  final int? rank;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final displayName = name.trim().isEmpty ? '未分类' : name.trim();
    final percentLabel = _formatCategoryPercent(percentage);
    final progress = _categoryProgress(percentage);
    final amountText = FittedBox(
      fit: BoxFit.scaleDown,
      alignment: Alignment.centerRight,
      child: Text(
        amount,
        maxLines: 1,
        style: Theme.of(context).textTheme.titleSmall?.copyWith(
          fontWeight: FontWeight.w600,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );
    return Semantics(
      label:
          '${rank == null ? '' : '第$rank名，'}$displayName，$amount，$percentLabel，$count 笔',
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: LayoutBuilder(
            builder: (context, constraints) {
              final textScale = MediaQuery.textScalerOf(context).scale(14) / 14;
              final stacked = constraints.maxWidth < 280 || textScale > 1.3;
              final details = Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    displayName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleSmall
                        ?.copyWith(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '$count 笔 · $percentLabel',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: colorScheme.onSurfaceVariant,
                      fontWeight: FontWeight.w400,
                    ),
                  ),
                ],
              );
              final leading = <Widget>[
                if (rank != null) ...[
                  _RankBadge(rank: rank!),
                  const SizedBox(width: 7),
                ],
                IconBadge(
                  icon: ledgerCategoryFallbackIcon(icon, categoryName: name),
                  color: color,
                  size: 34,
                  iconSize: 18,
                ),
                const SizedBox(width: 9),
              ];
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (stacked) ...[
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        ...leading,
                        Expanded(child: details),
                      ],
                    ),
                    const SizedBox(height: 2),
                    Align(
                      alignment: Alignment.centerRight,
                      child: ConstrainedBox(
                        constraints: BoxConstraints(
                          maxWidth: constraints.maxWidth * 0.6,
                        ),
                        child: amountText,
                      ),
                    ),
                  ] else
                    Row(
                      children: [
                        ...leading,
                        Expanded(child: details),
                        const SizedBox(width: 8),
                        ConstrainedBox(
                          constraints: BoxConstraints(
                            maxWidth: constraints.maxWidth * 0.4,
                          ),
                          child: amountText,
                        ),
                      ],
                    ),
                  const SizedBox(height: 6),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(999),
                    child: LinearProgressIndicator(
                      value: progress,
                      minHeight: 4,
                      color: color,
                      backgroundColor: colorScheme.surfaceContainerHighest,
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}

class _RankBadge extends StatelessWidget {
  const _RankBadge({required this.rank});

  final int rank;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 20,
      child: Text(
        '$rank',
        textAlign: TextAlign.center,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: Theme.of(context).colorScheme.onSurfaceVariant,
          fontWeight: FontWeight.w600,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
    );
  }
}

double _categoryProgress(double percentage) {
  if (!percentage.isFinite) {
    return 0;
  }
  return (percentage.clamp(0.0, 100.0) / 100).toDouble();
}

String _formatCategoryPercent(double percentage) {
  if (!percentage.isFinite) {
    return '—';
  }
  if (percentage > 0 && percentage < 0.05) return '<0.1%';
  final clamped = percentage.clamp(0.0, 100.0);
  return '${clamped.toStringAsFixed(1)}%';
}

class FinanceMetricData {
  const FinanceMetricData({
    required this.label,
    required this.value,
    required this.icon,
    required this.color,
  });

  final String label;
  final String value;
  final IconData icon;
  final Color color;
}

class _RoundedBarChartColumn extends StatelessWidget {
  const _RoundedBarChartColumn({
    required this.item,
    required this.maxValue,
    required this.height,
  });

  final RoundedBarChartItem item;
  final double maxValue;
  final double height;

  @override
  Widget build(BuildContext context) {
    final chartHeight = height - 28;
    return SizedBox(
      width: 34,
      child: Column(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          SizedBox(
            height: chartHeight,
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: _RoundedChartBar(
                    value: item.primaryValue,
                    maxValue: maxValue,
                    color: item.primaryColor,
                    chartHeight: chartHeight,
                  ),
                ),
                const SizedBox(width: 4),
                Expanded(
                  child: _RoundedChartBar(
                    value: item.secondaryValue,
                    maxValue: maxValue,
                    color: item.secondaryColor,
                    chartHeight: chartHeight,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 8),
          Text(
            item.label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.labelSmall
                ?.copyWith(color: Theme.of(context).colorScheme.outline),
          ),
        ],
      ),
    );
  }
}

class _RoundedChartBar extends StatelessWidget {
  const _RoundedChartBar({
    required this.value,
    required this.maxValue,
    required this.color,
    required this.chartHeight,
  });

  final double value;
  final double maxValue;
  final Color color;
  final double chartHeight;

  @override
  Widget build(BuildContext context) {
    final effectiveHeight = maxValue <= 0 || value <= 0
        ? 5.0
        : math.max(value / maxValue * chartHeight, 8.0);
    return Container(
      height: effectiveHeight,
      decoration: BoxDecoration(
        color: value <= 0
            ? Theme.of(context).colorScheme.surfaceContainerHighest
            : color,
        borderRadius: BorderRadius.circular(999),
      ),
    );
  }
}

class _CashFlowLineChartPainter extends CustomPainter {
  const _CashFlowLineChartPainter({
    required this.items,
    required this.series,
    required this.selectedIndex,
    required this.incomeColor,
    required this.expenseColor,
    required this.gridColor,
    required this.labelColor,
    required this.labelStyle,
    required this.surfaceColor,
  });

  final List<CashFlowLineChartItem> items;
  final int? selectedIndex;
  final CashFlowSeries series;
  final Color incomeColor;
  final Color expenseColor;
  final Color gridColor;
  final Color labelColor;
  final TextStyle? labelStyle;
  final Color surfaceColor;

  @override
  void paint(Canvas canvas, Size size) {
    const leftInset = _chartLeft;
    const rightInset = _chartRight;
    const topInset = 8.0;
    const bottomInset = 24.0;
    final chartRect = Rect.fromLTRB(
      leftInset,
      topInset,
      size.width - rightInset,
      size.height - bottomInset,
    );
    final maxValue = items.fold<double>(0, (current, item) {
      return math.max(
        current,
        math.max(
          series.showIncome ? item.income : 0.0,
          series.showExpense ? item.expense : 0.0,
        ),
      );
    });
    if (chartRect.isEmpty) return;
    final stepSize = maxValue <= 0 ? 1.0 : maxValue * 1.04 / 3;
    final magnitude = math
        .pow(10, (math.log(stepSize) / math.ln10).floor())
        .toDouble();
    // Use the same cent-aligned interval for labels and plotting, including
    // when the largest transaction is only one cent.
    final interval = ((stepSize / magnitude * 2).ceil() * magnitude * 50)
        .round()
        .clamp(1, double.infinity);
    final axisMax = interval * 3 / 100;
    final gridPaint = Paint()
      ..color = gridColor
      ..strokeWidth = 0.6;

    for (var index = 0; index < 4; index += 1) {
      final ratio = index / 3;
      final y = chartRect.bottom - chartRect.height * ratio;
      canvas.drawLine(
        Offset(chartRect.left, y),
        Offset(chartRect.right, y),
        gridPaint,
      );
      final label = _compactAxisValue(axisMax * ratio);
      _paintText(
        canvas,
        label,
        Offset(0, y - 7),
        width: leftInset - 8,
        textAlign: TextAlign.right,
      );
    }

    final incomePoints = _pointsFor(chartRect, axisMax, (item) => item.income);
    final expensePoints = _pointsFor(
      chartRect,
      axisMax,
      (item) => item.expense,
    );
    final selected = selectedIndex;
    if (selected != null && selected >= 0 && selected < items.length) {
      final x = incomePoints[selected].dx;
      canvas.drawLine(
        Offset(x, chartRect.top),
        Offset(x, chartRect.bottom),
        Paint()
          ..color = labelColor.withValues(alpha: .55)
          ..strokeWidth = 1,
      );
    }
    if (series.showIncome) {
      _drawSeries(canvas, chartRect, incomePoints, incomeColor, fill: true);
    }
    if (series.showExpense) {
      _drawSeries(canvas, chartRect, expensePoints, expenseColor, fill: true);
    }

    final ticks = math.max(2, (chartRect.width / 42).floor());
    final step = math.max(1, ((items.length - 1) / (ticks - 1)).ceil());
    for (var index = 0; index < items.length; index += 1) {
      if (index != items.length - 1 &&
          (index % step != 0 ||
              (index != 0 && items.length - 1 - index < step))) {
        continue;
      }
      final x = incomePoints[index].dx;
      final width = math.min(52.0, chartRect.width);
      _paintText(
        canvas,
        items[index].label,
        Offset(x - width / 2, chartRect.bottom + 7),
        width: width,
        textAlign: TextAlign.center,
        canvasWidth: size.width,
      );
    }
  }

  List<Offset> _pointsFor(
    Rect rect,
    double axisMax,
    double Function(CashFlowLineChartItem item) valueOf,
  ) {
    final divisor = math.max(items.length - 1, 1);
    return [
      for (var index = 0; index < items.length; index += 1)
        Offset(
          rect.left + rect.width * index / divisor,
          rect.bottom -
              rect.height * (valueOf(items[index]).clamp(0, axisMax) / axisMax),
        ),
    ];
  }

  void _drawSeries(
    Canvas canvas,
    Rect rect,
    List<Offset> points,
    Color color, {
    required bool fill,
  }) {
    if (points.isEmpty) {
      return;
    }
    if (points.every((p) => p.dy == rect.bottom)) return;
    final path = Path()..moveTo(points.first.dx, points.first.dy);
    for (final point in points.skip(1)) {
      path.lineTo(point.dx, point.dy);
    }
    if (fill && points.length > 1) {
      final area = Path.from(path)
        ..lineTo(points.last.dx, rect.bottom)
        ..lineTo(points.first.dx, rect.bottom)
        ..close();
      canvas.drawPath(
        area,
        Paint()
          ..shader = LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [
              color.withValues(alpha: .22),
              color.withValues(alpha: .015),
            ],
          ).createShader(area.getBounds()),
      );
    }
    canvas.drawPath(
      path,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
    final pointFill = Paint()..color = surfaceColor;
    final pointStroke = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2;
    for (final (index, point) in points.indexed) {
      if (point.dy == rect.bottom) continue;
      final selected = index == selectedIndex;
      if (!selected && points.length > 8) continue;
      if (selected) {
        canvas.drawCircle(
          point,
          7,
          Paint()..color = color.withValues(alpha: .18),
        );
      }
      final radius = selected ? 3.8 : 2.5;
      canvas
        ..drawCircle(point, radius, pointFill)
        ..drawCircle(point, radius, pointStroke);
    }
  }

  void _paintText(
    Canvas canvas,
    String value,
    Offset offset, {
    required double width,
    required TextAlign textAlign,
    double? canvasWidth,
  }) {
    final painter = TextPainter(
      text: TextSpan(
        text: value,
        style:
            labelStyle ??
            TextStyle(
              color: labelColor,
              fontSize: 10,
              fontWeight: FontWeight.w400,
            ),
      ),
      textDirection: TextDirection.ltr,
      textAlign: textAlign,
      maxLines: 1,
      ellipsis: '…',
    )..layout(maxWidth: width);
    // TextPainter uses the glyph width when the layout isn't tight. Align
    // the measured text to the tick instead of the start of its 52dp box.
    final dx = textAlign == TextAlign.center
        ? (width - painter.width) / 2
        : width - painter.width;
    final x = (offset.dx + dx).clamp(
      0.0,
      canvasWidth == null
          ? double.infinity
          : math.max(0.0, canvasWidth - painter.width),
    );
    painter.paint(canvas, Offset(x.toDouble(), offset.dy));
    painter.dispose();
  }

  String _compactAxisValue(double value) {
    String short(double n) =>
        n.toStringAsFixed(2).replaceFirst(RegExp(r'\.?0+$'), '');
    if (value >= 100000000) return '${short(value / 100000000)}亿';
    if (value >= 10000) return '${short(value / 10000)}万';
    return short(value);
  }

  @override
  bool shouldRepaint(covariant _CashFlowLineChartPainter oldDelegate) {
    return oldDelegate.items != items ||
        oldDelegate.selectedIndex != selectedIndex ||
        oldDelegate.series != series ||
        oldDelegate.incomeColor != incomeColor ||
        oldDelegate.expenseColor != expenseColor ||
        oldDelegate.gridColor != gridColor ||
        oldDelegate.labelColor != labelColor ||
        oldDelegate.labelStyle != labelStyle ||
        oldDelegate.surfaceColor != surfaceColor;
  }
}

class _ProgressRingPainter extends CustomPainter {
  const _ProgressRingPainter({
    required this.value,
    required this.color,
    required this.trackColor,
  });

  final double value;
  final Color color;
  final Color trackColor;

  @override
  void paint(Canvas canvas, Size size) {
    final strokeWidth = math.max(size.width * 0.10, 7.0);
    final rect = Offset.zero & size;
    final inset = strokeWidth / 2;
    final arcRect = rect.deflate(inset);
    final track = Paint()
      ..color = trackColor
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = strokeWidth;
    final progress = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = strokeWidth;

    canvas.drawArc(arcRect, -math.pi / 2, math.pi * 2, false, track);
    canvas.drawArc(arcRect, -math.pi / 2, math.pi * 2 * value, false, progress);
  }

  @override
  bool shouldRepaint(covariant _ProgressRingPainter oldDelegate) {
    return oldDelegate.value != value ||
        oldDelegate.color != color ||
        oldDelegate.trackColor != trackColor;
  }
}
