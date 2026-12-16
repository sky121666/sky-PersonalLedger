import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/statistics/data/statistics_models.dart';
import 'package:personal_ledger/features/statistics/data/statistics_repository.dart';
import 'package:personal_ledger/features/statistics/presentation/mobile_statistics_page.dart';

void main() {
  testWidgets('统计页突出支出峰值日期与金额', (tester) async {
    await _pumpStatistics(tester, _dashboard());

    expect(
      find.byKey(const ValueKey('statistics-expense-peak')),
      findsOneWidget,
    );
    expect(find.textContaining('支出峰值'), findsOneWidget);
    expect(find.textContaining('5月1日'), findsOneWidget);
    expect(find.text('¥400.00'), findsWidgets);
  });

  testWidgets('统计页趋势和选中日入口均在分类排行之前', (tester) async {
    await _pumpStatistics(tester, _dashboard());

    final category = tester.getTopLeft(
      find.byKey(const ValueKey('statistics-category-rank-card')),
    );
    final trend = tester.getTopLeft(find.text('收支趋势'));
    final day = tester.getRect(
      find.byKey(const ValueKey('statistics-selected-day')),
    );
    expect(trend.dy, lessThan(day.top));
    expect(day.bottom, lessThan(category.dy));
  });

  testWidgets('无趋势时不显示支出峰值', (tester) async {
    await _pumpStatistics(tester, _dashboard(empty: true));

    expect(find.byKey(const ValueKey('statistics-expense-peak')), findsNothing);
    expect(find.text('无趋势'), findsOneWidget);
    expect(find.text('无分类'), findsOneWidget);
  });

  testWidgets('有趋势但无正支出时不显示支出峰值', (tester) async {
    await _pumpStatistics(tester, _dashboard(zeroExpense: true));

    expect(find.byKey(const ValueKey('statistics-expense-peak')), findsNothing);
    expect(find.textContaining('收支趋势'), findsOneWidget);
  });

  testWidgets('统计排行交通与购物使用不同图标', (tester) async {
    await _pumpStatistics(tester, _dashboard(distinctRankIcons: true));

    expect(find.byIcon(Icons.directions_car_outlined), findsOneWidget);
    expect(find.byIcon(Icons.shopping_bag_outlined), findsOneWidget);
  });

  testWidgets('排行中已有分类但图标为空时按分类名回退', (tester) async {
    await _pumpStatistics(tester, _dashboard(emptyIconRank: true));

    expect(find.byIcon(Icons.directions_car_outlined), findsOneWidget);
    expect(find.text('交通'), findsWidgets);
    expect(find.byIcon(Icons.help_outline_rounded), findsNothing);
  });
}

Future<void> _pumpStatistics(
  WidgetTester tester,
  StatisticsDashboard dashboard,
) async {
  tester.view.physicalSize = const Size(1200, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        statisticsRepositoryProvider.overrideWithValue(
          _FakeStatisticsRepository(dashboard),
        ),
      ],
      child: const MaterialApp(home: MobileStatisticsPage()),
    ),
  );
  await tester.pumpAndSettle();
}

class _FakeStatisticsRepository implements StatisticsRepository {
  const _FakeStatisticsRepository(this.dashboard);

  final StatisticsDashboard dashboard;

  @override
  Future<StatisticsDashboard> getDashboard(
    StatisticsDashboardQuery query,
  ) async => dashboard;

  @override
  Future<CategoryStatResponse?> getCategoryStats({
    required String month,
    StatisticsPeriod period = StatisticsPeriod.month,
    required String type,
  }) async => dashboard.categories;

  @override
  Future<StatisticsOverviewData?> getOverview(
    String month, {
    StatisticsPeriod period = StatisticsPeriod.month,
  }) async => dashboard.overview;

  @override
  Future<TrendResponse?> getTrend(
    String month, {
    StatisticsPeriod period = StatisticsPeriod.month,
  }) async => null;
}

StatisticsDashboard _dashboard({
  bool empty = false,
  bool zeroExpense = false,
  bool distinctRankIcons = false,
  bool emptyIconRank = false,
}) {
  final hasData = !empty;
  final List<CategoryStatItem> categoryItems;
  if (empty) {
    categoryItems = const [];
  } else if (distinctRankIcons) {
    categoryItems = const [
      CategoryStatItem(
        categoryId: 'cat-transport',
        categoryName: '交通',
        icon: 'directions_car',
        color: '#0F766E',
        amount: 300,
        percentage: 50,
        count: 3,
      ),
      CategoryStatItem(
        categoryId: 'cat-shopping',
        categoryName: '购物',
        icon: 'shopping_bag',
        color: '#8E8E93',
        amount: 300,
        percentage: 50,
        count: 3,
      ),
    ];
  } else if (emptyIconRank) {
    categoryItems = const [
      CategoryStatItem(
        categoryId: 'cat-transport',
        categoryName: '交通',
        icon: '',
        color: '#0F766E',
        amount: 400,
        percentage: 100,
        count: 5,
      ),
    ];
  } else {
    categoryItems = const [
      CategoryStatItem(
        categoryId: 'cat-1',
        categoryName: '餐饮',
        icon: '🍽️',
        color: '#EF4444',
        amount: 400,
        percentage: 100,
        count: 5,
      ),
    ];
  }

  return StatisticsDashboard(
    overview: StatisticsOverviewData(
      income: hasData ? 1000 : 0,
      expense: hasData && !zeroExpense ? 400 : 0,
      balance: hasData ? 600 : 0,
      incomeChange: 0,
      expenseChange: 0,
      dailyAverage: 0,
      transactionCount: hasData ? 5 : 0,
    ),
    trend: TrendResponse(
      totalIncome: hasData ? 1000 : 0,
      totalExpense: hasData && !zeroExpense ? 400 : 0,
      items: empty
          ? const []
          : [
              TrendItem(
                date: '2026-05-01',
                income: 1000,
                expense: zeroExpense ? 0 : 400,
                balance: 600,
              ),
            ],
    ),
    categories: CategoryStatResponse(
      total: hasData ? 400 : 0,
      items: categoryItems,
    ),
  );
}
