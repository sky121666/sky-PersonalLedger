import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../../../../app/theme/app_theme.dart';
import '../../../../app/widgets/ledger_icon.dart';
import '../../../../app/widgets/premium_surface.dart';
import '../../../../core/formatters/money_formatter.dart';
import '../../../budgets/data/budget_repository.dart';
import '../../../statistics/data/statistics_models.dart';
import '../../../transactions/presentation/transaction_drilldown.dart';
import 'home_card_spacing.dart';

/// 一段支出构成：前 N 项原样展示，其余合并为一段，金额按整数分对账。
class SpendingSegment {
  const SpendingSegment({
    required this.categoryId,
    required this.label,
    required this.icon,
    required this.colorHex,
    required this.amount,
    required this.percent,
    required this.count,
    this.isRest = false,
  });

  final String categoryId;
  final String label;
  final String icon;
  final String colorHex;
  final double amount;
  final int percent;
  final int count;
  final bool isRest;

  String get shareLabel => percent == 0 && amount > 0 ? '<1%' : '$percent%';
}

/// 按金额降序取前 [maxItems] 项，其余合并，保证「前几项 + 其余」的整数分
/// 之和等于 [data.total]。
List<SpendingSegment> buildSpendingSegments(
  CategoryStatResponse data, {
  int maxItems = 4,
}) {
  if (!data.total.isFinite ||
      data.items.any((item) => !item.amount.isFinite || item.amount < 0)) {
    return const [];
  }
  final totalCents = _toCents(data.total);
  final positive = data.items.where((item) => item.amount > 0).toList()
    ..sort((a, b) {
      final byAmount = _toCents(b.amount).compareTo(_toCents(a.amount));
      if (byAmount != 0) return byAmount;
      return a.categoryName.compareTo(b.categoryName);
    });

  if (totalCents <= 0 || positive.isEmpty || _sumCents(positive) > totalCents) {
    return const [];
  }
  final shown = positive.take(maxItems).toList();
  final restCents = totalCents - _sumCents(shown);
  final amounts = [
    for (final item in shown) _toCents(item.amount),
    if (restCents > 0) restCents,
  ];
  // Largest remainders keep labels at 100% without changing the actual amounts.
  final percentages = [for (final cents in amounts) cents * 100 ~/ totalCents];
  final missing = 100 - percentages.fold<int>(0, (sum, value) => sum + value);
  final order = List.generate(amounts.length, (i) => i)
    ..sort((a, b) {
      final d = (amounts[b] * 100 % totalCents).compareTo(
        amounts[a] * 100 % totalCents,
      );
      return d != 0 ? d : a.compareTo(b);
    });
  for (final i in order.take(missing)) {
    percentages[i]++;
  }
  final segments = <SpendingSegment>[
    for (final (index, item) in shown.indexed)
      SpendingSegment(
        categoryId: item.categoryId,
        label: item.categoryName.trim().isEmpty ? '未分类' : item.categoryName,
        icon: item.icon,
        colorHex: item.color,
        amount: amounts[index] / 100,
        percent: percentages[index],
        count: item.count,
      ),
    if (restCents > 0)
      SpendingSegment(
        categoryId: '__rest__',
        label: '其余',
        icon: 'note',
        colorHex: '',
        amount: restCents / 100,
        percent: percentages.last,
        count: positive
            .skip(maxItems)
            .fold<int>(0, (sum, item) => sum + item.count),
        isRest: true,
      ),
  ];
  return segments;
}

/// 分类预算的展示口径：按整数分判定超支/刚好用完，用真实 alertThreshold
/// 判定预警，未记录/停用/试算保留各自口径而不臆测额度。
class CategoryBudgetDisplay {
  const CategoryBudgetDisplay({
    required this.known,
    required this.tier,
    required this.near,
    required this.remaining,
    required this.overAmount,
    required this.usagePercent,
    required this.basisLabel,
    required this.allowance,
  });

  final bool known;
  final String? tier;
  final bool near;
  final double remaining;
  final double overAmount;
  final int usagePercent;
  final String? basisLabel;
  final double allowance;
}

