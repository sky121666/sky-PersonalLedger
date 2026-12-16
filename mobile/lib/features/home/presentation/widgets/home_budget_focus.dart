import 'package:material_ui/material_ui.dart';

import '../../../../app/theme/app_theme.dart';
import '../../../../app/widgets/premium_surface.dart';
import '../../../../core/formatters/money_formatter.dart';
import '../../data/home_repository.dart';
import 'home_card_spacing.dart';

class HomeBudgetFocus extends StatelessWidget {
  const HomeBudgetFocus({
    super.key,
    required this.summary,
    required this.onTap,
  });

  final BudgetSummary summary;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final remaining = summary.remainingAmount;
    final over = summary.remainingTier == 'over';
    final exhausted = summary.remainingTier == 'exhausted';
    final title = remaining == null
        ? summary.basisLabel ?? '额度未知'
        : over
        ? '预算超支'
        : exhausted
        ? '刚好用完'
        : '预算剩余';
    final percent = summary.hasKnownAllowance ? summary.percentage : null;
    final color = over
        ? scheme.error
        : summary.isNearLimit
        ? AppTheme.financeColors(context).warning
        : scheme.primary;
    final days = summary.daysRemaining;
    final secondary = [
      if (summary.scopeBasis == 'current_settings_trial') '试算',
      if (summary.isNearLimit) '接近额度',
      if (days > 0 && remaining != null) '剩 $days 天',
      if (remaining != null && remaining > 0 && summary.dailyAvailable != null)
        '日可用 ${formatMoney(summary.dailyAvailable!)}',
    ];
    if (!summary.shouldDisplay) {
      return PremiumSurface(
        padding: HomeCardSpacing.padding(context),
        onTap: onTap,
        child: Row(
          children: [
            Icon(Icons.track_changes_rounded, color: scheme.primary),
            const SizedBox(width: 10),
            const Expanded(child: Text('设置本月预算')),
            const Icon(Icons.chevron_right_rounded),
          ],
        ),
      );
    }
    final text = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          title,
          style: theme.textTheme.titleSmall?.copyWith(
            color: over ? scheme.error : scheme.onSurfaceVariant,
          ),
        ),
        if (remaining != null && !exhausted)
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              formatMoney(remaining.abs()),
              style: theme.textTheme.headlineLarge?.copyWith(
                color: over ? scheme.error : scheme.onSurface,
                fontWeight: FontWeight.w700,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
        const SizedBox(height: 6),
        Text(
          '已用 ${formatMoney(summary.totalSpent)}'
          "${remaining != null ? ' / ${formatMoney(summary.totalAmount!)}' : ''}",
          style: theme.textTheme.bodySmall?.copyWith(
            color: scheme.onSurfaceVariant,
          ),
        ),
        if (secondary.isNotEmpty) ...[
          const SizedBox(height: 4),
          Text(secondary.join(' · '), style: theme.textTheme.bodyMedium),
        ],
      ],
    );
    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
      key: const ValueKey('home-budget-focus'),
      onTap: onTap,
      child: Row(
        children: [
          Expanded(child: text),
          if (percent != null && percent.isFinite && percent >= 0) ...[
            const SizedBox(width: 10),
            SizedBox.square(
              dimension: 86,
              child: Stack(
                alignment: Alignment.center,
                children: [
                  Positioned.fill(
                    child: Padding(
                      padding: const EdgeInsets.all(5),
                      child: CircularProgressIndicator(
                        value: (percent / 100).clamp(0, 1),
                        color: color,
                        strokeCap: StrokeCap.round,
                        strokeWidth: 9,
                        backgroundColor: scheme.surfaceContainerHighest,
                        semanticsLabel: '预算使用率',
                        semanticsValue: '$percent%',
                      ),
                    ),
                  ),
                  ExcludeSemantics(
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          '${percent.round()}%',
                          style: theme.textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}
