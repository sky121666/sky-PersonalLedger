import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/features/budgets/data/budget_repository.dart';
import 'package:personal_ledger/features/home/presentation/widgets/home_preset_charts.dart';
import 'package:personal_ledger/features/statistics/data/statistics_models.dart';

void main() {
  group('HomeSpendingBreakdown - 数据对账', () {
    test('前四项与其余按整数分对账到总额', () {
      final segments = buildSpendingSegments(
        CategoryStatResponse(
          total: 100,
          items: [
            _stat('餐饮', 40, id: 'c1', count: 4),
            _stat('交通', 30, id: 'c2', count: 3),
            _stat('购物', 20, id: 'c3', count: 2),
            _stat('娱乐', 6, id: 'c4', count: 1),
            _stat('其他', 4, id: 'c5', count: 1),
          ],
        ),
      );

      expect(segments.map((e) => e.label), ['餐饮', '交通', '购物', '娱乐', '其余']);
      expect(segments.last.isRest, isTrue);
      expect(
        segments.fold<int>(0, (sum, e) => sum + (e.amount * 100).round()),
        10000,
      );
      expect(segments.fold<int>(0, (sum, e) => sum + e.percent), 100);
    });

    test('分类金额之和与总额不一致时其余仍对账到总额', () {
      final segments = buildSpendingSegments(
        CategoryStatResponse(
          total: 100,
          items: [_stat('餐饮', 40), _stat('交通', 30)],
        ),
      );

      expect(segments.map((e) => e.label), ['餐饮', '交通', '其余']);
      expect(segments.last.amount, 30);
      expect(
        segments.fold<int>(0, (sum, e) => sum + (e.amount * 100).round()),
        10000,
      );
      expect(segments.fold<int>(0, (sum, e) => sum + e.percent), 100);
    });

    test('三个等额分类合计 100%，分类合计超过总额时收起图形', () {
      final thirds = [_stat('餐饮', 1), _stat('交通', 1), _stat('购物', 1)];
      final segments = buildSpendingSegments(
        CategoryStatResponse(total: 3, items: thirds),
      );
      expect(segments.fold<int>(0, (sum, item) => sum + item.percent), 100);
      expect(
        buildSpendingSegments(CategoryStatResponse(total: 2.99, items: thirds)),
        isEmpty,
      );
    });

    test('无有效数据返回空段', () {
      expect(
        buildSpendingSegments(const CategoryStatResponse(total: 0, items: [])),
        isEmpty,
      );
    });
  });

  group('HomeSpendingBreakdown - 展示', () {
    testWidgets('小额真实支出显示小于 1%，图例金额右边缘对齐', (tester) async {
      await _pumpCard(
        tester,
        HomeSpendingBreakdown(
          data: CategoryStatResponse(
            total: 2000,
            items: [_stat('居住', 1994), _stat('交通', 6)],
          ),
          onTap: () {},
        ),
      );
      expect(find.text('<1%'), findsOneWidget);
      expect(find.text('0%'), findsNothing);
      expect(
        tester.getRect(find.text('¥6.00')).right,
        closeTo(tester.getRect(find.text('¥1,994.00')).right, 0.5),
      );
    });

    testWidgets('渲染环形图与分类列表，整卡可点且语义简短', (tester) async {
      var taps = 0;
      await _pumpCard(
        tester,
        HomeSpendingBreakdown(data: _stats(), onTap: () => taps++),
      );

      expect(
        find.byKey(const ValueKey('home-spending-breakdown-card')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('home-spending-breakdown-donut')),
        findsOneWidget,
      );
      expect(find.text('支出去向'), findsOneWidget);
      expect(find.text('其余'), findsOneWidget);
      expect(find.text('¥40.00'), findsWidgets);
      expect(
        find.byKey(const ValueKey('home-spending-legend-0')),
        findsOneWidget,
      );

      final labels = _semanticLabels(
        tester,
        const ValueKey('home-spending-breakdown-card'),
      );
      expect(
        labels.any(
          (label) => label.contains('支出去向') && label.contains('查看分类明细'),
        ),
        isTrue,
      );

      await tester.tap(
        find.byKey(const ValueKey('home-spending-breakdown-card')),
      );
      await tester.pumpAndSettle();
      expect(taps, 1);
    });

    testWidgets('无有效数据时收起', (tester) async {
      await _pumpCard(
        tester,
        HomeSpendingBreakdown(
          data: const CategoryStatResponse(total: 0, items: []),
          onTap: () {},
        ),
      );

      expect(
        find.byKey(const ValueKey('home-spending-breakdown-card')),
        findsNothing,
      );
      expect(find.text('支出去向'), findsNothing);
    });

    testWidgets('窄屏、暗色、200% 字号下无溢出', (tester) async {
      await _pumpCard(
        tester,
        HomeSpendingBreakdown(
          data: CategoryStatResponse(
            total: 1234.56,
            items: [
              _stat('家庭日常生活用品采购', 400, id: 'c1'),
              _stat('交通运输与燃油', 300, id: 'c2'),
              _stat('购物消费', 200, id: 'c3'),
              _stat('休闲娱乐', 100, id: 'c4'),
              _stat('医疗健康', 80, id: 'c5'),
            ],
          ),
          onTap: () {},
        ),
        theme: AppTheme.darkTheme(AppThemePalette.teal),
        width: 320,
        textScale: 2,
      );

      expect(
        find.byKey(const ValueKey('home-spending-breakdown-card')),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    });
  });

  group('HomeCategoryBudgets - 预算口径', () {
    test('1 分超支与浮点误差按整数分精确区分', () {
      expect(describeCategoryBudget(_budget(spent: 100.004)).tier, 'exhausted');
      final oneCent = describeCategoryBudget(_budget(spent: 100.01));
      expect(oneCent.tier, 'over');
      expect(oneCent.overAmount, closeTo(0.01, 1e-9));
      expect(describeCategoryBudget(_budget(spent: 100)).tier, 'exhausted');
      expect(describeCategoryBudget(_budget(spent: 60)).tier, isNull);
    });

    test('使用接口真实 alertThreshold 判定预警', () {
      expect(
        describeCategoryBudget(_budget(spent: 79.99, threshold: 80)).near,
        isFalse,
      );
      expect(
        describeCategoryBudget(_budget(spent: 80, threshold: 80)).near,
        isTrue,
      );
      expect(
        describeCategoryBudget(_budget(spent: 85, threshold: 80)).near,
        isTrue,
      );
      expect(
        describeCategoryBudget(_budget(spent: 85, threshold: 90)).near,
        isFalse,
      );
      expect(
        describeCategoryBudget(_budget(spent: 85, threshold: 0)).near,
        isFalse,
      );
      expect(
        describeCategoryBudget(_budget(spent: 130, threshold: 80)).near,
        isFalse,
      );
    });

    test('未记录、停用、试算保留各自口径', () {
      final unknown = describeCategoryBudget(
        _budget(amount: null, spent: 50, scopeBasis: 'unknown'),
      );
      expect(unknown.known, isFalse);
      expect(unknown.basisLabel, '额度未知');

      final inactive = describeCategoryBudget(
        _budget(spent: 50, scopeBasis: 'inactive'),
      );
      expect(inactive.known, isFalse);
      expect(inactive.basisLabel, '已停用');

      final trial = describeCategoryBudget(
        _budget(spent: 85, threshold: 80, scopeBasis: 'current_settings_trial'),
      );
      expect(trial.known, isTrue);
      expect(trial.basisLabel, '按当前额度试算');
      expect(trial.near, isTrue);
    });
  });

  group('HomeCategoryBudgets - 展示', () {
    testWidgets('按真实阈值展示超支、快用完、试算、停用与未记录', (tester) async {
      await _pumpCard(
        tester,
        HomeCategoryBudgets(
          budgets: [
            _budget(category: '餐饮', spent: 130),
            _budget(category: '交通', spent: 85, threshold: 80),
            _budget(category: '购物', spent: 60, threshold: 90),
            _budget(
              category: '娱乐',
              spent: 50,
              scopeBasis: 'current_settings_trial',
            ),
            _budget(category: '医疗', spent: 20, scopeBasis: 'inactive'),
            _budget(
              category: '其他',
              amount: null,
              spent: 10,
              scopeBasis: 'unknown',
            ),
          ],
          onTap: () {},
        ),
      );

      expect(find.text('分类预算'), findsOneWidget);
      expect(find.text('超支'), findsOneWidget);
      expect(find.text('¥30.00'), findsOneWidget);
      expect(find.text('快用完 · 剩'), findsOneWidget);
      expect(find.text('按当前额度试算'), findsOneWidget);
      expect(find.text('已停用'), findsOneWidget);
      expect(find.text('额度未知'), findsOneWidget);
      // 仅有已知额度的四项绘制进度条。
      expect(
        find.byKey(const ValueKey('home-category-budget-track-0')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('home-category-budget-track-3')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('home-category-budget-track-4')),
        findsNothing,
      );
    });

    testWidgets('1 分超支精确显示为超支 ¥0.01', (tester) async {
      await _pumpCard(
        tester,
        HomeCategoryBudgets(
          budgets: [_budget(category: '餐饮', spent: 100.01)],
          onTap: () {},
        ),
      );

      expect(find.text('超支'), findsOneWidget);
      expect(find.text('¥0.01'), findsOneWidget);
    });

    testWidgets('空列表收起', (tester) async {
      await _pumpCard(
        tester,
        HomeCategoryBudgets(budgets: const [], onTap: () {}),
      );

      expect(
        find.byKey(const ValueKey('home-category-budgets-card')),
        findsNothing,
      );
      expect(find.text('分类预算'), findsNothing);
    });

    testWidgets('整卡可点且语义包含超支提醒', (tester) async {
      var taps = 0;
      await _pumpCard(
        tester,
        HomeCategoryBudgets(
          budgets: [_budget(category: '餐饮', spent: 130)],
          onTap: () => taps++,
        ),
      );

      final labels = _semanticLabels(
        tester,
        const ValueKey('home-category-budgets-card'),
      );
      expect(labels.any((label) => label.contains('餐饮超支 ¥30.00')), isTrue);

      await tester.tap(
        find.byKey(const ValueKey('home-category-budgets-card')),
      );
      await tester.pumpAndSettle();
      expect(taps, 1);
    });

    testWidgets('窄屏、暗色、200% 字号下无溢出', (tester) async {
      await _pumpCard(
        tester,
        HomeCategoryBudgets(
          budgets: [
            _budget(category: '家庭日常生活用品采购', spent: 130),
            _budget(category: '交通运输与燃油', spent: 85, threshold: 80),
            _budget(category: '购物消费与娱乐', spent: 60),
          ],
          onTap: () {},
        ),
        theme: AppTheme.darkTheme(AppThemePalette.teal),
        width: 320,
        textScale: 2,
      );

      expect(
        find.byKey(const ValueKey('home-category-budgets-card')),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    });
  });
}

Future<void> _pumpCard(
  WidgetTester tester,
  Widget card, {
  ThemeData? theme,
  double width = 390,
  double textScale = 1,
}) async {
  tester.view.physicalSize = Size(width, 1200);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    MaterialApp(
      theme: theme ?? AppTheme.lightTheme(AppThemePalette.teal),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context)
            .copyWith(textScaler: TextScaler.linear(textScale)),
        child: child!,
      ),
      home: Scaffold(body: SingleChildScrollView(child: card)),
    ),
  );
  await tester.pumpAndSettle();
}

