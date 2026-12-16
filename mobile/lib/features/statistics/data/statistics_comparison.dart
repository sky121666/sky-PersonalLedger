import 'dart:math' as math;

import 'statistics_models.dart';

/// 上月同期支出比较：按「同天数截止」对齐，只比较支出。
///
/// Web 统计页使用同一口径：当前月只累计到今天（最后一天），历史月累计到
/// 该月最后一天；上月截止日再与上月实际天数取较小值，因此 3 月 31 日会与
/// 2 月 28/29 日对齐。金额在比较前统一换算成整数分，避免浮点误差。
class SamePeriodComparison {
  const SamePeriodComparison({
    required this.cutoffDay,
    required this.currentExpenseCents,
    required this.previousExpenseCents,
    required this.percent,
  });

  /// 当前月与上月共同使用的截止日（1-31）。
  final int cutoffDay;

  /// 当前月截至 [cutoffDay] 的支出，单位：分。
  final int currentExpenseCents;

  /// 上月同期截至 [cutoffDay] 的支出，单位：分。
  final int previousExpenseCents;

  /// 相对上月同期的变化百分比；上月同期为 0 时无法计算，返回 null。
  final double? percent;

  double get currentExpense => currentExpenseCents / 100;

  double get previousExpense => previousExpenseCents / 100;
}

/// 计算同天数截止日。
///
/// [selectedMonth] 和 [previousMonth] 形如 `YYYY-MM`。当前月只截到今天，
/// 其它月份截到该月最后一天；上月天数更少时截到上月最后一天。
int samePeriodCutoff({
  required String selectedMonth,
  required String previousMonth,
  required DateTime today,
}) {
  final selected = _parseMonth(selectedMonth);
  final previous = _parseMonth(previousMonth);
  if (selected == null || previous == null) {
    throw const FormatException('统计月份格式不正确');
  }

  final currentMonth = _formatMonth(today);
  final selectedCutoff = selectedMonth == currentMonth
      ? today.day
      : _daysInMonth(selected.year, selected.month);
  return math.min(selectedCutoff, _daysInMonth(previous.year, previous.month));
}

/// 汇总某月截至 [cutoffDay] 的支出，返回整数分。
///
/// 不属于 [month] 的行、非法的日期、非有限金额都不计入，避免迟到的其它
/// 月份结果混进比较。
int expenseThroughDayCents(
  List<TrendItem> items, {
  required String month,
  required int cutoffDay,
}) {
  var cents = 0;
  for (final item in items) {
    if (!_belongsToMonth(item.date, month)) {
      continue;
    }
    final day = _dayOf(item.date);
    if (day == null || day < 1 || day > cutoffDay) {
      continue;
    }
    if (!item.expense.isFinite) {
      continue;
    }
    cents += (item.expense * 100).round();
  }
  return cents;
}

/// 生成上月同期比较；任一月份缺少有效数据时返回 null。
///
/// 当前月趋势为空、上月请求失败或返回空结果、两个月份的行与所选月份不匹配
/// 时都不展示比较，避免把空数据或过期数据误报为「同期下降」。
SamePeriodComparison? samePeriodComparison({
  required String selectedMonth,
  required String previousMonth,
  required List<TrendItem> currentItems,
  required List<TrendItem>? previousItems,
  required DateTime today,
}) {
  if (_parseMonth(selectedMonth) == null ||
      _parseMonth(previousMonth) == null ||
      currentItems.isEmpty ||
      previousItems == null ||
      previousItems.isEmpty) {
    return null;
  }
  if (!_hasRowsForMonth(currentItems, selectedMonth) ||
      !_hasRowsForMonth(previousItems, previousMonth)) {
    return null;
  }

  final cutoffDay = samePeriodCutoff(
    selectedMonth: selectedMonth,
    previousMonth: previousMonth,
    today: today,
  );
  final currentCents = expenseThroughDayCents(
    currentItems,
    month: selectedMonth,
    cutoffDay: cutoffDay,
  );
  final previousCents = expenseThroughDayCents(
    previousItems,
    month: previousMonth,
    cutoffDay: cutoffDay,
  );
  final percent = previousCents > 0
      ? ((currentCents - previousCents) * 1000 / previousCents).round() / 10
      : null;

  return SamePeriodComparison(
    cutoffDay: cutoffDay,
    currentExpenseCents: currentCents,
    previousExpenseCents: previousCents,
    percent: percent,
  );
}

bool _hasRowsForMonth(List<TrendItem> items, String month) {
  return items.any((item) => _belongsToMonth(item.date, month));
}

bool _belongsToMonth(String value, String month) {
  return value.length >= 7 && value.substring(0, 7) == month;
}

int? _dayOf(String value) {
  if (!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(value)) {
    return null;
  }
  return int.tryParse(value.substring(8, 10));
}

DateTime? _parseMonth(String value) {
  if (!RegExp(r'^[1-9]\d{3}-(0[1-9]|1[0-2])$').hasMatch(value)) {
    return null;
  }
  return DateTime.tryParse('$value-01');
}

String _formatMonth(DateTime date) {
  return '${date.year}-${date.month.toString().padLeft(2, '0')}';
}

int _daysInMonth(int year, int month) => DateTime(year, month + 1, 0).day;
