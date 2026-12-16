import 'package:material_ui/material_ui.dart';

import '../../../../core/formatters/money_formatter.dart';

import 'package:go_router/go_router.dart';

import '../../../../app/router/app_route_paths.dart';
import '../../../../app/theme/app_theme.dart';
import '../../../../app/widgets/premium_surface.dart';
import '../../data/home_repository.dart';
import 'home_card_spacing.dart';

class FamilyHomeSummaryCard extends StatelessWidget {
  const FamilyHomeSummaryCard({required this.summary, super.key});

  final FamilyHomeSummary summary;

  @override
  Widget build(BuildContext context) {
    final topMembers = summary.members.take(3).toList();
    final financeColors = AppTheme.financeColors(context);
    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
      key: const Key('family-home-summary-card'),
      accentColor: financeColors.income,
      onTap: () => context.push(AppRoutePaths.family),
      semanticLabel: '查看家庭支出详情',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '家庭支出',
                  style: Theme.of(context).textTheme.titleMedium
                      ?.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              Text(
                _formatCurrency(summary.totalExpense),
                style: Theme.of(context).textTheme.titleMedium
                    ?.copyWith(fontWeight: FontWeight.w700),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (topMembers.isEmpty)
            Text(
              '还没有家庭支出',
              style: Theme.of(context).textTheme.bodyMedium
                  ?.copyWith(color: Theme.of(context).colorScheme.outline),
            )
          else
            ...topMembers.map(
              (member) => Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  children: [
                    Expanded(child: Text(member.name)),
                    Text(_formatCurrency(member.expenseTotal)),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// 紧凑预算刻度：8px 可见填充条 + 当月时间进度刻度。
///
/// 填充与轨道都显式给出高度，避免 Row 子项高度为 0 时只剩刻度；
/// 真实使用率只用于无障碍语义，绘制宽度限制在轨道内。
class HomeBudgetPaceBar extends StatelessWidget {
  const HomeBudgetPaceBar({
    required this.summary,
    this.showCaption = true,
    super.key,
  });

  final bool showCaption;

  final BudgetSummary summary;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final total = summary.totalAmount ?? 0;
    // 语义使用真实使用率，即使超过 100% 也不钳掉。
    final rawRatio = total > 0 ? summary.totalSpent / total : 0.0;
    final usagePercent = total > 0 ? rawRatio * 100 : (summary.percentage ?? 0);
    final drawRatio = rawRatio.clamp(0.0, 1.0).toDouble();
    final tier = summary.remainingTier;
    final fillColor = tier == 'over'
        ? colorScheme.error
        : summary.isNearLimit || tier == 'exhausted'
        ? financeColors.warning
        : financeColors.brand;
    final pace = monthPaceFor(summary);
    const barHeight = 8.0;
    const tickWidth = 2.0;
    const barBoxHeight = 14.0;

    return Semantics(
      container: true,
      key: const ValueKey('home-budget-pace-bar'),
      label:
          '预算已用 ${usagePercent.toStringAsFixed(0)}%，'
          '月进度 ${pace.elapsed}/${pace.total} 天',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          LayoutBuilder(
            builder: (context, constraints) {
              final width = constraints.maxWidth;
              final top = (barBoxHeight - barHeight) / 2;
              final maxTickLeft = (width - tickWidth).clamp(0.0, width);
              final tickLeft = (pace.fraction * maxTickLeft).clamp(
                0.0,
                maxTickLeft,
              );
              return SizedBox(
                width: width,
                height: barBoxHeight,
                child: Stack(
                  children: [
                    Positioned(
                      left: 0,
                      right: 0,
                      top: top,
                      height: barHeight,
                      child: Container(
                        key: const ValueKey('home-budget-pace-track'),
                        decoration: BoxDecoration(
                          color: colorScheme.surfaceContainerHighest,
                          borderRadius: BorderRadius.circular(barHeight / 2),
                        ),
                      ),
                    ),
                    Positioned(
                      left: 0,
                      top: top,
                      width: width * drawRatio,
                      height: barHeight,
                      child: Container(
                        key: const ValueKey('home-budget-pace-fill'),
                        decoration: BoxDecoration(
                          color: fillColor,
                          borderRadius: BorderRadius.circular(barHeight / 2),
                        ),
                      ),
                    ),
                    Positioned(
                      left: tickLeft,
                      top: 1,
                      width: tickWidth,
                      height: barBoxHeight - 2,
                      child: Container(
                        key: const ValueKey('home-budget-pace-tick'),
                        color: colorScheme.onSurface,
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
          if (showCaption) const SizedBox(height: 4),
          if (showCaption)
            Text(
              '月进度 ${pace.elapsed}/${pace.total} 天',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall
                  ?.copyWith(color: colorScheme.onSurfaceVariant),
            ),
        ],
      ),
    );
  }
}

/// 用 metadata.currentMonth 定位正确年月，天数含今天。
({double fraction, int elapsed, int total}) monthPaceFor(
  BudgetSummary summary,
) {
  final now = DateTime.now();
  var year = now.year;
  var month = now.month;
  final currentMonth = summary.metadata?.currentMonth;
  if (currentMonth != null && currentMonth.isNotEmpty) {
    final parts = currentMonth.split('-');
    if (parts.length >= 2) {
      final parsedYear = int.tryParse(parts[0].trim());
      final parsedMonth = int.tryParse(parts[1].trim());
      if (parsedYear != null &&
          parsedMonth != null &&
          parsedMonth >= 1 &&
          parsedMonth <= 12) {
        year = parsedYear;
        month = parsedMonth;
      }
    }
  }
  final total = DateTime(year, month + 1, 0).day;
  if (total <= 0) return (fraction: 0.0, elapsed: 0, total: 0);
  final daysLeft = summary.daysRemaining.clamp(1, total);
  final elapsed = total - daysLeft + 1;
  return (fraction: elapsed / total, elapsed: elapsed, total: total);
}

String _formatCurrency(double value) {
  return formatMoney(value);
}
