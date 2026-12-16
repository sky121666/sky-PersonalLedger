import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/statistics/data/statistics_models.dart';
import 'package:personal_ledger/features/statistics/data/statistics_repository.dart';
import 'package:personal_ledger/features/statistics/presentation/mobile_statistics_page.dart';

void main() {
  testWidgets('月度展示同天数截止的上月同期支出比较', (tester) async {
    final now = DateTime.now();
    final previousMonth = _monthKey(DateTime(now.year, now.month - 1));
    final repository = _FakeStatisticsRepository(
      trendLoader: (value) async =>
          value == previousMonth ? _trend(previousMonth, 200) : null,
    );

    await _pumpPage(tester, repository);

    expect(
      find.byKey(const ValueKey('statistics-same-period-comparison')),
      findsOneWidget,
    );
    expect(
      find.textContaining('截至 ${now.day} 日支出 ¥300.00 · 上月同期 ¥200.00'),
      findsOneWidget,
    );
    expect(find.text('50%'), findsOneWidget);
    expect(repository.trendMonths, [previousMonth]);
  });

  testWidgets('上月查询未完成时不阻塞主统计面板', (tester) async {
    final now = DateTime.now();
    final previousMonth = _monthKey(DateTime(now.year, now.month - 1));
    final pending = Completer<TrendResponse?>();
    final repository = _FakeStatisticsRepository(
      trendLoader: (value) {
        if (value == previousMonth) {
          return pending.future;
        }
        return Future.value(null);
      },
    );

    await _pumpPage(tester, repository);

    expect(
      find.byKey(const ValueKey('statistics-category-rank-card')),
      findsOneWidget,
    );
    expect(find.text('餐饮'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('statistics-same-period-comparison')),
      findsNothing,
    );

    pending.complete(_trend(previousMonth, 100));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('statistics-same-period-comparison')),
      findsOneWidget,
    );
  });

  testWidgets('上月查询失败时只隐藏比较，主统计仍可用', (tester) async {
    final now = DateTime.now();
    final previousMonth = _monthKey(DateTime(now.year, now.month - 1));
    final repository = _FakeStatisticsRepository(
      trendLoader: (value) {
        if (value == previousMonth) {
          return Future<TrendResponse?>.error(StateError('上月趋势加载失败'));
        }
        return Future.value(null);
      },
    );

    await _pumpPage(tester, repository);

    expect(find.text('统计数据加载失败'), findsNothing);
    expect(find.text('餐饮'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('statistics-same-period-comparison')),
      findsNothing,
    );
  });

  testWidgets('无历史记录时不展示比较', (tester) async {
    final repository = _FakeStatisticsRepository(
      trendLoader: (_) async => null,
    );

    await _pumpPage(tester, repository);

    expect(find.text('餐饮'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('statistics-same-period-comparison')),
      findsNothing,
    );
  });

  testWidgets('查账入口只在月度启用', (tester) async {
    final repository = _FakeStatisticsRepository();

    await _pumpPage(tester, repository);
    final callsAfterMonth = repository.trendMonths.length;
    final categoryDrilldownInk = find.descendant(
      of: find.byKey(const ValueKey('statistics-category-drilldown-cat-1')),
      matching: find.byType(InkWell),
    );

    expect(categoryDrilldownInk, findsOneWidget);
    expect(
      tester
          .widget<InkWell>(
            find.byKey(const ValueKey('statistics-expense-peak-drilldown')),
          )
          .onTap,
      isNotNull,
    );

    await tester.tap(find.text('今年'));
    await tester.pumpAndSettle();

    expect(categoryDrilldownInk, findsNothing);
    expect(
      tester
          .widget<InkWell>(
            find.byKey(const ValueKey('statistics-expense-peak-drilldown')),
          )
          .onTap,
      isNull,
    );
    expect(
      find.byKey(const ValueKey('statistics-same-period-comparison')),
      findsNothing,
    );

    await tester.tap(find.text('往年'));
    await tester.pumpAndSettle();

    expect(categoryDrilldownInk, findsNothing);
    expect(repository.trendMonths.length, callsAfterMonth);
  });

  testWidgets('历史年份切回月度后比较跟随所选年月', (tester) async {
    final now = DateTime.now();
    final selected = DateTime(now.year - 1, now.month);
    final previousMonth = _monthKey(
      DateTime(selected.year, selected.month - 1),
    );
    final repository = _FakeStatisticsRepository(
      trendLoader: (value) async =>
          value == previousMonth ? _trend(previousMonth, 150) : null,
    );

    await _pumpPage(tester, repository);
    await tester.tap(find.text('今年'));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(
        ValueKey(
          'statistics-previous-period-${now.year - 1}-${now.month.toString().padLeft(2, '0')}',
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('当月'));
    await tester.pumpAndSettle();

    expect(find.text('${selected.year}年${selected.month}月'), findsOneWidget);
    expect(repository.trendMonths.last, previousMonth);
    expect(find.textContaining('支出 ¥300.00 · 上月同期 ¥150.00'), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('statistics-same-period-comparison')),
        matching: find.text('100%'),
      ),
      findsOneWidget,
    );
  });

  testWidgets('支出峰值打开当日明细', (tester) async {
    final observer = _RouteObserver();
    final repository = _FakeStatisticsRepository();

    await _pumpPage(tester, repository, observer: observer);
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('statistics-expense-peak-drilldown')),
      240,
      scrollable: find.byType(Scrollable).first,
    );
    final offsetBefore = _scrollOffset(tester);

    await tester.tap(
      find.byKey(const ValueKey('statistics-expense-peak-drilldown')),
    );
    await tester.pump(const Duration(milliseconds: 350));

    expect(observer.pushedNames, contains('/transactions/filtered'));

    final navigator = tester.state<NavigatorState>(
      find.byType(Navigator).first,
    );
    navigator.pop();
    await tester.pump(const Duration(milliseconds: 350));

    expect(_scrollOffset(tester), offsetBefore);
    final now = DateTime.now();
    expect(find.text('${now.year}年${now.month}月'), findsOneWidget);
  });

  testWidgets('分类行打开统计口径明细，返回后保留当前周期', (tester) async {
    final observer = _RouteObserver();
    final repository = _FakeStatisticsRepository();

    await _pumpPage(tester, repository, observer: observer);

    await tester.tap(
      find.descendant(
        of: find.byKey(const ValueKey('statistics-category-drilldown-cat-1')),
        matching: find.byType(InkWell),
      ),
    );
    await tester.pump(const Duration(milliseconds: 350));

    expect(observer.pushedNames, contains('/transactions/filtered'));

    final navigator = tester.state<NavigatorState>(
      find.byType(Navigator).first,
    );
    navigator.pop();
    await tester.pump(const Duration(milliseconds: 350));

    final now = DateTime.now();
    expect(find.text('${now.year}年${now.month}月'), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('statistics-category-drilldown-cat-1')),
        matching: find.byType(InkWell),
      ),
      findsOneWidget,
    );
  });
}