CategoryBudgetDisplay describeCategoryBudget(BudgetItem budget) {
  final allowanceCents = _toCents(budget.amount ?? 0);
  final spentCents = _toCents(budget.spent);
  final remainingCents = allowanceCents - spentCents;
  final known = budget.hasKnownAllowance && allowanceCents > 0;
  final tier = !known
      ? null
      : remainingCents < 0
      ? 'over'
      : remainingCents == 0
      ? 'exhausted'
      : null;
  final usagePercent = allowanceCents > 0
      ? (spentCents * 100 / allowanceCents).round()
      : 0;
  final threshold = budget.alertThreshold;
  final near =
      known &&
      tier == null &&
      threshold > 0 &&
      spentCents * 100 >= allowanceCents * threshold;

  return CategoryBudgetDisplay(
    known: known,
    tier: tier,
    near: near,
    remaining: remainingCents / 100,
    overAmount: remainingCents < 0 ? -remainingCents / 100 : 0,
    usagePercent: usagePercent,
    basisLabel: budget.basisLabel,
    allowance: budget.amount ?? 0,
  );
}

/// A 支出去向：环形图 + 分类列表，整卡可点。
class HomeSpendingBreakdown extends StatelessWidget {
  const HomeSpendingBreakdown({
    super.key,
    required this.data,
    required this.onTap,
    this.month,
  });

  final CategoryStatResponse data;
  final String? month;
  final VoidCallback onTap;

  void _openCategory(BuildContext context, SpendingSegment segment) {
    openTransactionDrilldown(
      context,
      source: 'home',
      month: month,
      categoryId: segment.categoryId.isEmpty ? null : segment.categoryId,
      uncategorized: segment.categoryId.isEmpty,
      label: segment.label,
    );
  }

  void _openRest(BuildContext context, int shown, SpendingSegment rest) {
    final remaining = buildSpendingSegments(
      data,
      maxItems: data.items.length,
    ).skip(shown).toList();
    // Some older responses only include the largest categories. Never
    // label an unexplained difference as an uncategorized transaction.
    if (remaining.isEmpty || remaining.any((item) => item.isRest)) {
      onTap();
      return;
    }
    showModalBottomSheet<void>(
      context: context,
      useRootNavigator: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (sheet) => SafeArea(
        top: false,
        child: ListView.builder(
          shrinkWrap: true,
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
          itemCount: remaining.length + 1,
          itemBuilder: (context, i) {
            if (i == 0) {
              return Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Text(
                  '其余分类 · ${formatMoney(rest.amount)}',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              );
            }
            final item = remaining[i - 1];
            return InkWell(
              key: ValueKey('home-rest-open-${item.categoryId}'),
              onTap: () => _openCategory(sheet, item),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: _SpendingLegendRow(
                  segment: item,
                  index: shown + i,
                  showCount: true,
                ),
              ),
            );
          },
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final segments = buildSpendingSegments(data);
    if (segments.isEmpty) return const SizedBox.shrink();

    final financeColors = AppTheme.financeColors(context);
    final denominatorCents = _toCents(data.total);
    final totalCount = data.items.fold<int>(0, (sum, item) => sum + item.count);
    void openSegment(int index) {
      final segment = segments[index];
      if (segment.isRest) {
        _openRest(context, index, segment);
      } else {
        _openCategory(context, segment);
      }
    }

    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
      key: const ValueKey('home-spending-breakdown-card'),
      accentColor: financeColors.brand,
      onTap: onTap,
      semanticLabel: '支出去向，共 $totalCount 笔支出，点击查看分类明细',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          _PresetCardTitle(
            icon: Icons.pie_chart_outline,
            title: '支出去向',
            color: financeColors.brand,
          ),
          const SizedBox(height: 12),
          LayoutBuilder(
            builder: (context, constraints) {
              final stacked =
                  constraints.maxWidth < 298 ||
                  MediaQuery.textScalerOf(context).scale(14) > 19;
              final ring = _Donut(
                segments: segments,
                denominatorCents: denominatorCents,
                totalCount: totalCount,
                total: data.total,
                diameter: stacked
                    ? 124
                    : (constraints.maxWidth * .35).clamp(104.0, 144.0),
                onSegment: month == null ? null : openSegment,
                onOverview: onTap,
              );
              final legend = Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  for (var i = 0; i < segments.length; i++)
                    InkWell(
                      key: ValueKey('home-spending-open-$i'),
                      onTap: month == null ? null : () => openSegment(i),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 48),
                        child: _SpendingLegendRow(
                          segment: segments[i],
                          index: i,
                        ),
                      ),
                    ),
                ],
              );
              if (stacked) {
                return Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [ring, const SizedBox(height: 12), legend],
                );
              }
              return Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  ring,
                  const SizedBox(width: 16),
                  Expanded(child: legend),
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}

/// B 分类预算：进度条 + 超支/预警提醒，整卡可点。
class HomeCategoryBudgets extends StatelessWidget {
  const HomeCategoryBudgets({
    super.key,
    required this.budgets,
    required this.onTap,
    this.month,
  });

