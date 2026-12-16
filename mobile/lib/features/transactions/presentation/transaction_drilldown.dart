import 'package:material_ui/material_ui.dart';

import '../../../core/formatters/money_formatter.dart';
import '../../statistics/data/statistics_models.dart';
import '../data/transaction_filters.dart';
import '../data/transaction_models.dart';
import 'transaction_details_page.dart';

const _sources = {
  'home': '首页',
  'statistics': '统计',
  'budgets': '预算',
  'family': '家庭',
  'tags': '标签',
};

/// Statistics and the general ledger can count different portions of a payment.
/// Keep the server's scope, not just the category and date.
TransactionFilters drilldownFilters({
  required String source,
  String? month,
  String? categoryId,
  String? memberId,
  String? tagName,
  String? day,
  String type = 'expense',
  bool unassignedMember = false,
  bool uncategorized = false,
}) {
  if (source == 'tags' && tagName != null && tagName.trim().isNotEmpty) {
    return TransactionFilters(tagName: tagName);
  }
  if (!_sources.containsKey(source) ||
      source == 'tags' ||
      month == null ||
      !RegExp(r'^[1-9]\d{3}-(0[1-9]|1[0-2])$').hasMatch(month) ||
      !const {'income', 'expense'}.contains(type) ||
      (memberId != null && (unassignedMember || memberId.isEmpty)) ||
      (categoryId != null && (uncategorized || categoryId.isEmpty))) {
    throw const FormatException('明细条件不完整');
  }
  final first = DateTime.parse('$month-01');
  final last = DateTime(first.year, first.month + 1, 0);
  final date = day == null ? null : DateTime.tryParse(day);
  if (day != null &&
      (date == null ||
          !day.startsWith('$month-') ||
          day.length != 10 ||
          date.toIso8601String().substring(0, 10) != day)) {
    throw const FormatException('日期超出所选月份');
  }
  return TransactionFilters(
    statistics: true,
    type: type == 'income' ? TransactionType.income : TransactionType.expense,
    startDate: date ?? first,
    endDate: date ?? last,
    memberId: memberId,
    categoryId: categoryId,
    unassignedMember: unassignedMember,
    uncategorized: uncategorized,
  );
}

/// 单一收支直接查账，同日有收有支时先选择要核对的金额。
Future<void> openTrendDay(
  BuildContext context, {
  required String source,
  required String month,
  required TrendItem item,
}) async {
  final amounts = {
    if (item.expense > 0) 'expense': item.expense,
    if (item.income > 0) 'income': item.income,
  };
  if (amounts.isEmpty) return;
  final type = amounts.length == 1
      ? amounts.keys.single
      : await showModalBottomSheet<String>(
          context: context,
          useRootNavigator: true,
          useSafeArea: true,
          builder: (sheet) => SafeArea(
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 16, bottom: 4),
                    child: Text(
                      item.date,
                      style: Theme.of(sheet).textTheme.titleMedium,
                    ),
                  ),
                  for (final entry in amounts.entries)
                    ListTile(
                      key: ValueKey('cashflow-${entry.key}'),
                      leading: Icon(
                        entry.key == 'income'
                            ? Icons.south_west_rounded
                            : Icons.north_east_rounded,
                      ),
                      title: Text(
                        '${entry.key == 'income' ? '收入' : '支出'}  ${formatMoney(entry.value)}',
                      ),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => Navigator.pop(sheet, entry.key),
                    ),
                ],
              ),
            ),
          ),
        );
  if (type == null || !context.mounted) return;
  await openTransactionDrilldown(
    context,
    source: source,
    month: month,
    day: item.date,
    type: type,
  );
}

Future<void> openTransactionDrilldown(
  BuildContext context, {
  required String source,
  String? month,
  String? categoryId,
  String? memberId,
  String? tagName,
  String? day,
  String type = 'expense',
  bool unassignedMember = false,
  bool uncategorized = false,
  String? label,
}) async {
  final TransactionFilters filters;
  try {
    filters = drilldownFilters(
      source: source,
      month: month,
      categoryId: categoryId,
      memberId: memberId,
      tagName: tagName,
      day: day,
      type: type,
      unassignedMember: unassignedMember,
      uncategorized: uncategorized,
    );
  } on FormatException catch (error) {
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(error.message)));
    return;
  }
  await _showDetails(context, filters, _sources[source]!, label);
}

/// The chart can cross a month or year boundary. Use exactly its first
/// and last local calendar days, including days without any expenses.
Future<void> openHomeExpenseRange(
  BuildContext context, {
  required DateTimeRange range,
  required String label,
}) => _showDetails(
  context,
  TransactionFilters(
    statistics: true,
    type: TransactionType.expense,
    startDate: range.start,
    endDate: range.end,
  ),
  _sources['home']!,
  label,
);

Future<void> _showDetails(
  BuildContext context,
  TransactionFilters filters,
  String sourceLabel,
  String? label,
) async {
  // Push above the shell. The source route keeps its month, scroll offset,
  // focus and filters, and the regular Transactions tab stays independent.
  final focus = FocusManager.instance.primaryFocus;
  await Navigator.of(context, rootNavigator: true).push<void>(
    MaterialPageRoute<void>(
      settings: const RouteSettings(name: '/transactions/filtered'),
      builder: (_) => TransactionDetailsPage(
        initialFilters: filters,
        sourceLabel: sourceLabel,
        filterLabel: label,
      ),
    ),
  );
  if (context.mounted &&
      focus?.context?.mounted == true &&
      focus!.canRequestFocus) {
    focus.requestFocus();
  }
}
