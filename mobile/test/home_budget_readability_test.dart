import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/features/budgets/data/budget_repository.dart';
import 'package:personal_ledger/features/home/data/home_repository.dart';
import 'package:personal_ledger/features/home/presentation/home_page.dart';
import 'package:personal_ledger/features/home/presentation/widgets/home_dashboard_widgets.dart';
import 'package:personal_ledger/features/statistics/data/statistics_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  group('预算数据模型', () {
    test('over_budget_categories 兼容新旧字段', () {
      final legacy = OverBudgetCategory.fromJson({
        'name': '餐饮',
        'percentage': 120,
      });
      expect(legacy.status, isNull);
      expect(legacy.overAmount, isNull);

      final over = OverBudgetCategory.fromJson({
        'name': '交通',
        'percentage': 105,
        'status': 'over',
        'over_amount': 35.5,
      });
      expect(over.status, 'over');
      expect(over.isOver, isTrue);
      expect(over.isNear, isFalse);
      expect(over.overAmount, 35.5);

      final near = OverBudgetCategory.fromJson({
        'name': '购物',
        'percentage': 88,
        'status': 'near',
      });
      expect(near.isNear, isTrue);
      expect(near.isExhausted, isFalse);

      final exhausted = OverBudgetCategory.fromJson({
        'name': '娱乐',
        'percentage': 100,
        'status': 'exhausted',
      });
      expect(exhausted.isExhausted, isTrue);
    });

    test('预算结余按整数分区分刚好用完与超支', () {
      expect(_budget(total: 100, spent: 60).remainingTier, isNull);
      expect(_budget(total: 100, spent: 100).remainingTier, 'exhausted');
      expect(_budget(total: 100, spent: 100.004).remainingTier, 'exhausted');
      expect(_budget(total: 100, spent: 100.01).remainingTier, 'over');
      expect(_budget(total: 100, spent: 130).remainingTier, 'over');
    });

    test('alert_threshold 可选触发预警且旧接口不误报', () {
      expect(_budget(total: 100, spent: 85).isNearLimit, isFalse);
      expect(
        _budget(total: 100, spent: 85, alertThreshold: 80).isNearLimit,
        isTrue,
      );
      expect(
        _budget(total: 100, spent: 70, alertThreshold: 80).isNearLimit,
        isFalse,
      );
      final olderApi = BudgetSummary.fromJson({
        'total_amount': 100,
        'total_spent': 85,
        'percentage': 85,
        'days_remaining': 10,
        'scope_basis': 'recorded',
      });
      expect(olderApi.alertThreshold, isNull);
      expect(olderApi.isNearLimit, isFalse);
    });

    test('预算预警按分判定，避免显示百分比舍入后提前一分钱提醒', () {
      BudgetSummary summary(double spent) => BudgetSummary.fromJson({
        'total_amount': 1000,
        'total_spent': spent,
        'percentage': 80,
        'alert_threshold': 80,
        'scope_basis': 'recorded',
      });
      expect(summary(799.99).isNearLimit, isFalse);
      expect(summary(800).isNearLimit, isTrue);
    });

    test('monthPaceFor 用 metadata.currentMonth 且天数含今天', () {
      final lastDay = _budget(
        total: 100,
        spent: 40,
        daysRemaining: 1,
        currentMonth: '2026-12',
      );
      final lastPace = monthPaceFor(lastDay);
      expect(lastPace.total, 31);
      expect(lastPace.elapsed, 31);
      expect(lastPace.fraction, 1.0);

      final midMonth = _budget(
        total: 100,
        spent: 40,
        daysRemaining: 19,
        currentMonth: '2026-12',
      );
      expect(monthPaceFor(midMonth).elapsed, 13);
    });
  });

  group('首页预算卡', () {
    testWidgets('390px 下紧凑显示结余主值与可见进度条', (tester) async {
      await _pumpHome(tester, _summary(), width: 390);

      expect(
        find.byKey(const ValueKey('home-budget-summary-card')),
        findsOneWidget,
      );
      expect(find.text('预算摘要'), findsOneWidget);
      expect(find.textContaining('剩余 ¥1,800.00'), findsOneWidget);
      expect(find.textContaining('已用 ¥1,200.00 / ¥3,000.00'), findsOneWidget);
      expect(find.textContaining('日可用 ¥90.00'), findsOneWidget);
      expect(find.textContaining('剩 20 天'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('home-budget-pace-bar')),
        findsOneWidget,
      );
      expect(find.textContaining('月进度'), findsOneWidget);

      // 三行大灰框和重复百分比已去除。
      expect(find.text('剩余预算'), findsNothing);
      expect(find.text('剩余天数'), findsNothing);
      expect(find.textContaining('已设置'), findsNothing);
      expect(find.textContaining('已用 40%'), findsNothing);
    });

    testWidgets('进度条有真实可见的底与填充且高度在 6~8px', (tester) async {
      await _pumpHome(tester, _summary(), width: 390);
      final track = tester.getRect(
        find.byKey(const ValueKey('home-budget-pace-track')),
      );
      final fill = tester.getRect(
        find.byKey(const ValueKey('home-budget-pace-fill')),
      );

      expect(track.height, inInclusiveRange(6, 8));
      expect(fill.height, inInclusiveRange(6, 8));
      expect(fill.width, greaterThan(0));
      expect(fill.width, lessThan(track.width));
      expect(fill.left, closeTo(track.left, 1));
    });

    testWidgets('超支按金额显示，刚好用完使用独立文案', (tester) async {
      await _pumpHome(
        tester,
        _summary(budget: _budget(total: 100, spent: 130)),
        width: 390,
      );
      expect(find.textContaining('超支 ¥30.00'), findsOneWidget);
      expect(find.text('刚好用完'), findsNothing);

      await _pumpHome(
        tester,
        _summary(budget: _budget(total: 100, spent: 100)),
        width: 390,
      );
      expect(find.text('刚好用完'), findsOneWidget);
      expect(find.textContaining('超支 ¥'), findsNothing);
    });

    testWidgets('末日刻度完整可见', (tester) async {
      await _pumpHome(
        tester,
        _summary(
          budget: _budget(
            total: 100,
            spent: 40,
            daysRemaining: 1,
            currentMonth: '2026-12',
          ),
        ),
        width: 390,
      );
      final track = tester.getRect(
        find.byKey(const ValueKey('home-budget-pace-track')),
      );
      final tick = tester.getRect(
        find.byKey(const ValueKey('home-budget-pace-tick')),
      );
      expect(tick.width, 2);
      expect(tick.left, greaterThanOrEqualTo(track.left));
      expect(tick.right, lessThanOrEqualTo(track.right + 1));
      expect(tick.height, greaterThanOrEqualTo(track.height));
    });

    testWidgets('语义里真实使用率超过 100% 不被钳掉', (tester) async {
      await _pumpHome(
        tester,
        _summary(budget: _budget(total: 100, spent: 130)),
        width: 390,
      );
      final semantics = tester.widget<Semantics>(
        find.byKey(const ValueKey('home-budget-pace-bar')),
      );
      final label = semantics.properties.label ?? '';
      expect(label, contains('预算已用 130%'));
      expect(label, isNot(contains('预算已用 100%')));
    });

    testWidgets('分类提醒按 near/exhausted/over 展示且只有超支用错误色', (tester) async {
      await _pumpHome(
        tester,
        _summary(
          budget: _budget(
            categories: [
              OverBudgetCategory(name: '餐饮', percentage: 0, status: 'near'),
              OverBudgetCategory(
                name: '交通',
                percentage: 0,
                status: 'exhausted',
              ),
              OverBudgetCategory(
                name: '购物',
                percentage: 30,
                status: 'over',
                overAmount: 30,
              ),
            ],
          ),
        ),
        width: 390,
      );
      expect(find.textContaining('餐饮（接近额度）'), findsOneWidget);
      expect(find.textContaining('交通（刚好用完）'), findsOneWidget);
      expect(find.textContaining('购物（超支 ¥30.00）'), findsOneWidget);
      expect(find.textContaining('超支提醒'), findsOneWidget);
      expect(find.textContaining('超预算'), findsNothing);

      final expectedError = AppTheme.lightTheme(AppThemePalette.teal)
          .colorScheme
          .error;
      final decoration =
          tester
                  .widget<Container>(
                    find.byKey(const ValueKey('home-budget-category-alert')),
                  )
                  .decoration!
              as BoxDecoration;
      expect(
        decoration.border!.top.color,
        expectedError.withValues(alpha: 0.18),
      );
    });

    testWidgets('旧接口的模糊分类状态不误报为超预算', (tester) async {
      await _pumpHome(
        tester,
        _summary(
          budget: _budget(
            categories: [OverBudgetCategory(name: '餐饮', percentage: 120)],
          ),
        ),
        width: 390,
      );
      expect(find.text('预算提醒：餐饮'), findsOneWidget);
      expect(find.textContaining('超预算'), findsNothing);
      expect(find.textContaining('超支'), findsNothing);

      final expectedError = AppTheme.lightTheme(AppThemePalette.teal)
          .colorScheme
          .error;
      final decoration =
          tester
                  .widget<Container>(
                    find.byKey(const ValueKey('home-budget-category-alert')),
                  )
                  .decoration!
              as BoxDecoration;
      expect(
        decoration.border!.top.color,
        isNot(expectedError.withValues(alpha: 0.18)),
      );
    });

    testWidgets('alert_threshold 只触发预警文案，不误标超支', (tester) async {
      await _pumpHome(
        tester,
        _summary(budget: _budget(total: 100, spent: 85, alertThreshold: 80)),
        width: 390,
      );
      final hint = tester.widget<Text>(find.textContaining('接近额度'));
      final warning = AppTheme.lightTheme(AppThemePalette.teal)
          .extension<AppFinanceColors>()!
          .warning;
      expect(hint.style?.color, warning);
      expect(find.textContaining('超支'), findsNothing);

      await _pumpHome(
        tester,
        _summary(budget: _budget(total: 100, spent: 85)),
        width: 390,
      );
      expect(find.textContaining('接近额度'), findsNothing);
    });

    testWidgets('非当月不混入当月预算数据', (tester) async {
      await _pumpHome(tester, _summary());
      expect(
        find.byKey(const ValueKey('home-budget-summary-card')),
        findsOneWidget,
      );

      await tester.tap(find.text('今年'));
      await tester.pumpAndSettle();

      expect(find.text('今年结余'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('home-budget-summary-card')),
        findsNothing,
      );
      expect(find.byKey(const ValueKey('home-budget-pace-bar')), findsNothing);
    });

    testWidgets('未知额度保留原口径且不显示预算刻度', (tester) async {
      final unknown = BudgetSummary(
        totalAmount: null,
        totalSpent: 321,
        percentage: null,
        dailyAvailable: null,
        daysRemaining: 10,
        overBudgetCategories: const [],
        scopeBasis: 'unknown',
      );
      await _pumpHome(tester, _summary(budget: unknown));

      expect(
        find.byKey(const ValueKey('home-budget-summary-card')),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('home-budget-pace-bar')), findsNothing);
      expect(find.textContaining('额度未知'), findsWidgets);
    });
  });
}

