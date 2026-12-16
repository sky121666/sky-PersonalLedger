import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/app/widgets/finance_dashboard_widgets.dart';
import 'package:personal_ledger/features/statistics/data/statistics_models.dart';
import 'package:personal_ledger/features/statistics/data/statistics_repository.dart';
import 'package:personal_ledger/features/statistics/presentation/mobile_statistics_page.dart';

void main() {
  testWidgets('不完整排行按接口总额显示占比，空白弧段不误选', (tester) async {
    final base = _dashboard(categoryCount: 2);
    await _pumpStatistics(
      tester,
      repository: _FakeStatisticsRepository(
        StatisticsDashboard(
          overview: base.overview,
          trend: base.trend,
          categories: CategoryStatResponse(
            total: 2500,
            items: base.categories.items,
          ),
        ),
      ),
    );
    final ring = find.byKey(const ValueKey('statistics-category-ring'));
    await tester.ensureVisible(ring);
    await tester.pumpAndSettle();
    expect(
      find.descendant(of: ring, matching: find.text('40%')),
      findsOneWidget,
    );
    final next = find.byTooltip('下一分类');
    final before = tester.getCenter(next);
    await tester.tap(next);
    await tester.pumpAndSettle();
    expect(tester.getCenter(next), before);
    await tester.tapAt(tester.getCenter(ring) + const Offset(-35, -40));
    await tester.pumpAndSettle();
    expect(find.byTooltip('清除分类选择'), findsOneWidget);
  });

  testWidgets('320 宽暗色 300% 字号下周期切换仍可达', (tester) async {
    await _pumpStatistics(
      tester,
      repository: _FakeStatisticsRepository(_dashboard(categoryCount: 2)),
      size: const Size(320, 640),
      textScale: 3,
      dark: true,
      reduceMotion: true,
    );
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('今年'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  for (final width in [320.0, 1024.0]) {
    testWidgets('$width 宽大字号可读分类金额和笔数', (tester) async {
      await _pumpStatistics(
        tester,
        repository: _FakeStatisticsRepository(_dashboard(categoryCount: 6)),
        size: Size(width, 844),
        textScale: 2,
        dark: true,
      );
      final next = find.byTooltip('下一分类');
      await tester.ensureVisible(next);
      await tester.pumpAndSettle();
      await tester.tap(next);
      await tester.pumpAndSettle();
      expect(find.textContaining('分类 2 · 5 笔'), findsOneWidget);
      await tester.tap(find.byTooltip('上一分类'));
      await tester.pumpAndSettle();
      expect(find.textContaining('分类 1 · 5 笔'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('分类环按金额命中，细小区段可逐项选择，切换收支重置', (tester) async {
    await _pumpStatistics(
      tester,
      repository: _FakeStatisticsRepository(_dashboard(categoryCount: 7)),
      reduceMotion: true,
    );
    final ring = find.byKey(const ValueKey('statistics-category-ring'));
    final readout = find.byKey(const ValueKey('statistics-category-readout'));
    await tester.ensureVisible(ring);
    await tester.pumpAndSettle();
    expect(find.text('占比最高'), findsOneWidget);
    expect(
      find.descendant(of: ring, matching: find.text('16.8%')),
      findsOneWidget,
    );
    expect(tester.widget<Text>(readout).data, contains('分类 1 · 5 笔'));
    expect(find.byTooltip('清除分类选择'), findsNothing);
    // 约 56°，在七等分时属于第二项，按实际金额则仍属于第一项。
    await tester.tapAt(tester.getCenter(ring) + const Offset(45, -30));
    await tester.pumpAndSettle();
    expect(find.text('占比最高'), findsNothing);
    expect(
      tester.widget<Text>(readout).data,
      contains('分类 1 · 5 笔\n¥1,000.00'),
    );
    await tester.ensureVisible(find.byTooltip('上一分类'));
    await tester.tap(find.byTooltip('上一分类'));
    await tester.pumpAndSettle();
    expect(tester.widget<Text>(readout).data, contains('分类 7 · 5 笔'));
    expect(
      find.byKey(const ValueKey('statistics-category-rank-cat-7')),
      findsOneWidget,
    );
    expect(find.text('查看明细'), findsOneWidget);
    final income = find.descendant(
      of: find.byKey(const ValueKey('statistics-category-type-selector')),
      matching: find.text('收入'),
    );
    await tester.ensureVisible(income);
    await tester.tap(income);
    await tester.pumpAndSettle();
    expect(find.text('查看明细'), findsNothing);
    expect(find.text('分类 7'), findsNothing);
  });

  testWidgets('只有一个有效分类时可直接查账，不显示无效切换', (tester) async {
    await _pumpStatistics(
      tester,
      repository: _FakeStatisticsRepository(_dashboard()),
    );
    await tester.ensureVisible(
      find.byKey(const ValueKey('statistics-category-ring')),
    );
    await tester.pumpAndSettle();
    expect(find.byTooltip('下一分类'), findsNothing);
    expect(find.byTooltip('上一分类'), findsNothing);
    expect(find.text('查看明细'), findsOneWidget);
    expect(find.text('100%'), findsOneWidget);
  });

  testWidgets('分类金额为零时保留排行且不绘制环图', (tester) async {
    await _pumpStatistics(
      tester,
      repository: _FakeStatisticsRepository(
        _dashboard(
          categories: [
            _category(
              id: 'zero',
              name: '零金额',
              icon: '',
              color: '',
              amount: 0,
              percentage: 100,
            ),
          ],
        ),
      ),
    );
    expect(
      find.byKey(const ValueKey('statistics-category-ring')),
      findsNothing,
    );
    expect(find.text('零金额'), findsOneWidget);
  });

  testWidgets('320 宽暗色 200% 字号下首屏、排行与周期控件无溢出', (tester) async {
    final repository = _FakeStatisticsRepository(_dashboard(categoryCount: 6));
    await _pumpStatistics(
      tester,
      repository: repository,
      size: const Size(320, 640),
      textScale: 2,
      dark: true,
    );

    expect(tester.takeException(), isNull);
    expect(find.text('统计'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('statistics-period-header')),
      findsOneWidget,
    );

    final optionSize = tester.getSize(
      find.byKey(const ValueKey('statistics-period-option-month')),
    );
    expect(optionSize.height, greaterThanOrEqualTo(44));

    final now = DateTime.now();
    final previousMonth = DateTime(now.year, now.month - 1);
    final previousKey = ValueKey(
      'statistics-previous-period-${previousMonth.year}-${previousMonth.month.toString().padLeft(2, '0')}',
    );
    final previousSize = tester.getSize(find.byKey(previousKey));
    expect(previousSize.width, greaterThanOrEqualTo(44));
    expect(previousSize.height, greaterThanOrEqualTo(44));

    await tester.tap(find.text('今年'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    await tester.tap(find.text('往年'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    await tester.tap(find.text('当月'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    await tester.tap(find.byKey(previousKey));
    await tester.pumpAndSettle();
    expect(
      find.text('${previousMonth.year}年${previousMonth.month}月'),
      findsOneWidget,
    );
    expect(
      repository.queries.last.month,
      '${previousMonth.year}-${previousMonth.month.toString().padLeft(2, '0')}',
    );

    await tester.tap(
      find.byKey(
        ValueKey(
          'statistics-next-period-${now.year}-${now.month.toString().padLeft(2, '0')}',
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('${now.year}年${now.month}月'), findsOneWidget);

    final expand = find.byKey(const ValueKey('statistics-category-expand'));
    await tester.scrollUntilVisible(
      expand,
      240,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(expand);
    await tester.pumpAndSettle();
    expect(expand.hitTestable(), findsOneWidget);
    await tester.tap(expand);
    await tester.pumpAndSettle();
    expect(find.text('分类 6'), findsOneWidget);

    await tester.scrollUntilVisible(
      expand,
      240,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(expand);
    await tester.pumpAndSettle();
    expect(expand.hitTestable(), findsOneWidget);
    await tester.tap(expand);
    await tester.pumpAndSettle();
    expect(find.text('分类 6'), findsNothing);
    expect(find.text('收支趋势'), findsOneWidget);
  });

  testWidgets('390 宽首屏压缩标题与周期控件并露出排行展开入口', (tester) async {
    await _pumpStatistics(
      tester,
      repository: _FakeStatisticsRepository(_dashboard(categoryCount: 6)),
      size: const Size(390, 844),
    );

    expect(tester.takeException(), isNull);
    final headerHeight = tester
        .getSize(find.byKey(const ValueKey('statistics-period-header')))
        .height;
    expect(headerHeight, lessThan(180));
    final chart = tester.getRect(find.byType(CashFlowLineChart));
    final readout = find.byKey(const ValueKey('statistics-selected-day'));
    expect(chart.height, greaterThanOrEqualTo(140));
    expect(chart.bottom, lessThanOrEqualTo(tester.getTopLeft(readout).dy));
    expect(tester.getBottomRight(readout).dy, lessThan(700));
    expect(readout.hitTestable(), findsOneWidget);
    expect(find.text('今年'), findsOneWidget);
    expect(find.text('往年'), findsOneWidget);

    final expand = find.byKey(const ValueKey('statistics-category-expand'));
    expect(expand, findsOneWidget);
    expect(tester.getBottomRight(expand).dy, lessThan(844));
    expect(find.text('分类 6'), findsNothing);
  });

  testWidgets('减少动态下周期指示立即定位，年度隐藏当日入口', (tester) async {
    await _pumpStatistics(
      tester,
      repository: _FakeStatisticsRepository(_dashboard()),
      reduceMotion: true,
    );
    final indicator = find.byKey(const ValueKey('statistics-period-indicator'));
    expect(tester.widget<AnimatedAlign>(indicator).duration, Duration.zero);
    await tester.tap(find.text('今年'));
    await tester.pumpAndSettle();
    expect(
      tester.widget<AnimatedAlign>(indicator).alignment,
      AlignmentDirectional.center,
    );
    expect(find.byKey(const ValueKey('statistics-selected-day')), findsNothing);
    expect(
      tester.widget<CashFlowLineChart>(find.byType(CashFlowLineChart)).onDayTap,
      isNull,
    );
  });

  testWidgets('点选趋势原值，双向收支可选择查账，返回保留所选日', (tester) async {
    final base = _dashboard();
    final first = base.trend.items.single;
    final data = StatisticsDashboard(
      overview: base.overview,
      categories: base.categories,
      trend: TrendResponse(
        totalIncome: 2000,
        totalExpense: 1000,
        items: [
          TrendItem(
            date: first.date,
            income: 2000,
            expense: 123.45,
            balance: 1876.55,
          ),
          TrendItem(
            date: first.date.replaceFirst(RegExp(r'01$'), '02'),
            income: 0,
            expense: 876.55,
            balance: -876.55,
          ),
        ],
      ),
    );
    await _pumpStatistics(tester, repository: _FakeStatisticsRepository(data));
    final readout = find.byKey(const ValueKey('statistics-selected-day'));
    Finder inRow(String value) =>
        find.descendant(of: readout, matching: find.text(value));
    expect(inRow('2日'), findsOneWidget);
    expect(inRow('¥876.55'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('cashflow-day-0')));
    await tester.pumpAndSettle();
    expect(inRow('1日'), findsOneWidget);
    expect(inRow('¥123.45'), findsOneWidget);
    expect(inRow('¥2,000.00'), findsOneWidget);
    await tester.tap(readout);
    await tester.pumpAndSettle();
    expect(find.text(first.date), findsOneWidget);
    expect(find.byKey(const ValueKey('cashflow-expense')), findsOneWidget);
    expect(find.byKey(const ValueKey('cashflow-income')), findsOneWidget);
    tester.state<NavigatorState>(find.byType(Navigator).first).pop();
    await tester.pumpAndSettle();
    expect(inRow('1日'), findsOneWidget);

    Future<void> switchTo(CashFlowSeries series) async {
      await tester.tap(find.byKey(const ValueKey('statistics-series')));
      await tester.pumpAndSettle();
      await tester.tap(find.text(series.label));
      await tester.pumpAndSettle();
      expect(
        tester.widget<CashFlowLineChart>(find.byType(CashFlowLineChart)).series,
        series,
      );
    }

    await switchTo(CashFlowSeries.expense);
    expect(inRow('¥2,000.00'), findsNothing);
    expect(inRow('¥123.45'), findsOneWidget);
    await tester.drag(
      find.byKey(const ValueKey('cashflow-day-0')),
      const Offset(240, 0),
    );
    await tester.pumpAndSettle();
    expect(inRow('2日'), findsOneWidget);
    expect(inRow('¥876.55'), findsOneWidget);
    await switchTo(CashFlowSeries.income);
    expect(inRow('1日'), findsOneWidget);
    expect(inRow('¥2,000.00'), findsOneWidget);
    expect(inRow('¥123.45'), findsNothing);
    expect(find.byKey(const ValueKey('cashflow-day-1')), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('分类排行使用分类原色区分图标与进度条', (tester) async {
    await _pumpStatistics(
      tester,
      repository: _FakeStatisticsRepository(
        _dashboard(
          categories: [
            _category(
              id: 'cat-a',
              name: '交通',
              icon: 'directions_car',
              color: '#0F766E',
              amount: 300,
              percentage: 60,
            ),
            _category(
              id: 'cat-b',
              name: '购物',
              icon: 'shopping_bag',
              color: '#EF4444',
              amount: 200,
              percentage: 40,
            ),
          ],
        ),
      ),
    );

    final carIcon = tester.widget<Icon>(
      find.byIcon(Icons.directions_car_outlined),
    );
    final shoppingIcon = tester.widget<Icon>(
      find.byIcon(Icons.shopping_bag_outlined),
    );
    expect(carIcon.color, isNotNull);
    expect(carIcon.color, isNot(equals(shoppingIcon.color)));

    final theme = Theme.of(tester.element(find.byType(MobileStatisticsPage)));
    expect(carIcon.color, isNot(equals(theme.colorScheme.primary)));
    expect(shoppingIcon.color, isNot(equals(theme.colorScheme.primary)));

    final bars = tester
        .widgetList<LinearProgressIndicator>(
          find.descendant(
            of: find.byKey(const ValueKey('statistics-category-rank-card')),
            matching: find.byType(LinearProgressIndicator),
          ),
        )
        .toList();
    expect(bars, hasLength(2));
    expect(bars.first.color, isNot(equals(bars.last.color)));
    expect(bars.first.value, 0.6);
    expect(bars.last.value, 0.4);
  });

  testWidgets('超过五项默认折叠并可展开查看全部查账入口', (tester) async {
    await _pumpStatistics(
      tester,
      repository: _FakeStatisticsRepository(_dashboard(categoryCount: 7)),
    );

    final expand = find.byKey(const ValueKey('statistics-category-expand'));
    await tester.scrollUntilVisible(
      expand,
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('查看全部 7 项'), findsOneWidget);
    expect(find.text('分类 6'), findsNothing);
    expect(
      find.byKey(const ValueKey('statistics-category-drilldown-cat-7')),
      findsNothing,
    );

    await tester.pumpAndSettle();
    await tester.ensureVisible(expand);
    await tester.pumpAndSettle();
    expect(expand.hitTestable(), findsOneWidget);
    await tester.tap(expand);
    await tester.pumpAndSettle();

    expect(find.text('分类 6'), findsOneWidget);
    expect(find.text('分类 7'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('statistics-category-drilldown-cat-7')),
      findsOneWidget,
    );
    expect(find.text('收起'), findsOneWidget);

    await tester.scrollUntilVisible(
      expand,
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(expand);
    await tester.pumpAndSettle();
    expect(expand.hitTestable(), findsOneWidget);
    await tester.tap(expand);
    await tester.pumpAndSettle();

    expect(find.text('分类 6'), findsNothing);
    expect(find.text('查看全部 7 项'), findsOneWidget);
  });

  testWidgets('异常百分比按范围裁剪并以占位符展示', (tester) async {
    await _pumpStatistics(
      tester,
      repository: _FakeStatisticsRepository(
        _dashboard(
          categories: [
            _category(
              id: 'cat-nan',
              name: '未知比例',
              icon: 'receipt_long',
              color: '#64748B',
              amount: 300,
              percentage: double.nan,
            ),
            _category(
              id: 'cat-over',
              name: '超额比例',
              icon: 'shopping_bag',
              color: '#EF4444',
              amount: 200,
              percentage: 180,
            ),
            _category(
              id: 'cat-negative',
              name: '负值比例',
              icon: 'directions_car',
              color: '#0F766E',
              amount: 100,
              percentage: -25,
            ),
          ],
        ),
      ),
      size: const Size(320, 720),
      textScale: 1.6,
      dark: true,
    );

    await tester.scrollUntilVisible(
      find.text('负值比例'),
      200,
      scrollable: find.byType(Scrollable).first,
    );

    expect(tester.takeException(), isNull);
    expect(find.text('5 笔 · —'), findsOneWidget);
    expect(find.text('5 笔 · 100.0%'), findsOneWidget);
    expect(find.text('5 笔 · 0.0%'), findsOneWidget);

    final bars = tester
        .widgetList<LinearProgressIndicator>(
          find.descendant(
            of: find.byKey(const ValueKey('statistics-category-rank-card')),
            matching: find.byType(LinearProgressIndicator),
          ),
        )
        .toList();
    expect(bars, hasLength(3));
    expect(bars[0].value, 0);
    expect(bars[1].value, 1);
    expect(bars[2].value, 0);
  });
}

Future<void> _pumpStatistics(
  WidgetTester tester, {
  required _FakeStatisticsRepository repository,
  Size size = const Size(390, 844),
  double textScale = 1,
  bool dark = false,
  bool reduceMotion = false,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    ProviderScope(
      overrides: [statisticsRepositoryProvider.overrideWithValue(repository)],
      child: MaterialApp(
        theme: dark ? AppTheme.darkTheme() : AppTheme.lightTheme(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: TextScaler.linear(textScale),
            disableAnimations: reduceMotion,
          ),
          child: child!,
        ),
        home: const MobileStatisticsPage(),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

class _FakeStatisticsRepository implements StatisticsRepository {
  _FakeStatisticsRepository(this.dashboard);

  final StatisticsDashboard dashboard;
  final List<StatisticsDashboardQuery> queries = [];

  @override
  Future<StatisticsDashboard> getDashboard(
    StatisticsDashboardQuery query,
  ) async {
    queries.add(query);
    return dashboard;
  }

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

CategoryStatItem _category({
  required String id,
  required String name,
  required String icon,
  required String color,
  required double amount,
  required double percentage,
  int count = 5,
}) {
  return CategoryStatItem(
    categoryId: id,
    categoryName: name,
    icon: icon,
    color: color,
    amount: amount,
    percentage: percentage,
    count: count,
  );
}

StatisticsDashboard _dashboard({
  int categoryCount = 1,
  List<CategoryStatItem>? categories,
}) {
  final now = DateTime.now();
  final monthKey = '${now.year}-${now.month.toString().padLeft(2, '0')}';
  final items =
      categories ??
      [
        for (var index = 0; index < categoryCount; index++)
          _category(
            id: 'cat-${index + 1}',
            name: '分类 ${index + 1}',
            icon: index.isEven ? '🍽️' : 'directions_car',
            color: index.isEven ? '#EF4444' : '#0F766E',
            amount: 1000 - index * 50,
            percentage: categoryCount == 1 ? 100 : 100 / categoryCount,
          ),
      ];
  final total = items.fold<double>(0, (sum, item) => sum + item.amount);
  return StatisticsDashboard(
    overview: StatisticsOverviewData(
      income: 2000,
      expense: total,
      balance: 2000 - total,
      incomeChange: 0,
      expenseChange: 0,
      dailyAverage: 0,
      transactionCount: items.fold(0, (sum, item) => sum + item.count),
    ),
    trend: TrendResponse(
      totalIncome: 2000,
      totalExpense: total,
      items: [
        TrendItem(
          date: '$monthKey-01',
          income: 2000,
          expense: total,
          balance: 2000 - total,
        ),
      ],
    ),
    categories: CategoryStatResponse(total: total, items: items),
  );
}
