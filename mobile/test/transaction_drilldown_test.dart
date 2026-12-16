import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/app/widgets/finance_dashboard_widgets.dart';
import 'package:personal_ledger/features/statistics/data/statistics_models.dart';
import 'package:personal_ledger/features/transactions/application/ledger_refresh.dart';
import 'package:personal_ledger/features/transactions/application/transaction_list_controller.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';
import 'package:personal_ledger/features/transactions/presentation/transaction_drilldown.dart';
import 'package:personal_ledger/features/transactions/presentation/widgets/transaction_day_header.dart';

TransactionItem _item(
  String id,
  int day,
  double amount, {
  TransactionType type = TransactionType.expense,
  double? spending,
}) => TransactionItem(
  id: id,
  type: type,
  amount: amount,
  accountId: 'wallet',
  categoryId: 'food',
  category: const LedgerCategory(id: 'food', name: '餐饮', type: 'expense'),
  transactionDate: DateTime(2028, 2, day, 12),
  spendingAmount: spending,
  spendingPolicyVersion: spending == null ? 0 : 1,
);

class _Repository extends Fake implements TransactionRepository {
  final queries = <TransactionListQuery>[];
  @override
  Future<TransactionListResult> list(TransactionListQuery q) async {
    queries.add(q);
    return TransactionListResult(
      list: [
        _item('payment', 29, 1020, spending: 20),
        _item('normal', 29, 0.01),
      ],
      total: 2,
      page: 1,
      pageSize: 20,
      summary: const TransactionSummary(income: 0, expense: 20.01, net: -20.01),
    );
  }
}

