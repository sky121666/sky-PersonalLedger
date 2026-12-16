import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/transactions/data/transaction_filters.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';

void main() {
  group('TransactionFilters', () {
    test('defaults are empty and count stays zero', () {
      const filters = TransactionFilters();
      expect(filters.keyword, '');
      expect(filters.type, isNull);
      expect(filters.statistics, isFalse);
      expect(filters.includeSystem, isFalse);
      expect(filters.count, 0);
      expect(filters.isEmpty, isTrue);
      expect(filters.toQueryParameters(), isEmpty);
    });

    test('count tracks each condition but not the statistics scope', () {
      const filters = TransactionFilters(
        keyword: '午餐',
        type: TransactionType.expense,
        accountId: 'wallet',
        categoryId: 'food',
        memberId: 'm1',
        tagName: '周末',
        minAmount: 1,
        maxAmount: 20,
        unassignedMember: true,
        uncategorized: true,
        includeSystem: true,
        statistics: true,
      );
      // 金额范围计一项，统计口径不计入。
      expect(filters.count, 10);
      expect(filters.isEmpty, isFalse);
      expect(filters.copyWith(statistics: false).count, 10);
    });

    test('blank keyword and empty ids do not count as conditions', () {
      const filters = TransactionFilters(
        keyword: '   ',
        accountId: '',
        categoryId: '',
        memberId: '',
        tagName: '',
      );
      expect(filters.count, 0);
      expect(filters.isEmpty, isTrue);
    });

    test('each range counts once with either or both bounds', () {
      final filters = TransactionFilters(
        startDate: DateTime(2026, 10, 1),
        endDate: DateTime(2026, 10, 31),
      );
      expect(filters.count, 1);
      expect(filters.copyWith(clearEndDate: true).count, 1);
      expect(filters.copyWith(minAmount: 30, maxAmount: 100).count, 2);
      expect(filters.copyWith(maxAmount: 100).count, 2);
    });

    test('copyWith clears nullable conditions through explicit flags', () {
      final filters = TransactionFilters(
        type: TransactionType.income,
        accountId: 'wallet',
        categoryId: 'salary',
        memberId: 'm1',
        tagName: 'work',
        startDate: DateTime(2026, 10, 1),
        endDate: DateTime(2026, 10, 31),
        minAmount: 1,
        maxAmount: 99,
      );
      final cleared = filters.copyWith(
        clearType: true,
        clearAccount: true,
        clearCategory: true,
        clearMember: true,
        clearTag: true,
        clearStartDate: true,
        clearEndDate: true,
        clearMinAmount: true,
        clearMaxAmount: true,
      );
      expect(cleared.isEmpty, isTrue);
      expect(cleared.type, isNull);
      expect(cleared.startDate, isNull);
      expect(cleared.maxAmount, isNull);
    });

    test('copyWith keeps conditions it is not asked to change', () {
      const filters = TransactionFilters(
        keyword: '午餐',
        type: TransactionType.expense,
        accountId: 'wallet',
      );
      final next = filters.copyWith(keyword: '咖啡');
      expect(next.keyword, '咖啡');
      expect(next.type, TransactionType.expense);
      expect(next.accountId, 'wallet');
    });

    test('serializes the full statistics contract', () {
      final filters = TransactionFilters(
        keyword: '  周末  ',
        type: TransactionType.expense,
        accountId: 'wallet',
        categoryId: 'food',
        memberId: 'm1',
        tagName: '周末',
        startDate: DateTime(2026, 10, 1),
        endDate: DateTime(2026, 10, 31),
        minAmount: 0.01,
        maxAmount: 999.99,
        statistics: true,
      );
      final params = filters.toQueryParameters();
      expect(params, {
        'scope': 'statistics',
        'type': 'expense',
        'keyword': '周末',
        'account_id': 'wallet',
        'category_id': 'food',
        'member_id': 'm1',
        'tag_name': '周末',
        'start_date': '2026-10-01',
        'end_date': '2026-10-31',
        'min_amount': 0.01,
        'max_amount': 999.99,
        'with_summary': 'true',
      });
    });

    test('serializes boolean filters as string flags', () {
      const filters = TransactionFilters(
        unassignedMember: true,
        uncategorized: true,
        includeSystem: true,
      );
      expect(filters.toQueryParameters(), {
        'unassigned_member': 'true',
        'uncategorized': 'true',
        'include_system': 'true',
      });
    });

    test('ledger mode never requests with_summary', () {
      const filters = TransactionFilters(type: TransactionType.transfer);
      final params = filters.toQueryParameters();
      expect(params.containsKey('scope'), isFalse);
      expect(params.containsKey('with_summary'), isFalse);
      expect(params['type'], 'transfer');
    });

    test('value equality makes equal filters interchangeable', () {
      final a = TransactionFilters(
        keyword: '午餐',
        type: TransactionType.expense,
        startDate: DateTime(2026, 10, 1),
      );
      final b = TransactionFilters(
        keyword: '午餐',
        type: TransactionType.expense,
        startDate: DateTime(2026, 10, 1),
      );
      expect(a, b);
      expect(a.hashCode, b.hashCode);
      expect(a == a.copyWith(keyword: '晚餐'), isFalse);
    });
  });

  group('TransactionListResult summary', () {
    test('parses server summary for the full result set', () {
      final result = TransactionListResult.fromJson({
        'list': <Object?>[],
        'total': 42,
        'page': 1,
        'page_size': 20,
        'summary': {'income': 120.5, 'expense': 90, 'net': 30.5},
      });
      expect(result.total, 42);
      expect(result.summary, isNotNull);
      expect(result.summary!.income, 120.5);
      expect(result.summary!.expense, 90);
      expect(result.summary!.net, 30.5);
    });

    test('derives net when the backend omits it', () {
      final summary = TransactionSummary.fromJson({
        'income': '10.5',
        'expense': 4,
      });
      expect(summary.net, closeTo(6.5, 0.0001));
    });

    test('keeps summary absent for non-statistics responses', () {
      final result = TransactionListResult.fromJson({
        'list': <Object?>[],
        'total': 0,
        'page': 1,
        'page_size': 20,
      });
      expect(result.summary, isNull);
      expect(result.copyWith(total: 3).summary, isNull);
    });
  });

  group('TransactionListQuery', () {
    test('serializes every extended filter with pagination', () {
      final query = TransactionListQuery(
        page: 2,
        pageSize: 50,
        keyword: '咖啡',
        type: TransactionType.income,
        memberId: 'm1',
        tagName: 'trip',
        minAmount: 1.5,
        maxAmount: 20,
        statistics: true,
        unassignedMember: true,
        uncategorized: true,
        includeSystem: true,
        withSummary: true,
      );
      final params = query.toQueryParameters();
      expect(params['page'], 2);
      expect(params['page_size'], 50);
      expect(params['scope'], 'statistics');
      expect(params['type'], 'income');
      expect(params['keyword'], '咖啡');
      expect(params['member_id'], 'm1');
      expect(params['tag_name'], 'trip');
      expect(params['min_amount'], 1.5);
      expect(params['max_amount'], 20);
      expect(params['unassigned_member'], 'true');
      expect(params['uncategorized'], 'true');
      expect(params['include_system'], 'true');
      expect(params['with_summary'], 'true');
    });

    test('omits unset filters', () {
      const query = TransactionListQuery();
      expect(query.toQueryParameters(), {'page': 1, 'page_size': 20});
    });
  });
}
