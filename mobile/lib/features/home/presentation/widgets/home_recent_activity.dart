import 'package:material_ui/material_ui.dart';

import '../../../../app/theme/app_theme.dart';
import '../../../../app/widgets/ledger_icon.dart';
import '../../../../core/formatters/money_formatter.dart';
import '../../../statistics/data/statistics_models.dart';
import '../../../transactions/data/transaction_models.dart';
import '../../../transactions/presentation/quick_transaction_page.dart';
import '../../../transactions/presentation/quick_transaction_sheet.dart';
import 'home_card_spacing.dart';

/// 首页「交易优先」中的可复用区块：近 7 日支出柱图 + 常用分类快捷记账。
///
/// 柱图只读取 [trend] 中每日支出，不会用 [recent] 反推每天总额；
/// 分类捷径只使用 [recent] 统计使用频次并去重。图表点击跳 [onStatistics]，
/// 分类点击只打开预填类型/分类的新建表单，不直接提交。
class HomeRecentActivity extends StatelessWidget {
  const HomeRecentActivity({
    super.key,
    required this.trend,
    required this.recent,
    required this.onStatistics,
    this.previousTrend,
    this.onDayTap,
    this.now,
  });

  final TrendResponse trend;
  final TrendResponse? previousTrend;
  final ValueChanged<String>? onDayTap;
  final List<TransactionItem> recent;
  final VoidCallback onStatistics;

  /// 与首页使用同一个日期，避免跨月刷新时混用不同时间窗口。
  final DateTime? now;

  @override
  Widget build(BuildContext context) {
    final reference = now ?? DateTime.now();
    final days = recentExpenseDays(trend, previousTrend, reference);
    final peak = days.isEmpty
        ? null
        : days.reduce((a, b) => b.expense > a.expense ? b : a);
    final shortcuts = _frequentCategories(recent);

    return Column(
      key: const ValueKey('home-recent-activity'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _buildChart(context, days, peak, reference),
        if (shortcuts.isNotEmpty) ...[
          const SizedBox(height: 12),
          _buildShortcuts(context, shortcuts),
        ],
      ],
    );
  }

  Widget _buildChart(
    BuildContext context,
    List<DayExpense> days,
    DayExpense? peak,
    DateTime reference,
  ) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final title = days.length < 7 ? '本月至今支出' : '近 7 天支出';
    final maxExpense = peak?.expense ?? 0.0;
    final peakMonth = peak != null && peak.date.month != reference.month
        ? '${peak.date.month}月'
        : '';

