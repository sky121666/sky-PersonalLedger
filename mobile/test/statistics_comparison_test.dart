import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/statistics/data/statistics_comparison.dart';
import 'package:personal_ledger/features/statistics/data/statistics_models.dart';

TrendItem _item(String date, double expense) {
  return TrendItem(date: date, income: 0, expense: expense, balance: -expense);
}

void main() {
  group('samePeriodCutoff', () {
    test('当前月只截止到今天', () {
      expect(
        samePeriodCutoff(
          selectedMonth: '2026-12',
          previousMonth: '2026-11',
          today: DateTime(2026, 12, 13),
        ),
        13,
      );
    });

    test('月初截止到 1 日', () {
      expect(
        samePeriodCutoff(
          selectedMonth: '2026-12',
          previousMonth: '2026-11',
          today: DateTime(2026, 12, 1),
        ),
        1,
      );
    });

    test('历史月份截止到月末，并与上月天数取较小值', () {
      expect(
        samePeriodCutoff(
          selectedMonth: '2026-03',
          previousMonth: '2026-02',
          today: DateTime(2026, 12, 13),
        ),
        28,
      );
      expect(
        samePeriodCutoff(
          selectedMonth: '2024-03',
          previousMonth: '2024-02',
          today: DateTime(2026, 12, 13),
        ),
        29,
      );
    });

    test('闰年二月与跨年切换', () {
      expect(
        samePeriodCutoff(
          selectedMonth: '2024-02',
          previousMonth: '2024-01',
          today: DateTime(2026, 12, 13),
        ),
        29,
      );
      expect(
        samePeriodCutoff(
          selectedMonth: '2024-01',
          previousMonth: '2023-12',
          today: DateTime(2026, 12, 13),
        ),
        31,
      );
    });

    test('无效月份抛出格式错误', () {
      expect(
        () => samePeriodCutoff(
          selectedMonth: '2026-13',
          previousMonth: '2026-12',
          today: DateTime(2026, 12, 13),
        ),
        throwsFormatException,
      );
    });
  });

  group('expenseThroughDayCents', () {
    test('只累计截止日前的本月支出，并按分求和', () {
      final cents = expenseThroughDayCents(
        [
          _item('2026-12-01', 0.1),
          _item('2026-12-02', 0.2),
          _item('2026-12-13', 1),
          _item('2026-12-14', 99),
          _item('2026-11-30', 50),
        ],
        month: '2026-12',
        cutoffDay: 13,
      );

      expect(cents, 130);
    });

    test('忽略非法日期与非有限金额', () {
      final cents = expenseThroughDayCents(
        [
          _item('2026-12-00', 5),
          _item('2026-12-40', 5),
          _item('2026-12', 5),
          _item('2026-12-01', double.nan),
          _item('2026-12-01', double.infinity),
          _item('2026-12-01', 2.5),
        ],
        month: '2026-12',
        cutoffDay: 31,
      );

      expect(cents, 250);
    });
  });

  group('samePeriodComparison', () {
    test('同天数截止后计算金额与百分比', () {
      final comparison = samePeriodComparison(
        selectedMonth: '2026-12',
        previousMonth: '2026-11',
        currentItems: [
          _item('2026-12-01', 100),
          _item('2026-12-13', 200),
          _item('2026-12-14', 999),
        ],
        previousItems: [
          _item('2026-11-01', 100),
          _item('2026-11-13', 100),
          _item('2026-11-14', 999),
        ],
        today: DateTime(2026, 12, 13),
      );

      expect(comparison, isNotNull);
      expect(comparison!.cutoffDay, 13);
      expect(comparison.currentExpenseCents, 30000);
      expect(comparison.previousExpenseCents, 20000);
      expect(comparison.currentExpense, 300);
      expect(comparison.previousExpense, 200);
      expect(comparison.percent, 50);
    });

    test('上月同期为 0 时保留金额但不计算百分比', () {
      final comparison = samePeriodComparison(
        selectedMonth: '2026-12',
        previousMonth: '2026-11',
        currentItems: [_item('2026-12-01', 20)],
        previousItems: [
          TrendItem(date: '2026-11-01', income: 5, expense: 0, balance: 5),
        ],
        today: DateTime(2026, 12, 13),
      );

      expect(comparison, isNotNull);
      expect(comparison!.percent, isNull);
      expect(comparison.currentExpenseCents, 2000);
      expect(comparison.previousExpenseCents, 0);
    });

    test('无记录或上月请求失败时隐藏比较', () {
      final today = DateTime(2026, 12, 13);
      expect(
        samePeriodComparison(
          selectedMonth: '2026-12',
          previousMonth: '2026-11',
          currentItems: const [],
          previousItems: [_item('2026-11-01', 1)],
          today: today,
        ),
        isNull,
      );
      expect(
        samePeriodComparison(
          selectedMonth: '2026-12',
          previousMonth: '2026-11',
          currentItems: [_item('2026-12-01', 1)],
          previousItems: null,
          today: today,
        ),
        isNull,
      );
      expect(
        samePeriodComparison(
          selectedMonth: '2026-12',
          previousMonth: '2026-11',
          currentItems: [_item('2026-12-01', 1)],
          previousItems: const [],
          today: today,
        ),
        isNull,
      );
    });

    test('迟到或过期的其它月份结果不会混入比较', () {
      final today = DateTime(2026, 12, 13);
      expect(
        samePeriodComparison(
          selectedMonth: '2026-12',
          previousMonth: '2026-11',
          currentItems: [_item('2026-10-01', 1)],
          previousItems: [_item('2026-11-01', 1)],
          today: today,
        ),
        isNull,
      );
      expect(
        samePeriodComparison(
          selectedMonth: '2026-12',
          previousMonth: '2026-11',
          currentItems: [_item('2026-12-01', 1)],
          previousItems: [_item('2026-10-01', 1)],
          today: today,
        ),
        isNull,
      );
    });

    test('支出下降时百分比向下取整到一位小数', () {
      final comparison = samePeriodComparison(
        selectedMonth: '2026-12',
        previousMonth: '2026-11',
        currentItems: [_item('2026-12-01', 100)],
        previousItems: [_item('2026-11-01', 300)],
        today: DateTime(2026, 12, 13),
      );

      expect(comparison!.percent, -66.7);
    });

    test('历史年份的二月按当年天数对齐', () {
      final comparison = samePeriodComparison(
        selectedMonth: '2024-02',
        previousMonth: '2024-01',
        currentItems: [_item('2024-02-29', 100), _item('2024-02-28', 100)],
        previousItems: [_item('2024-01-29', 100), _item('2024-01-30', 500)],
        today: DateTime(2026, 12, 13),
      );

      expect(comparison!.cutoffDay, 29);
      expect(comparison.currentExpenseCents, 20000);
      expect(comparison.previousExpenseCents, 10000);
      expect(comparison.percent, 100);
    });
  });
}