  final List<BudgetItem> budgets;
  final String? month;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final rows =
        [
          for (final budget in budgets)
            (budget: budget, display: describeCategoryBudget(budget)),
        ]..sort((a, b) {
          final aUsage = a.display.known ? a.display.usagePercent : -1;
          final bUsage = b.display.known ? b.display.usagePercent : -1;
          final byUsage = bUsage.compareTo(aUsage);
          if (byUsage != 0) return byUsage;
          return a.budget.categoryName.compareTo(b.budget.categoryName);
        });

    if (rows.isEmpty ||
        rows.every((row) => !row.display.known && row.budget.spent <= 0)) {
      return const SizedBox.shrink();
    }

    final financeColors = AppTheme.financeColors(context);
    final alerts = <String>[
      for (final row in rows)
        if (row.display.tier == 'over')
          '${row.budget.categoryName}超支 ${formatMoney(row.display.overAmount)}'
        else if (row.display.near)
          '${row.budget.categoryName}快用完',
    ].take(3).toList();
    final alertText = alerts.isEmpty ? '' : '，${alerts.join('，')}';

    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
      key: const ValueKey('home-category-budgets-card'),
      accentColor: financeColors.brand,
      onTap: onTap,
      semanticLabel: '分类预算$alertText，查看预算详情',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          _PresetCardTitle(
            icon: Icons.track_changes,
            title: '分类预算',
            color: financeColors.brand,
          ),
          const SizedBox(height: 8),
          for (var i = 0; i < math.min(6, rows.length); i++)
            InkWell(
              key: ValueKey('home-budget-open-$i'),
              onTap:
                  month == null || rows[i].budget.categoryId?.isNotEmpty != true
                  ? null
                  : () => openTransactionDrilldown(
                      context,
                      source: 'home',
                      month: month,
                      categoryId: rows[i].budget.categoryId,
                      memberId: rows[i].budget.memberId,
                      label: rows[i].budget.categoryName,
                    ),
              child: _BudgetRow(
                budget: rows[i].budget,
                display: rows[i].display,
                index: i,
              ),
            ),
        ],
      ),
    );
  }
}

class _PresetCardTitle extends StatelessWidget {
  const _PresetCardTitle({
    required this.icon,
    required this.title,
    required this.color,
  });

  final IconData icon;
  final String title;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Row(
      children: [
        Icon(icon, size: 18, color: color),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.titleMedium
                ?.copyWith(fontWeight: FontWeight.w600),
          ),
        ),
        Icon(
          Icons.chevron_right,
          size: 18,
          color: colorScheme.onSurfaceVariant,
        ),
      ],
    );
  }
}

Color _segmentColor(BuildContext context, SpendingSegment segment, int index) {
  if (segment.isRest) return Theme.of(context).colorScheme.outline;
  final colors = AppTheme.financeColors(context);
  final series = colors.series;
  return ledgerCategoryColor(
    segment.colorHex,
    series.isEmpty ? colors.brand : series[index % series.length],
    Theme.of(context).colorScheme,
  );
}

class _Donut extends StatelessWidget {
  const _Donut({
    required this.segments,
    required this.denominatorCents,
    required this.totalCount,
    required this.total,
    required this.diameter,
    required this.onSegment,
    required this.onOverview,
  });

  final List<SpendingSegment> segments;
  final int denominatorCents;
  final int totalCount;
  final double total;
  final double diameter;
  final ValueChanged<int>? onSegment;
  final VoidCallback onOverview;

