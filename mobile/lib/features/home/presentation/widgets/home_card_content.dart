import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/router/app_route_paths.dart';
import '../../../../app/widgets/premium_surface.dart';
import '../../../../core/formatters/money_formatter.dart';
import '../../../ai/data/ai_report_repository.dart';
import '../../../lendings/data/lending_repository.dart';
import '../../data/home_layout.dart';
import 'home_card_spacing.dart';

extension HomeCardVisuals on HomeLayoutCard {
  IconData get icon => switch (this) {
    HomeLayoutCard.flow => Icons.swap_vert_rounded,
    HomeLayoutCard.spending => Icons.donut_large_rounded,
    HomeLayoutCard.budget => Icons.savings_outlined,
    HomeLayoutCard.budgetFocus => Icons.track_changes_rounded,
    HomeLayoutCard.categoryBudgets => Icons.view_list_outlined,
    HomeLayoutCard.activity => Icons.bar_chart_rounded,
    HomeLayoutCard.recent => Icons.receipt_long_outlined,
    HomeLayoutCard.trend => Icons.show_chart_rounded,
    HomeLayoutCard.assets => Icons.account_balance_outlined,
    HomeLayoutCard.accounts => Icons.account_balance_wallet_outlined,
    HomeLayoutCard.family => Icons.people_alt_outlined,
    HomeLayoutCard.calendar => Icons.calendar_month_outlined,
    HomeLayoutCard.account => Icons.credit_card_rounded,
    HomeLayoutCard.inventory => Icons.inventory_2_outlined,
    HomeLayoutCard.reminders => Icons.notifications_none_rounded,
    HomeLayoutCard.lending => Icons.handshake_outlined,
    HomeLayoutCard.ai => Icons.auto_awesome_outlined,
  };

  String get route => switch (this) {
    HomeLayoutCard.budget ||
    HomeLayoutCard.budgetFocus ||
    HomeLayoutCard.categoryBudgets => AppRoutePaths.budgets,
    HomeLayoutCard.accounts ||
    HomeLayoutCard.assets ||
    HomeLayoutCard.account => AppRoutePaths.accounts,
    HomeLayoutCard.recent ||
    HomeLayoutCard.calendar => AppRoutePaths.transactions,
    HomeLayoutCard.family => AppRoutePaths.family,
    HomeLayoutCard.inventory => AppRoutePaths.inventory,
    HomeLayoutCard.reminders => AppRoutePaths.reminders,
    HomeLayoutCard.lending => AppRoutePaths.lendings,
    HomeLayoutCard.ai => AppRoutePaths.aiReports,
    _ => AppRoutePaths.statistics,
  };
}

/// 隐私模式不挂载真实卡片，图表、辅助功能和触控浮层都拿不到金额。
class PrivateHomeCard extends StatelessWidget {
  const PrivateHomeCard(this.card, {super.key});
  final HomeLayoutCard card;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
      onTap: () => context.push(card.route),
      semanticLabel: '${card.label}，金额已隐藏，打开详情',
      child: ExcludeSemantics(
        child: Row(
          children: [
            Icon(card.icon, color: theme.colorScheme.primary, size: 20),
            const SizedBox(width: 12),
            Expanded(
              child: Text(card.label, style: theme.textTheme.titleSmall),
            ),
            Text(
              '••••',
              style: theme.textTheme.titleMedium?.copyWith(
                letterSpacing: 3,
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            const SizedBox(width: 6),
            Icon(
              Icons.chevron_right_rounded,
              size: 18,
              color: theme.colorScheme.outline,
            ),
          ],
        ),
      ),
    );
  }
}

/// 只读取摘要。打开首页不会触发报告生成或计费。
class HomeReportCard extends ConsumerWidget {
  const HomeReportCard({super.key, required this.card})
    : assert(card == HomeLayoutCard.ai || card == HomeLayoutCard.lending);

  final HomeLayoutCard card;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final lending = card == HomeLayoutCard.lending;
    final text = lending
        ? ref
              .watch(lendingDashboardProvider)
              .whenData(
                (data) =>
                    '应收 ${formatMoney(data.summary.totalReceivable)}   应付 ${formatMoney(data.summary.totalPayable)}',
              )
        : ref.watch(aiReportsProvider).whenData((reports) {
            final ready = reports.where((r) => r.status == 'completed').length;
            final running = reports.where((r) => r.status == 'running').length;
            return running > 0
                ? '已完成 $ready 份 · 生成中 $running 份'
                : ready > 0
                ? '已完成 $ready 份报告'
                : '暂无已完成报告';
          });
    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
      onTap: () => context.push(card.route),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(card.icon, size: 19, color: theme.colorScheme.primary),
              const SizedBox(width: 8),
              Expanded(
                child: Text(card.label, style: theme.textTheme.titleMedium),
              ),
              const Icon(Icons.chevron_right_rounded, size: 18),
            ],
          ),
          const SizedBox(height: 8),
          text.when(
            data: (value) => Text(value, style: theme.textTheme.bodyMedium),
            loading: () => const LinearProgressIndicator(),
            error: (_, _) => TextButton.icon(
              icon: const Icon(Icons.refresh_rounded),
              label: const Text('重新加载'),
              onPressed: () {
                if (lending) {
                  ref.invalidate(lendingDashboardProvider);
                } else {
                  ref.invalidate(aiReportsProvider);
                }
              },
            ),
          ),
        ],
      ),
    );
  }
}
