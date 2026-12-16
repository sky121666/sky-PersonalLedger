import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/features/home/data/home_repository.dart';
import 'package:personal_ledger/features/home/presentation/widgets/home_flow_card.dart';
import 'package:personal_ledger/features/home/presentation/widgets/home_preset_charts.dart';
import 'package:personal_ledger/features/home/presentation/widgets/home_recent_activity.dart';
import 'package:personal_ledger/features/statistics/data/statistics_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';

class _Bills extends Fake implements TransactionRepository {
  final requests = <TransactionListQuery>[];

  @override
  Future<TransactionListResult> list(TransactionListQuery query) async {
    requests.add(query);
    return const TransactionListResult(
      list: [],
      total: 0,
      page: 1,
      pageSize: 20,
      summary: TransactionSummary(income: 0, expense: 0, net: 0),
    );
  }
}

void main() {
  final days = List.generate(
    7,
    (i) =>
        DayExpense(date: DateTime(2024, 2, 8 + i), expense: i == 3 ? 12.34 : 0),
  );
  const month = '2024-02';
  HomeFlowCard card({
    StatisticsPeriod period = StatisticsPeriod.month,
    List<DayExpense>? recent,
    bool expenseFirst = false,
  }) => HomeFlowCard(
    month: month,
    recent: recent ?? days,
    compact: true,
    leadExpense: expenseFirst,
    overview: const StatisticsOverview(
      income: 100,
      expense: 12.34,
      balance: 87.66,
      transactionCount: 2,
    ),
    selectedPeriod: period,
    onPeriodChanged: null,
  );
  Future<_Bills> pump(WidgetTester tester, Widget child) async {
    final repo = _Bills();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [transactionRepositoryProvider.overrideWithValue(repo)],
        child: MaterialApp(
          theme: AppTheme.lightTheme(),
          home: Scaffold(body: child),
        ),
      ),
    );
    await tester.pumpAndSettle();
    return repo;
  }

  Future<void> tap(WidgetTester tester, String key) async {
    await tester.tap(find.byKey(ValueKey(key)));
    await tester.pumpAndSettle();
  }

  Future<void> back(WidgetTester tester) async {
    tester.state<NavigatorState>(find.byType(Navigator).first).pop();
    await tester.pumpAndSettle();
  }

  testWidgets('月度收支与小曲线分别查整月和实际七天，返回保留首页', (tester) async {
    final repo = await pump(tester, card());
    for (final type in [TransactionType.income, TransactionType.expense]) {
      await tap(tester, 'home-flow-${type.name}');
      final query = repo.requests.last;
      expect(query.statistics, isTrue);
      expect(query.type, type);
      expect(query.startDate, DateTime(2024, 2));
      expect(query.endDate, DateTime(2024, 2, 29));
      await back(tester);
    }
    await tap(tester, 'home-open-recent-expenses');
    final query = repo.requests.last;
    expect(query.statistics, isTrue);
    expect(query.type, TransactionType.expense);
    expect(query.startDate, days.first.date);
    expect(query.endDate, days.last.date);
    expect(repo.requests, hasLength(3));
    await back(tester);
    expect(find.text('近7日支出'), findsOneWidget);
  });
  testWidgets('支出优先时主金额查支出，结余不误开明细', (tester) async {
    final repo = await pump(tester, card(expenseFirst: true));
    await tap(tester, 'home-flow-balance');
    expect(repo.requests, isEmpty);
    await tap(tester, 'home-flow-expense');
    expect(repo.requests.single.type, TransactionType.expense);
    await back(tester);
  });
  testWidgets('年度不跳当月明细，不足三天和零支出不绘制趋势', (tester) async {
    final repo = await pump(tester, card(period: StatisticsPeriod.year));
    const trace = ValueKey('home-open-recent-expenses');
    expect(find.byKey(trace), findsNothing);
    await tap(tester, 'home-flow-income');
    await tap(tester, 'home-flow-expense');
    expect(repo.requests, isEmpty);
    for (final recent in [days.sublist(3, 5), days.take(3).toList()]) {
      await pump(tester, card(recent: recent));
      expect(find.byKey(trace), findsNothing);
    }
  });
  HomeSpendingBreakdown breakdown(double total, VoidCallback onTap) =>
      HomeSpendingBreakdown(
        month: month,
        onTap: onTap,
        data: CategoryStatResponse(
          total: total,
          items: [
            for (var i = 1; i <= 6; i++)
              CategoryStatItem(
                categoryId: 'c$i',
                categoryName: '类别$i',
                icon: '',
                color: '',
                amount: i * 1.0,
                count: 1,
                percentage: i / total * 100,
              ),
          ],
        ),
      );
  testWidgets('环图按真实角度打开分类，点中心回到整体统计，点其余可选分类', (tester) async {
    var opened = 0;
    final repo = await pump(tester, breakdown(21, () => opened++));
    final chart = find.byKey(const ValueKey('home-spending-breakdown-donut'));
    final center = tester.getCenter(chart);
    final radius = tester.getSize(chart).width / 2;
    await tester.tapAt(center);
    await tester.pumpAndSettle();
    expect(opened, 1);
    expect(repo.requests, isEmpty);
    await tester.tapAt(center + Offset(radius * .9, 0));
    await tester.pumpAndSettle();
    expect(repo.requests.single.categoryId, 'c6');
    expect(repo.requests.single.statistics, isTrue);
    expect(repo.requests.single.startDate, DateTime(2024, 2));
    await back(tester);
    await tester.tapAt(center + Offset(-radius * .45, -radius * .8));
    await tester.pumpAndSettle();
    expect(find.text('其余分类 · ¥3.00'), findsOneWidget);
    expect(opened, 1);
    expect(repo.requests, hasLength(1));
  });
  testWidgets('其余分类可逐项查账，返回保持分类清单', (tester) async {
    final repo = await pump(tester, breakdown(21, () => fail('不应跳到整页统计')));
    await tap(tester, 'home-spending-open-4');
    expect(find.text('其余分类 · ¥3.00'), findsOneWidget);
    expect(find.text('类别1'), findsOneWidget);
    await tap(tester, 'home-rest-open-c2');
    expect(repo.requests.single.categoryId, 'c2');
    expect(repo.requests.single.statistics, isTrue);
    expect(repo.requests.single.startDate, DateTime(2024, 2));
    await back(tester);
    expect(find.text('类别2'), findsOneWidget);
    await back(tester);
    expect(find.text('其余'), findsOneWidget);
  });
  testWidgets('汇总存在未解释的差额时只进入完整统计，不伪造分类', (tester) async {
    var opened = 0;
    final repo = await pump(tester, breakdown(22, () => opened++));
    await tap(tester, 'home-spending-open-4');
    expect(opened, 1);
    expect(repo.requests, isEmpty);
    expect(find.byType(BottomSheet), findsNothing);
  });
}