Future<void> _pumpHome(
  WidgetTester tester,
  HomeSummary summary, {
  double width = 1200,
}) async {
  SharedPreferences.setMockInitialValues({'app_theme_palette': 'teal'});
  tester.view.physicalSize = Size(width, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        homeRepositoryProvider.overrideWithValue(_FakeHomeRepository(summary)),
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme(AppThemePalette.teal),
        home: const HomePage(),
      ),
    ),
  );
  await tester.pumpAndSettle();
  if (width < 500) {
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('home-budget-summary-card')),
      240,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
  }
}

class _FakeHomeRepository implements HomeRepository {
  const _FakeHomeRepository(this.summary);

  final HomeSummary summary;

  @override
  Future<HomeSummary> getSummary({HomeSummaryQuery? query}) async => summary;

  @override
  Future<List<TransactionItem>> listRecentTransactions() async =>
      summary.recentTransactions;

  @override
  Future<List<TransactionItem>> listTransactionsForDate(DateTime date) async =>
      const [];
}

BudgetSummary _budget({
  double total = 3000,
  double spent = 1200,
  int? alertThreshold,
  int daysRemaining = 20,
  String? currentMonth,
  List<OverBudgetCategory> categories = const [],
  String scopeBasis = 'recorded',
}) {
  return BudgetSummary(
    totalAmount: total,
    totalSpent: spent,
    percentage: total > 0 ? spent / total * 100 : null,
    dailyAvailable: 90,
    daysRemaining: daysRemaining,
    overBudgetCategories: categories,
    scopeBasis: scopeBasis,
    alertThreshold: alertThreshold,
    metadata: currentMonth == null
        ? null
        : BudgetMetadata(
            contractVersion: 1,
            month: currentMonth,
            currentMonth: currentMonth,
            nextMonth: '2027-01',
            monthTimezone: 'Local',
          ),
  );
}

HomeSummary _summary({BudgetSummary? budget}) {
  return HomeSummary(
    accounts: AccountListResponse(
      list: [
        Account(
          id: 'account-1',
          name: '现金',
          type: 'cash',
          icon: '💰',
          color: '#10B981',
          currentBalance: 1280,
          isArchived: false,
        ),
      ],
      totalAssets: 1280,
      totalLiabilities: 0,
      netAssets: 1280,
    ),
    overview: const StatisticsOverview(
      income: 1000,
      expense: 400,
      balance: 600,
      transactionCount: 5,
    ),
    budgetSummary: budget ?? _budget(),
    trend: const TrendResponse(items: [], totalIncome: 0, totalExpense: 0),
    recentTransactions: const [],
  );
}