List<String> _semanticLabels(WidgetTester tester, Key cardKey) {
  return tester
      .widgetList<Semantics>(
        find.descendant(
          of: find.byKey(cardKey),
          matching: find.byType(Semantics),
        ),
      )
      .map((semantics) => semantics.properties.label ?? '')
      .toList();
}

CategoryStatItem _stat(
  String name,
  double amount, {
  String id = '',
  String icon = '📝',
  String color = '#64748B',
  int count = 1,
}) {
  return CategoryStatItem(
    categoryId: id.isEmpty ? name : id,
    categoryName: name,
    icon: icon,
    color: color,
    amount: amount,
    percentage: 0,
    count: count,
  );
}

CategoryStatResponse _stats() {
  return CategoryStatResponse(
    total: 100,
    items: [
      _stat('餐饮', 40, id: 'c1', icon: '🍽️', color: '#DC2626', count: 4),
      _stat('交通', 30, id: 'c2', icon: '🚗', color: '#2563EB', count: 3),
      _stat('购物', 20, id: 'c3', icon: '🛒', color: '#F59E0B', count: 2),
      _stat('娱乐', 5, id: 'c4', icon: '🎮', color: '#7C3AED', count: 1),
      _stat('其他', 5, id: 'c5', count: 1),
    ],
  );
}

BudgetItem _budget({
  String category = '餐饮',
  double? amount = 100,
  double spent = 60,
  int threshold = 80,
  String scopeBasis = 'recorded',
}) {
  return BudgetItem(
    id: category,
    categoryId: category,
    categoryName: category,
    amount: amount,
    spent: spent,
    remaining: amount == null ? null : amount - spent,
    percentage: amount == null || amount <= 0 ? null : spent / amount * 100,
    alertThreshold: threshold,
    scopeBasis: scopeBasis,
  );
}
