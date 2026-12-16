import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/router/app_route_paths.dart';
import '../../../../app/theme/app_theme.dart';
import '../../../../app/widgets/premium_surface.dart';
import '../../../../core/formatters/money_formatter.dart';
import '../../../../core/storage/pending_write_store.dart';
import '../../../inventory/data/inventory_attention.dart';
import '../../../inventory/data/inventory_models.dart';
import '../../../inventory/data/inventory_repository.dart';
import '../../../inventory/data/inventory_rules.dart';
import '../../../inventory/presentation/inventory_attention_card.dart';
import '../../../reminders/data/reminder_repository.dart';
import '../../../statistics/data/statistics_models.dart';
import '../../../transactions/presentation/transaction_drilldown.dart';
import '../../data/home_repository.dart';
import 'home_card_spacing.dart';

class HomeCalendarCard extends StatelessWidget {
  const HomeCalendarCard({
    super.key,
    required this.trend,
    required this.month,
    this.today,
  });

  final DateTime? today;
  final TrendResponse trend;
  final String month;

  @override
  Widget build(BuildContext context) {
    final first = DateTime.parse('$month-01T00:00:00Z');
    final offset = first.weekday - DateTime.monday;
    final days = DateTime.utc(first.year, first.month + 1, 0).day;
    final byDate = {
      for (final item in trend.items)
        if (item.date.startsWith('$month-') &&
            item.income.isFinite &&
            item.expense.isFinite &&
            (item.income > 0 || item.expense > 0))
          item.date: item,
    };
    final peak = byDate.values.fold(
      0.0,
      (value, item) => item.expense > value ? item.expense : value,
    );
    final now = today ?? DateTime.now();
    final todayNumber = first.year == now.year && first.month == now.month
        ? now.day
        : null;
    final theme = Theme.of(context);
    final colors = AppTheme.financeColors(context);
    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
      child: Column(
        children: [
          const _Heading(Icons.calendar_month_outlined, '收支日历'),
          const SizedBox(height: 8),
          Row(
            children: [
              for (final label in '一二三四五六日'.split(''))
                Expanded(
                  child: Text(
                    label,
                    textAlign: TextAlign.center,
                    style: theme.textTheme.labelMedium?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 4),
          for (var start = 1 - offset; start <= days; start += 7)
            Row(
              children: [
                for (var day = start; day < start + 7; day++)
                  Expanded(
                    child: day < 1 || day > days
                        ? const SizedBox.shrink()
                        : _dayCell(
                            context,
                            day,
                            day == todayNumber,
                            peak,
                            byDate['$month-${day.toString().padLeft(2, '0')}'],
                          ),
                  ),
              ],
            ),
          const SizedBox(height: 6),
          Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 12,
            children: [
              Text(
                '+ 收入',
                style: theme.textTheme.labelMedium?.copyWith(
                  color: colors.income,
                ),
              ),
              if (peak > 0)
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (final opacity in [.06, .12, .18, .24])
                      Container(
                        width: 11,
                        height: 11,
                        margin: const EdgeInsets.only(right: 3),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(3),
                          color: colors.expense.withValues(alpha: opacity),
                        ),
                      ),
                  ],
                ),
              Text(
                '− 支出',
                style: theme.textTheme.labelMedium?.copyWith(
                  color: colors.expense,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _dayCell(
    BuildContext context,
    int day,
    bool isToday,
    double peak,
    TrendItem? item,
  ) {
    final theme = Theme.of(context);
    final colors = AppTheme.financeColors(context);
    final income = item != null && item.income > 0;
    final expense = item != null && item.expense > 0;
    final label = [
      if (isToday) '今天',
      '$day 日',
      if (income) '收入 ${formatMoney(item.income)}',
      if (expense) '支出 ${formatMoney(item.expense)}',
    ].join('，');
    return Semantics(
      label: label,
      button: item != null,
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: item == null
            ? null
            : () => openTrendDay(
                context,
                source: 'home',
                month: month,
                item: item,
              ),
        child: ExcludeSemantics(
          child: Container(
            key: ValueKey('calendar-day-$day'),
            constraints: const BoxConstraints(minHeight: 44),
            margin: const EdgeInsets.all(1.5),
            decoration: BoxDecoration(
              color: expense
                  ? colors.expense.withValues(
                      alpha: .055 + .185 * item.expense / peak,
                    )
                  : income
                  ? colors.income.withValues(alpha: .12)
                  : null,
              borderRadius: BorderRadius.circular(9),
              border: isToday
                  ? Border.all(color: theme.colorScheme.primary, width: 1.5)
                  : null,
            ),
            alignment: Alignment.center,
            padding: EdgeInsets.symmetric(vertical: isToday ? 2.5 : 4),
            child: Column(
              children: [
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    '$day',
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: isToday
                          ? theme.colorScheme.primary
                          : item == null
                          ? theme.colorScheme.onSurfaceVariant
                          : theme.colorScheme.onSurface,
                      fontFeatures: const [FontFeature.tabularFigures()],
                      fontWeight: item == null
                          ? FontWeight.normal
                          : FontWeight.bold,
                    ),
                  ),
                ),
                SizedBox(
                  height: 15,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (income)
                          Icon(Icons.add, size: 15, color: colors.income),
                        if (expense)
                          Icon(Icons.remove, size: 15, color: colors.expense),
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

class HomeAccountCard extends StatelessWidget {
  const HomeAccountCard({
    super.key,
    required this.accounts,
    required this.accountId,
  });

  final AccountListResponse accounts;
  final String? accountId;

  @override
  Widget build(BuildContext context) {
    final unset = accountId?.trim().isEmpty ?? true;
    final account = unset
        ? null
        : accounts.activeAccounts.where((a) => a.id == accountId).firstOrNull;
    final theme = Theme.of(context);
    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
      onTap: account == null
          ? null
          : () => context.push(
              '${AppRoutePaths.accountLogs}/${Uri.encodeComponent(account.id)}',
            ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _Heading(
            Icons.account_balance_wallet_outlined,
            '账户余额',
            arrow: account != null,
          ),
          const SizedBox(height: 10),
          if (account == null)
            Text(unset ? '请在首页编辑中选择账户' : '账户不可用，请重新选择')
          else ...[
            Text(account.name, maxLines: 2, overflow: TextOverflow.ellipsis),
            FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                formatMoney(account.currentBalance),
                style: theme.textTheme.headlineSmall,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class HomeRemindersCard extends ConsumerWidget {
  const HomeRemindersCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(reminderDashboardProvider);
    return PremiumSurface(
      padding: HomeCardSpacing.padding(context),
      onTap: () => context.push(AppRoutePaths.reminders),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const _Heading(Icons.notifications_none_rounded, '还款提醒', arrow: true),
          const SizedBox(height: 10),
          state.when(
            skipLoadingOnRefresh: false,
            loading: () =>
                const LinearProgressIndicator(semanticsLabel: '正在加载提醒'),
            error: (_, _) => Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                const Text('提醒加载失败'),
                TextButton(
                  onPressed: () => ref.invalidate(reminderDashboardProvider),
                  child: const Text('重试'),
                ),
              ],
            ),
            data: (dashboard) {
              final now = DateTime.now();
              final active = dashboard.activeReminders;
              if (active.isEmpty) return const Text('暂无还款提醒');
              active.sort(
                (a, b) =>
                    a.daysUntilPayment(now).compareTo(b.daysUntilPayment(now)),
              );
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final reminder in active.take(3))
                    _ReminderRow(reminder, reminder.daysUntilPayment(now)),
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}

class _ReminderRow extends StatelessWidget {
  const _ReminderRow(this.reminder, this.days);
  final ReminderItem reminder;
  final int days;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            reminder.displayName,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          Wrap(
            spacing: 12,
            children: [
              Text(
                days == 0 ? '今天还款' : '$days 天后还款',
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.primary,
                ),
              ),
              if (reminder.amount case final amount?) Text(formatMoney(amount)),
            ],
          ),
        ],
      ),
    );
  }
}

class _Heading extends StatelessWidget {
  const _Heading(this.icon, this.title, {this.arrow = false});
  final IconData icon;
  final String title;
  final bool arrow;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Row(
      children: [
        Icon(icon, size: 19, color: theme.colorScheme.primary),
        const SizedBox(width: 8),
        Expanded(child: Text(title, style: theme.textTheme.titleSmall)),
        if (arrow)
          Icon(
            Icons.chevron_right_rounded,
            color: theme.colorScheme.onSurfaceVariant,
          ),
      ],
    );
  }
}

final homeInventoryProvider = FutureProvider.autoDispose<List<InventoryItem>>((
  ref,
) async {
  final snapshot = ref.watch(inventoryOverviewProvider.future);
  final snoozes = ref.watch(inventorySnoozesProvider.future);
  final (data, keys) = await (snapshot, snoozes).wait;
  return inventoryAttentionItems(
    items: data.items,
    today: formatInventoryDate(DateTime.now()),
    snoozedKeys: keys,
  );
});

class HomeInventoryCard extends ConsumerStatefulWidget {
  const HomeInventoryCard({super.key, required this.items});

  static HomeInventoryCard? visible(WidgetRef ref) {
    final items = ref.watch(homeInventoryProvider).asData?.value;
    return items == null || items.isEmpty
        ? null
        : HomeInventoryCard(items: items);
  }

  final List<InventoryItem> items;
  @override
  ConsumerState<HomeInventoryCard> createState() => _HomeInventoryCardState();
}

class _HomeInventoryCardState extends ConsumerState<HomeInventoryCard> {
  bool _busy = false;

  Future<void> _act(InventoryItem item, StockBatch? batch) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final repo = ref.read(inventoryRepositoryProvider);
      final record = await ref
          .read(pendingWriteStoreProvider('inventory'))
          .read();
      if (!mounted) return;
      if (record != null) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('请先在物品页确认上次保存结果')));
        return;
      }
      if (batch == null) {
        await toggleInventoryRestock(repo, item);
      } else {
        await finishInventoryBatch(repo, item, batch);
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('更新失败，请在物品页核对库存')));
      }
    } finally {
      if (mounted) {
        ref.invalidate(inventoryOverviewProvider);
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) => InventoryAttentionCard(
    title: '物品待办',
    items: widget.items,
    busy: _busy,
    onAction: _act,
    onOpen: () => context.push(AppRoutePaths.inventory),
  );
}