void main() {
  testWidgets('非峰值可按日查账，收支并存时先选金额，返回原图', (tester) async {
    final repo = _Repository();
    const days = [
      TrendItem(date: '2028-02-27', income: 0, expense: 100, balance: -100),
      TrendItem(date: '2028-02-28', income: 4, expense: 2, balance: 2),
      TrendItem(date: '2028-02-29', income: 0, expense: 9, balance: -9),
    ];
    await tester.pumpWidget(
      ProviderScope(
        overrides: [transactionRepositoryProvider.overrideWithValue(repo)],
        child: MaterialApp(
          theme: AppTheme.lightTheme(),
          home: Scaffold(
            body: Builder(
              builder: (context) => CashFlowLineChart(
                items: [
                  for (final item in days)
                    CashFlowLineChartItem(
                      label: item.date,
                      income: item.income,
                      expense: item.expense,
                    ),
                ],
                onDayTap: (i) => openTrendDay(
                  context,
                  source: 'statistics',
                  month: '2028-02',
                  item: days[i],
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('cashflow-day-1')));
    await tester.pumpAndSettle();
    expect(repo.queries, isEmpty);
    await tester.tap(find.byKey(const ValueKey('cashflow-income')));
    await tester.pumpAndSettle();
    expect(repo.queries.single.type, TransactionType.income);
    expect(repo.queries.single.startDate, DateTime(2028, 2, 28));
    expect(repo.queries.single.endDate, DateTime(2028, 2, 28));
    await tester.tap(find.byTooltip('返回统计'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('cashflow-day-2')));
    await tester.pumpAndSettle();
    expect(repo.queries.last.type, TransactionType.expense);
    expect(repo.queries.last.startDate, DateTime(2028, 2, 29));
    expect(repo.queries.last.statistics, isTrue);
  });

  test('来源与筛选保持账本统计口径、闰月、空分类、成员与标签', () {
    final filters = drilldownFilters(
      source: 'family',
      month: '2028-02',
      memberId: 'child',
      categoryId: 'food',
    );
    expect(filters.toQueryParameters(), containsPair('scope', 'statistics'));
    expect(filters.withSummary, isTrue);
    expect(filters.type, TransactionType.expense);
    expect(filters.startDate, DateTime(2028, 2, 1));
    expect(filters.endDate, DateTime(2028, 2, 29));
    expect(filters.categoryId, 'food');
    expect(filters.memberId, 'child');
    expect(
      drilldownFilters(
        source: 'statistics',
        month: '2028-02',
        type: 'income',
        uncategorized: true,
      ).uncategorized,
      isTrue,
    );
    expect(
      drilldownFilters(
        source: 'family',
        month: '2028-02',
        unassignedMember: true,
      ).unassignedMember,
      isTrue,
    );
    expect(
      drilldownFilters(source: 'tags', tagName: '出差').toQueryParameters(),
      {'tag_name': '出差'},
    );
    final d = drilldownFilters(
      source: 'home',
      month: '2027-12',
      day: '2027-12-31',
    );
    expect(d.startDate, d.endDate);
    expect(d.startDate, DateTime(2027, 12, 31));
    expect(
      () =>
          drilldownFilters(source: 'home', month: '2027-02', day: '2027-02-29'),
      throwsFormatException,
    );
    expect(
      () =>
          drilldownFilters(source: 'home', month: '2027-02', day: '2027-03-01'),
      throwsFormatException,
    );
    expect(
      () => drilldownFilters(source: 'budgets', month: 'not-a-month'),
      throwsFormatException,
    );
    expect(
      () => drilldownFilters(source: 'tags', tagName: ''),
      throwsFormatException,
    );
  });

  test('每日小计按分累加，转账独立，消费贡献和付款金额分开', () {
    final items = [
      _item('a', 29, 0.1),
      _item('b', 29, 0.2),
      _item('c', 29, 1020, spending: 20),
      _item('d', 29, 500, type: TransactionType.transfer),
      _item('e', 28, 2.99, type: TransactionType.income),
    ];
    final ledger = groupTransactionDays(items, false),
        stats = groupTransactionDays(items, true);
    expect(stats.keys, [0, 4]);
    expect(ledger[0]!.expense, 102030);
    expect(stats[0]!.expense, 2030);
    expect(ledger[0]!.transfers, 1);
    expect(ledger[4]!.income, 299);
  });
  testWidgets('打开筛选明细、刷新与返回保留原位置及普通明细状态', (tester) async {
    final repo = _Repository();
    final scope = ProviderContainer(
      overrides: [transactionRepositoryProvider.overrideWithValue(repo)],
    );
    addTearDown(scope.dispose);
    final sub = scope.listen(transactionListControllerProvider, (_, _) {});
    addTearDown(sub.close);
    final sc = ScrollController();
    addTearDown(sc.dispose);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: scope,
        child: MaterialApp(
          theme: AppTheme.lightTheme(),
          home: Scaffold(
            body: ListView(
              controller: sc,
              children: [
                const SizedBox(height: 1100),
                Builder(
                  builder: (context) => TextButton(
                    onPressed: () => openTransactionDrilldown(
                      context,
                      source: 'statistics',
                      month: '2028-02',
                      categoryId: 'food',
                      label: '餐饮',
                    ),
                    child: const Text('餐饮明细'),
                  ),
                ),
                const SizedBox(height: 300),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    sc.jumpTo(870);
    await tester.pumpAndSettle();
    final original = sc.offset;
    await tester.tap(find.text('餐饮明细'));
    await tester.pumpAndSettle();
    expect(repo.queries.last.categoryId, 'food');
    expect(repo.queries.last.statistics, isTrue);
    expect(repo.queries.last.withSummary, isTrue);
    expect(repo.queries.last.endDate, DateTime(2028, 2, 29));
    expect(find.text('搜索明细'), findsOneWidget);
    expect(find.text('2 笔 · 计入消费'), findsOneWidget);
    expect(find.text('¥20.01'), findsOneWidget);
    expect(find.text('支 ¥20.01'), findsOneWidget);
    expect(find.text('-¥20.00'), findsOneWidget);
    expect(find.text('实际付款 ¥1,020.00'), findsOneWidget);
    expect(
      scope.read(transactionListControllerProvider).filters.isEmpty,
      isTrue,
    );
    final before = repo.queries.where((q) => q.statistics).length;
    scope.read(ledgerMutationRefreshProvider)();
    await tester.pumpAndSettle();
    expect(repo.queries.where((q) => q.statistics).length, before + 1);
    await tester.tap(find.byTooltip('返回统计'));
    await tester.pumpAndSettle();
    expect(find.text('餐饮明细'), findsOneWidget);
    expect(sc.offset, original);
    expect(
      scope.read(transactionListControllerProvider).filters.isEmpty,
      isTrue,
    );
  });
}
