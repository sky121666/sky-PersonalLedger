import 'package:material_ui/material_ui.dart';

import '../../../../app/theme/app_theme.dart';
import '../../../../core/formatters/money_formatter.dart';
import '../../data/transaction_models.dart';

double? transactionDisplayAmount(TransactionItem item, bool statistics) =>
    statistics ? item.consumptionAmount : item.amount;

class TransactionDay {
  TransactionDay(this.date);
  final DateTime date;
  int income = 0;
  int expense = 0;
  int transfers = 0;
  bool incomplete = false;

  void add(TransactionItem item, bool statistics) {
    final value = transactionDisplayAmount(item, statistics);
    if (value == null || !value.isFinite) {
      incomplete = true;
      return;
    }
    final cents = (value * 100).round();
    switch (item.type) {
      case TransactionType.income:
        income += cents;
      case TransactionType.expense:
        expense += cents;
      case TransactionType.transfer:
        transfers++;
    }
  }
}

/// Keys are item offsets, so the list stays lazy even with many transactions.
Map<int, TransactionDay> groupTransactionDays(
  List<TransactionItem> items,
  bool statistics,
) {
  final groups = <int, TransactionDay>{};
  TransactionDay? group;
  for (final (i, item) in items.indexed) {
    if (group == null ||
        !DateUtils.isSameDay(group.date, item.transactionDate)) {
      group = TransactionDay(item.transactionDate);
      groups[i] = group;
    }
    group.add(item, statistics);
  }
  return groups;
}

class TransactionDayHeader extends StatelessWidget {
  const TransactionDayHeader({
    super.key,
    required this.day,
    required this.partial,
  });
  final TransactionDay day;
  final bool partial;

  @override
  Widget build(BuildContext context) {
    final date = day.date;
    final now = DateTime.now();
    // 用 UTC 日期差算出「今天/昨天」，避免夏令时让天数偏移。
    final dayOffset = DateTime.utc(
      date.year,
      date.month,
      date.day,
    ).difference(DateTime.utc(now.year, now.month, now.day)).inDays;
    // 近两天用相对日期，其余保留月日，跨年才补年份，避免小屏日期过长。
    final caption = dayOffset == 0
        ? '今天'
        : dayOffset == -1
        ? '昨天'
        : '${date.year == now.year ? '' : '${date.year}年'}${date.month}月${date.day}日';
    final theme = Theme.of(context);
    final colors = AppTheme.financeColors(context);
    final style = theme.textTheme.labelMedium?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    Widget amount(String name, int cents, Color color) => Text(
      '$name ${formatMoney(cents / 100)}',
      style: style?.copyWith(color: color),
    );
    final parts = [
      if (partial) '已加载小计',
      if (day.incomplete)
        '金额待确认'
      else ...[
        if (day.income != 0) '收 ${formatMoney(day.income / 100)}',
        if (day.expense != 0) '支 ${formatMoney(day.expense / 100)}',
      ],
      if (day.transfers > 0) '转账 ${day.transfers} 笔',
    ];
    return Semantics(
      key: ValueKey(
        'transaction-day-header-${date.year}-${date.month}-${date.day}',
      ),
      container: true,
      header: true,
      label: [caption, ...parts].join('，'),
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(6, 12, 6, 6),
          child: Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 10,
            runSpacing: 3,
            children: [
              Text(
                caption,
                style: theme.textTheme.labelLarge?.copyWith(
                  fontWeight: FontWeight.w600,
                ),
              ),
              Wrap(
                spacing: 10,
                runSpacing: 3,
                children: [
                  if (partial) Text('已加载小计', style: style),
                  if (day.incomplete)
                    Text('金额待确认', style: style)
                  else ...[
                    if (day.income != 0) amount('收', day.income, colors.income),
                    if (day.expense != 0)
                      amount('支', day.expense, colors.expense),
                  ],
                  if (day.transfers > 0)
                    Text('转账 ${day.transfers} 笔', style: style),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