  // Match the painted arcs clockwise from twelve o'clock. Keep a separate
  // central target for the whole chart and a forgiving hit area on the ring.
  void _select(Offset local) {
    final radius = diameter / 2;
    final delta = local - Offset(radius, radius);
    if (delta.distance < radius - 24 || delta.distance > radius) {
      onOverview();
      return;
    }
    final turn =
        ((delta.direction + math.pi / 2) % (2 * math.pi)) / (2 * math.pi);
    final hit = turn * denominatorCents;
    var cumulative = 0;
    for (final (index, segment) in segments.indexed) {
      cumulative += _toCents(segment.amount);
      if (hit < cumulative) {
        onSegment!(index);
        return;
      }
    }
    onOverview();
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final colors = [
      for (final (index, segment) in segments.indexed)
        _segmentColor(context, segment, index),
    ];
    final fractions = [
      for (final segment in segments)
        denominatorCents > 0
            ? _toCents(segment.amount) / denominatorCents
            : 0.0,
    ];

    return Semantics(
      container: true,
      label: '支出构成环形图',
      child: ExcludeSemantics(
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTapUp: onSegment == null
              ? null
              : (tap) => _select(tap.localPosition),
          child: SizedBox.square(
            dimension: diameter,
            child: Stack(
              alignment: Alignment.center,
              children: [
                Positioned.fill(
                  child: CustomPaint(
                    key: const ValueKey('home-spending-breakdown-donut'),
                    painter: _DonutPainter(
                      fractions: fractions,
                      colors: colors,
                      track: colorScheme.surfaceContainerHighest,
                      strokeWidth: diameter * .12,
                    ),
                  ),
                ),
                SizedBox.square(
                  dimension: diameter * .60,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          totalCount > 0 ? '$totalCount' : formatMoney(total),
                          maxLines: 1,
                          style: Theme.of(context).textTheme.titleMedium
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        Text(
                          totalCount > 0 ? '笔支出' : '总支出',
                          maxLines: 1,
                          style: Theme.of(context).textTheme.labelSmall,
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _DonutPainter extends CustomPainter {
  const _DonutPainter({
    required this.fractions,
    required this.colors,
    required this.track,
    required this.strokeWidth,
  });

  final List<double> fractions;
  final List<Color> colors;
  final Color track;
  final double strokeWidth;

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = (size.shortestSide - strokeWidth) / 2;
    if (radius <= 0) return;
    final rect = Rect.fromCircle(center: center, radius: radius);
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..color = track
        ..style = PaintingStyle.stroke
        ..strokeWidth = strokeWidth,
    );

    final gap = fractions.length > 1 ? 0.02 : 0.0;
    var start = -math.pi / 2;
    for (var i = 0; i < fractions.length; i++) {
      final sweep = fractions[i] * 2 * math.pi;
      if (sweep > 0) {
        final effectiveSweep = sweep - math.min(gap, sweep * 0.3);
        if (effectiveSweep > 0) {
          canvas.drawArc(
            rect,
            start + (sweep - effectiveSweep) / 2,
            effectiveSweep,
            false,
            Paint()
              ..color = colors[i]
              ..style = PaintingStyle.stroke
              ..strokeWidth = strokeWidth
              ..strokeCap = StrokeCap.butt,
          );
        }
      }
      start += sweep;
    }
  }

  @override
  bool shouldRepaint(covariant _DonutPainter oldDelegate) {
    return strokeWidth != oldDelegate.strokeWidth ||
        track != oldDelegate.track ||
        !_sameDoubles(fractions, oldDelegate.fractions) ||
        !_sameColors(colors, oldDelegate.colors);
  }
}

class _SpendingLegendRow extends StatelessWidget {
  const _SpendingLegendRow({
    required this.segment,
    required this.index,
    this.showCount = false,
  });

  final SpendingSegment segment;
  final int index;
  final bool showCount;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final color = _segmentColor(context, segment, index);
    final detail = showCount ? '${segment.count} 笔' : segment.shareLabel;

    return Semantics(
      key: ValueKey('home-spending-legend-$index'),
      container: true,
      label: '${segment.label}，${formatMoney(segment.amount)}，$detail',
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(
            children: [
              _CategoryBadge(
                icon: segment.icon,
                name: segment.label,
                color: color,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      segment.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleSmall
                          ?.copyWith(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      detail,
                      style: Theme.of(context).textTheme.labelSmall
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerRight,
                  child: Text(
                    formatMoney(segment.amount),
                    style: Theme.of(context).textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w700,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _BudgetRow extends StatelessWidget {
  const _BudgetRow({
    required this.budget,
    required this.display,
    required this.index,
  });

  final BudgetItem budget;
  final CategoryBudgetDisplay display;
  final int index;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final hint = switch (display.basisLabel) {
      '已停用' || '额度未知' || '按当前额度试算' => display.basisLabel,
      _ => null,
    };

    final String tag;
    final String amountText;
    final Color tagColor;
    if (!display.known) {
      tag = '已用';
      amountText = formatMoney(budget.spent);
      tagColor = colorScheme.onSurfaceVariant;
    } else if (display.tier == 'over') {
      tag = '超支';
      amountText = formatMoney(display.overAmount);
      tagColor = colorScheme.error;
    } else if (display.tier == 'exhausted') {
      tag = '刚好用完';
      amountText = '';
      tagColor = colorScheme.onSurfaceVariant;
    } else if (display.near) {
      tag = '快用完 · 剩';
      amountText = formatMoney(display.remaining);
      tagColor = Theme.of(context).brightness == Brightness.dark
          ? financeColors.warning
          : Color.alphaBlend(
              colorScheme.onSurface.withValues(alpha: 0.5),
              financeColors.warning,
            );
    } else {
      tag = '剩余';
      amountText = formatMoney(display.remaining);
      tagColor = colorScheme.onSurfaceVariant;
    }

    final fillColor = display.tier == 'over'
        ? colorScheme.error
        : display.near
        ? financeColors.warning
        : financeColors.brand;
    final drawRatio = display.known && display.allowance > 0
        ? (budget.spent / display.allowance).clamp(0.0, 1.0).toDouble()
        : 0.0;

    return Semantics(
      container: true,
      label: display.known
          ? '${budget.categoryName}，额度 ${formatMoney(display.allowance)}，'
                '已用 ${formatMoney(budget.spent)}，$tag $amountText'
          : '${budget.categoryName}，${hint ?? '额度未知'}，已用 ${formatMoney(budget.spent)}',
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              _CategoryBadge(
                icon: _budgetIcon(budget),
                name: budget.categoryName,
                color: fillColor,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            budget.categoryName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(fontWeight: FontWeight.w600),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Flexible(
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            alignment: Alignment.centerRight,
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                if (hint != null) ...[
                                  Text(
                                    hint,
                                    style: Theme.of(context)
                                        .textTheme
                                        .labelSmall
                                        ?.copyWith(
                                          color: financeColors.warning,
                                        ),
                                  ),
                                  const SizedBox(width: 6),
                                ],
                                Text(
                                  tag,
                                  style: Theme.of(context).textTheme.labelSmall
                                      ?.copyWith(color: tagColor),
                                ),
                                if (amountText.isNotEmpty) ...[
                                  const SizedBox(width: 6),
                                  Text(
                                    amountText,
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleSmall
                                        ?.copyWith(fontWeight: FontWeight.w700),
                                  ),
                                ],
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),
                    if (display.known) ...[
                      const SizedBox(height: 6),
                      _BudgetTrack(
                        ratio: drawRatio,
                        fillColor: fillColor,
                        trackColor: colorScheme.surfaceContainerHighest,
                        index: index,
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _BudgetTrack extends StatelessWidget {
  const _BudgetTrack({
    required this.ratio,
    required this.fillColor,
    required this.trackColor,
    required this.index,
  });

  final double ratio;
  final Color fillColor;
  final Color trackColor;
  final int index;

  @override
  Widget build(BuildContext context) {
    const barHeight = 8.0;
    return LayoutBuilder(
      builder: (context, constraints) {
        final width = constraints.maxWidth;
        return SizedBox(
          width: width,
          height: barHeight,
          child: Stack(
            children: [
              Positioned.fill(
                child: Container(
                  key: ValueKey('home-category-budget-track-$index'),
                  decoration: BoxDecoration(
                    color: trackColor,
                    borderRadius: BorderRadius.circular(barHeight / 2),
                  ),
                ),
              ),
              Positioned(
                left: 0,
                top: 0,
                width: width * ratio,
                height: barHeight,
                child: Container(
                  key: ValueKey('home-category-budget-fill-$index'),
                  decoration: BoxDecoration(
                    color: fillColor,
                    borderRadius: BorderRadius.circular(barHeight / 2),
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _CategoryBadge extends StatelessWidget {
  const _CategoryBadge({
    required this.icon,
    required this.name,
    required this.color,
  });

  final String icon;
  final String name;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final surface = scheme.brightness == Brightness.dark
        ? scheme.surfaceContainerLow
        : scheme.surface;
    final fill = color.withValues(alpha: 0.12);
    final foreground = ledgerGlyphColor(color, surface);
    return Container(
      width: 32,
      height: 32,
      decoration: BoxDecoration(color: fill, shape: BoxShape.circle),
      child: Center(
        child: LedgerIcon(
          icon: icon,
          size: 18,
          color: foreground,
          fallback: ledgerCategoryFallbackIcon(icon, categoryName: name),
        ),
      ),
    );
  }
}

String _budgetIcon(BudgetItem budget) {
  if (budget.categoryId != null && budget.categoryId!.isNotEmpty) {
    return budget.categoryId!;
  }
  return budget.categoryName;
}

int _toCents(double value) => (value * 100).round();

int _sumCents(Iterable<CategoryStatItem> items) =>
    items.fold<int>(0, (sum, item) => sum + _toCents(item.amount));

bool _sameDoubles(List<double> a, List<double> b) {
  if (a.length != b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i] != b[i]) return false;
  }
  return true;
}

bool _sameColors(List<Color> a, List<Color> b) {
  if (a.length != b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i].toARGB32() != b[i].toARGB32()) return false;
  }
  return true;
}