    return Semantics(
      button: true,
      label: '查看支出统计',
      child: Material(
        color: Theme.of(context).brightness == Brightness.dark
            ? colorScheme.surfaceContainerLow
            : colorScheme.surface,
        borderRadius: BorderRadius.circular(AppTheme.surfaceRadius),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: const ValueKey('home-recent-activity-chart'),
          onTap: onStatistics,
          child: Padding(
            padding: HomeCardSpacing.padding(
              context,
              const EdgeInsets.fromLTRB(14, 12, 14, 14),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(
                      Icons.bar_chart_rounded,
                      size: 18,
                      color: colorScheme.onSurfaceVariant,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      flex: 2,
                      child: Text(
                        title,
                        key: const ValueKey('home-recent-activity-chart-title'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleSmall
                            ?.copyWith(fontWeight: FontWeight.w600),
                      ),
                    ),
                    if (peak != null && peak.expense > 0) ...[
                      const SizedBox(width: 6),
                      Flexible(
                        flex: 3,
                        child: Text(
                          '最高 $peakMonth${peak.date.day}日 · ${formatMoney(peak.expense)}',
                          key: const ValueKey('home-recent-activity-peak'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          textAlign: TextAlign.end,
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(color: financeColors.expense),
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 14),
                SizedBox(
                  height: 82,
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      for (final day in days)
                        Expanded(
                          child: InkWell(
                            key: ValueKey(
                              'home-day-open-${_dateKey(day.date)}',
                            ),
                            onTap: onDayTap == null
                                ? null
                                : () => onDayTap!(_dateKey(day.date)),
                            child: _buildBar(
                              context,
                              day,
                              maxExpense,
                              isPeak: identical(day, peak) && day.expense > 0,
                              isToday: _sameDay(day.date, reference),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildBar(
    BuildContext context,
    DayExpense day,
    double maxExpense, {
    required bool isPeak,
    required bool isToday,
  }) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final ratio = maxExpense > 0
        ? (day.expense / maxExpense).clamp(0.0, 1.0)
        : 0.0;
    final barColor = isPeak
        ? financeColors.expense
        : colorScheme.primary.withValues(alpha: 0.42);

    return Semantics(
      label: '${day.date.month}月${day.date.day}日支出 ${formatMoney(day.expense)}',
      child: SizedBox(
        key: ValueKey('home-recent-activity-bar-${_dateKey(day.date)}'),
        height: 86,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final labelSpace = MediaQuery.textScalerOf(context).scale(16) + 6;
            final barSpace = (constraints.maxHeight - labelSpace).clamp(
              0.0,
              constraints.maxHeight,
            );
            final barHeight = ratio > 0
                ? (ratio * barSpace).clamp(3.0, barSpace)
                : 0.0;
            return Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  height: barSpace,
                  child: Align(
                    alignment: Alignment.bottomCenter,
                    child: Container(
                      width: double.infinity,
                      height: barHeight.toDouble(),
                      constraints: const BoxConstraints(maxWidth: 20),
                      decoration: BoxDecoration(
                        color: barColor,
                        borderRadius: const BorderRadius.vertical(
                          top: Radius.circular(5),
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  isToday ? '今天' : '${day.date.day}',
                  maxLines: 1,
                  overflow: TextOverflow.clip,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: isPeak
                        ? financeColors.expense
                        : colorScheme.onSurfaceVariant,
                    fontWeight: isPeak ? FontWeight.w700 : FontWeight.w400,
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _buildShortcuts(
    BuildContext context,
    List<_CategoryShortcut> shortcuts,
  ) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    return Semantics(
      label: '常用分类快捷记账',
      child: Row(
        children: [
          for (final shortcut in shortcuts)
            Expanded(
              child: _ShortcutTile(
                shortcut: shortcut,
                color: ledgerCategoryColor(
                  shortcut.color,
                  shortcut.type == TransactionType.income
                      ? financeColors.income
                      : colorScheme.primary,
                  colorScheme,
                ),
                labelColor: colorScheme.onSurfaceVariant,
                onTap: () => _openQuickSheet(context, shortcut),
              ),
            ),
        ],
      ),
    );
  }

  void _openQuickSheet(BuildContext context, _CategoryShortcut shortcut) {
    showQuickTransactionSheet(
      context,
      heroScope: 'home-recent-activity',
      builder: (sheetContext) => QuickTransactionPage(
        embedded: true,
        heroScope: 'home-recent-activity',
        initialType: shortcut.type,
        initialCategoryId: shortcut.id,
      ),
    );
  }
}

class _ShortcutTile extends StatelessWidget {
  const _ShortcutTile({
    required this.shortcut,
    required this.color,
    required this.labelColor,
    required this.onTap,
  });

  final _CategoryShortcut shortcut;
  final Color color;
  final Color labelColor;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: '记一笔${shortcut.name}',
      child: InkWell(
        key: ValueKey('home-recent-activity-shortcut-${shortcut.id}'),
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: color.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Center(
                  child: LedgerIcon(
                    icon: shortcut.icon,
                    size: 22,
                    color: color,
                    fallback: ledgerCategoryFallbackIcon(
                      shortcut.icon,
                      categoryName: shortcut.name,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 6),
              Text(
                shortcut.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelSmall
                    ?.copyWith(color: labelColor),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class DayExpense {
  const DayExpense({required this.date, required this.expense});

  final DateTime date;
  final double expense;
}

class _CategoryShortcut {
  const _CategoryShortcut({
    required this.id,
    required this.name,
    required this.icon,
    required this.color,
    required this.type,
    required this.count,
    required this.latest,
  });

  final String id;
  final String name;
  final String icon;
  final String color;
  final TransactionType type;
  final int count;
  final DateTime latest;

  _CategoryShortcut merge(TransactionItem item, String id) {
    final isNewer = item.transactionDate.isAfter(latest);
    return _CategoryShortcut(
      id: id,
      name: isNewer && item.category!.name.trim().isNotEmpty
          ? item.category!.name.trim()
          : name,
      icon: isNewer ? item.category!.icon : icon,
      color: isNewer ? item.category!.color : color,
      type: isNewer ? item.type : type,
      count: count + 1,
      latest: isNewer ? item.transactionDate : latest,
    );
  }
}

/// 上月尚未返回或读取失败时只展示本月至今，避免把未加载的日期算成零。
List<DayExpense> recentExpenseDays(
  TrendResponse current,
  TrendResponse? previous,
  DateTime now,
) {
  final today = DateTime(now.year, now.month, now.day);
  final monthStart = DateTime(now.year, now.month);
  var start = DateTime(today.year, today.month, today.day - 6);
  if (previous == null && start.isBefore(monthStart)) start = monthStart;
  final expenseByDate = <String, double>{};
  void collect(TrendResponse trend, DateTime month) {
    for (final item in trend.items) {
      final date = _parseDate(item.date);
      if (date == null ||
          date.year != month.year ||
          date.month != month.month) {
        continue;
      }
      final key = _dateKey(date);
      if (item.expense.isFinite && item.expense >= 0) {
        expenseByDate[key] = (expenseByDate[key] ?? 0) + item.expense;
      }
    }
  }

  collect(current, monthStart);
  if (previous != null) collect(previous, DateTime(now.year, now.month - 1));

  final days = <DayExpense>[];
  for (var offset = 0; ; offset += 1) {
    final date = DateTime(start.year, start.month, start.day + offset);
    if (date.isAfter(today)) break;
    days.add(
      DayExpense(date: date, expense: expenseByDate[_dateKey(date)] ?? 0),
    );
  }
  return days;
}

/// 按最近交易统计收支分类使用频次，去重后取最多 4 个。
List<_CategoryShortcut> _frequentCategories(List<TransactionItem> recent) {
  final byId = <String, _CategoryShortcut>{};
  for (final item in recent) {
    if (item.type == TransactionType.transfer ||
        item.isManagedTransaction ||
        item.isSystemSeed) {
      continue;
    }
    final category = item.category;
    if (category == null) continue;
    final id = category.id.isNotEmpty ? category.id : item.categoryId;
    if (id == null || id.isEmpty) continue;
    if (category.name.trim().isEmpty) continue;
    final existing = byId[id];
    byId[id] = existing == null
        ? _CategoryShortcut(
            id: id,
            name: category.name.trim(),
            icon: category.icon,
            color: category.color,
            type: item.type,
            count: 1,
            latest: item.transactionDate,
          )
        : existing.merge(item, id);
  }
  final result = byId.values.toList()
    ..sort((a, b) {
      final byCount = b.count.compareTo(a.count);
      if (byCount != 0) return byCount;
      return b.latest.compareTo(a.latest);
    });
  return result.take(4).toList();
}

DateTime? _parseDate(String raw) {
  final parts = raw.trim().split(RegExp(r'[-/]'));
  if (parts.length < 3) return null;
  final year = int.tryParse(parts[0]);
  final month = int.tryParse(parts[1]);
  final day = int.tryParse(parts[2]);
  if (year == null || month == null || day == null) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  final parsed = DateTime(year, month, day);
  return parsed.month == month ? parsed : null;
}

String _dateKey(DateTime date) {
  return '${date.year.toString().padLeft(4, '0')}-'
      '${date.month.toString().padLeft(2, '0')}-'
      '${date.day.toString().padLeft(2, '0')}';
}

bool _sameDay(DateTime a, DateTime b) {
  return a.year == b.year && a.month == b.month && a.day == b.day;
}