double _scrollOffset(WidgetTester tester) {
  final scrollable = tester.state<ScrollableState>(
    find.byType(Scrollable).first,
  );
  return scrollable.position.pixels;
}

String _monthKey(DateTime date) {
  return '${date.year}-${date.month.toString().padLeft(2, '0')}';
}

TrendResponse _trend(String month, double expense) {
  return TrendResponse(
    totalIncome: 0,
    totalExpense: expense,
    items: [
      TrendItem(
        date: '$month-01',
        income: 0,
        expense: expense,
        balance: -expense,
      ),
    ],
  );
}

StatisticsDashboard _dashboard(String month) {
  return StatisticsDashboard(
    overview: const StatisticsOverviewData(
      income: 1000,
      expense: 300,
      balance: 700,
      incomeChange: 0,
      expenseChange: 0,
      dailyAverage: 10,
      transactionCount: 3,
    ),
    trend: _trend(month, 300),
    categories: const CategoryStatResponse(
      total: 300,
      items: [
        CategoryStatItem(
          categoryId: 'cat-1',
          categoryName: '餐饮',
          icon: '🍽️',
          color: '#EF4444',
          amount: 300,
          percentage: 100,
          count: 3,
        ),
      ],
    ),
  );
}

Future<void> _pumpPage(
  WidgetTester tester,
  _FakeStatisticsRepository repository, {
  NavigatorObserver? observer,
}) async {
  tester.view.physicalSize = const Size(1200, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    ProviderScope(
      overrides: [statisticsRepositoryProvider.overrideWithValue(repository)],
      child: MaterialApp(
        navigatorObservers: [?observer],
        home: const MobileStatisticsPage(),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

class _FakeStatisticsRepository implements StatisticsRepository {
  _FakeStatisticsRepository({this.trendLoader});

  final Future<TrendResponse?> Function(String month)? trendLoader;
  final List<String> trendMonths = [];

  @override
  Future<StatisticsDashboard> getDashboard(
    StatisticsDashboardQuery query,
  ) async {
    return _dashboard(query.month);
  }

  @override
  Future<CategoryStatResponse?> getCategoryStats({
    required String month,
    StatisticsPeriod period = StatisticsPeriod.month,
    required String type,
  }) async {
    return _dashboard(month).categories;
  }

  @override
  Future<StatisticsOverviewData?> getOverview(
    String month, {
    StatisticsPeriod period = StatisticsPeriod.month,
  }) async {
    return _dashboard(month).overview;
  }

  @override
  Future<TrendResponse?> getTrend(
    String month, {
    StatisticsPeriod period = StatisticsPeriod.month,
  }) {
    trendMonths.add(month);
    return trendLoader?.call(month) ?? Future.value(null);
  }
}

class _RouteObserver extends NavigatorObserver {
  final List<String?> pushedNames = [];

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    pushedNames.add(route.settings.name);
    super.didPush(route, previousRoute);
  }
}
