import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/app/widgets/premium_surface.dart';
import 'package:personal_ledger/features/budgets/data/budget_repository.dart';
import 'package:personal_ledger/features/budgets/presentation/budget_page.dart';
import 'package:personal_ledger/features/categories/application/category_controller.dart';
import 'package:personal_ledger/features/categories/data/category.dart';
import 'package:personal_ledger/features/categories/data/category_repository.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';

void main() {
  group('BudgetPage', () {
    testWidgets('展示总预算和分类预算进度', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      expect(find.text('预算'), findsOneWidget);
      expect(find.text('本月预算'), findsOneWidget);
      expect(find.textContaining('¥1,200.00'), findsAtLeastNWidgets(1));
      expect(find.textContaining('¥1,800.00'), findsAtLeastNWidgets(1));
      expect(find.text('餐饮'), findsOneWidget);
      expect(find.text('87%'), findsAtLeastNWidgets(1));

      expect(find.byKey(const ValueKey('budget-command-center')), findsNothing);
      expect(find.byKey(const ValueKey('budget-risk-radar')), findsNothing);
      expect(
        find.byKey(const ValueKey('budget-family-hub-panel')),
        findsNothing,
      );
      expect(
        find.byKey(const ValueKey('budget-ai-guardrail-rail')),
        findsNothing,
      );
      expect(find.text('预算控制台'), findsNothing);
      expect(find.text('预算风险雷达'), findsNothing);
      expect(find.text('家庭预算 Hub'), findsNothing);
      expect(find.text('预算守卫矩阵'), findsNothing);
      expect(find.text('预算燃烧节奏正常'), findsNothing);
      expect(
        find.byKey(const ValueKey('budget-guardrail-matrix-budget-food')),
        findsNothing,
      );

      await tester.scrollUntilVisible(find.text('成员'), 300);
      await tester.pumpAndSettle();
      expect(find.text('成员'), findsOneWidget);
      expect(find.byKey(const ValueKey('budget-member-panel')), findsOneWidget);
      expect(find.text('家人'), findsNothing);
      await tester.tap(find.text('成员'));
      await tester.pumpAndSettle();
      expect(find.text('家人'), findsOneWidget);
      expect(
        find.byKey(
          const ValueKey('budget-guardrail-matrix-member-budget-family'),
        ),
        findsNothing,
      );
      expect(find.text('成员范围'), findsNothing);
    });

    testWidgets('预算总览和预算卡片保持清晰层级', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      expect(find.byType(PremiumSurface), findsAtLeastNWidgets(1));
      expect(find.text('本月预算'), findsOneWidget);
      expect(find.text('分类'), findsOneWidget);
      expect(find.text('成员'), findsOneWidget);
      expect(find.text('餐饮'), findsOneWidget);
    });

    testWidgets('确认本月生效后提交总预算版本、金额和提醒阈值', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      await tester.tap(find.byKey(const ValueKey('budget-total-edit')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField), '3500');
      await _chooseCurrentMonth(tester);
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();
      await _confirmRevision(tester);

      expect(budgetRepository.revisionCalls, hasLength(1));
      expect(budgetRepository.revisionCalls.single.amount, 3500);
      expect(budgetRepository.revisionCalls.single.alertThreshold, 80);
      expect(budgetRepository.revisionCalls.single.effectiveMonth, '2026-11');
      expect(budgetRepository.revisionCalls.single.expectedRevision, 0);
      expect(budgetRepository.setTotalCalls, isEmpty);
    });

    testWidgets('添加分类预算时使用尚未设置预算的支出分类', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      await tester.tap(find.byKey(const ValueKey('budget-category-add')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField), '500');
      await _chooseCurrentMonth(tester);
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();
      await _confirmRevision(tester);

      expect(budgetRepository.revisionCalls, hasLength(1));
      expect(budgetRepository.revisionCalls.single.categoryId, 'cat-traffic');
      expect(budgetRepository.revisionCalls.single.amount, 500);
      expect(budgetRepository.revisionCalls.single.expectedRevision, 0);
      expect(budgetRepository.setCategoryCalls, isEmpty);
    });

    testWidgets('添加成员预算时提交成员范围', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      await tester.scrollUntilVisible(find.text('成员'), 300);
      await tester.tap(find.byKey(const ValueKey('budget-member-add')));
      await tester.pumpAndSettle();
      expect(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.byType(SingleChildScrollView),
        ),
        findsOneWidget,
      );
      await tester.enterText(find.byType(TextFormField), '900');
      await _chooseCurrentMonth(tester);
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();
      await _confirmRevision(tester);

      expect(budgetRepository.revisionCalls, hasLength(1));
      expect(budgetRepository.revisionCalls.single.amount, 900);
      expect(budgetRepository.revisionCalls.single.memberId, 'member-family');
      expect(budgetRepository.revisionCalls.single.categoryId, '');
      expect(budgetRepository.setTotalCalls, isEmpty);
    });

    testWidgets('停用分类预算须选月份并确认，历史预算不删除', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      final foodBudgetCard = find.ancestor(
        of: find.text('餐饮'),
        matching: find.byWidgetPredicate(
          (widget) => widget.runtimeType.toString() == '_CategoryBudgetCard',
        ),
      );
      final deleteButton = find.descendant(
        of: foodBudgetCard,
        matching: find.byKey(
          const ValueKey('budget-category-delete-budget-food'),
        ),
      );
      await tester.ensureVisible(deleteButton);
      await tester.pumpAndSettle();
      await tester.tap(deleteButton);
      await tester.pumpAndSettle();
      expect(find.text('停用餐饮预算'), findsOneWidget);
      await _chooseCurrentMonth(tester);
      await tester.tap(find.widgetWithText(FilledButton, '停用预算'));
      await tester.pumpAndSettle();
      await _confirmRevision(tester, stopping: true);

      expect(budgetRepository.deleteCalls, isEmpty);
      expect(budgetRepository.revisionCalls, hasLength(1));
      expect(budgetRepository.revisionCalls.single.isActive, isFalse);
      expect(budgetRepository.revisionCalls.single.categoryId, 'cat-food');
      expect(budgetRepository.revisionCalls.single.effectiveMonth, '2026-11');
    });

    testWidgets('加载失败时展示错误并可重试', (tester) async {
      final budgetRepository = _FakeBudgetRepository()..getListErrors = 1;
      await _pumpPage(tester, budgetRepository);

      expect(find.text('出错了'), findsOneWidget);
      expect(find.textContaining('预算加载失败'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilledButton, '重试'));
      await tester.pumpAndSettle();

      expect(find.text('预算'), findsOneWidget);
      expect(find.text('餐饮'), findsOneWidget);
      expect(budgetRepository.getListCalls, 2);
    });

    testWidgets('没有预算时展示总预算和分类预算空态', (tester) async {
      final budgetRepository = _FakeBudgetRepository()
        ..budgetList = const BudgetListResponse(
          totalBudget: null,
          categoryBudgets: [],
        );
      await _pumpPage(tester, budgetRepository);

      expect(find.text('预算风险雷达'), findsNothing);
      expect(find.text('预算稳态'), findsNothing);
      expect(find.text('等待总预算、分类预算和家庭预算接入'), findsNothing);
      expect(
        find.byKey(const ValueKey('budget-ai-guardrail-rail')),
        findsNothing,
      );
      expect(find.text('家庭预留'), findsNothing);
      expect(find.text('提醒线预留'), findsNothing);
      expect(find.text('本月还没有总预算'), findsWidgets);
      expect(find.text('还没有分类预算'), findsOneWidget);
      expect(find.text('还没有分类预算，先补充分类后添加'), findsNothing);
      expect(find.text('添加分类预算'), findsOneWidget);
      expect(find.text('右上角添加'), findsNothing);
      expect(find.text('未设置总预算'), findsNothing);
      expect(find.text('未设置分类预算'), findsNothing);
      expect(find.text('暂无数据'), findsNothing);
    });

    testWidgets('缺少支出分类时隐藏分类预算新增入口并展示前置引导', (tester) async {
      final budgetRepository = _FakeBudgetRepository()
        ..budgetList = const BudgetListResponse(
          totalBudget: null,
          categoryBudgets: [],
        );
      await _pumpPage(tester, budgetRepository, categories: const []);

      expect(find.text('还没有分类预算'), findsOneWidget);
      expect(find.text('先补充支出分类后再添加'), findsNothing);
      expect(find.text('补充支出分类'), findsOneWidget);
      expect(find.text('先补充支出分类'), findsNothing);
      expect(find.text('当前分类为空，先添加分类预算'), findsNothing);
      expect(find.byKey(const ValueKey('budget-category-add')), findsNothing);
      expect(
        find.byWidgetPredicate((widget) => widget is OutlinedButton),
        findsOneWidget,
      );
      expect(find.byIcon(Icons.category_outlined), findsOneWidget);
    });

    testWidgets('缺少家庭成员时隐藏成员预算新增入口并展示前置引导', (tester) async {
      final budgetRepository = _FakeBudgetRepository()
        ..budgetList = const BudgetListResponse(
          totalBudget: null,
          categoryBudgets: [],
          memberBudgets: [],
        );
      await _pumpPage(tester, budgetRepository, familyMembers: const []);

      await tester.scrollUntilVisible(find.text('成员'), 300);
      await tester.pumpAndSettle();
      await tester.tap(find.text('成员'));
      await tester.pumpAndSettle();

      expect(find.text('还没有成员预算'), findsOneWidget);
      expect(find.text('还没有成员预算，先补充家庭成员后添加'), findsNothing);
      expect(find.text('先补充家庭成员后再添加'), findsNothing);
      expect(find.text('补充家庭成员'), findsOneWidget);
      expect(find.text('先补充家庭成员'), findsNothing);
      expect(find.text('尚未添加家庭成员，先添加成员预算'), findsNothing);
      expect(find.byKey(const ValueKey('budget-member-add')), findsNothing);
      expect(
        find.byWidgetPredicate((widget) => widget is OutlinedButton),
        findsOneWidget,
      );
      expect(find.byIcon(Icons.group_outlined), findsOneWidget);
    });

    testWidgets('保存总预算失败时展示错误面板', (tester) async {
      final budgetRepository = _FakeBudgetRepository()
        ..setTotalError = '总预算保存失败';
      await _pumpPage(tester, budgetRepository);

      await tester.tap(find.byKey(const ValueKey('budget-total-edit')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField), '3500');
      await _chooseCurrentMonth(tester);
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();
      await _confirmRevision(tester);

      expect(budgetRepository.revisionCalls, hasLength(1));
      expect(budgetRepository.revisionCalls.single.amount, 3500);
      expect(find.text('预算保存失败'), findsOneWidget);
      expect(find.text('总预算已保存'), findsNothing);
      expect(find.text('¥1,800.00'), findsAtLeastNWidgets(1));
    });

    testWidgets('预算页资产面板跟随主题色模板', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(
        tester,
        budgetRepository,
        palette: AppThemePalette.graphite,
      );

      final surfaces = tester.widgetList<PremiumSurface>(
        find.byType(PremiumSurface),
      );
      expect(surfaces.length, greaterThanOrEqualTo(1));
    });
  });
}

Future<void> _chooseCurrentMonth(WidgetTester tester) async {
  await tester.tap(find.byKey(const ValueKey('budget-effective-month')));
  await tester.pumpAndSettle();
  await tester.tap(find.text('本月（2026-11）').last);
  await tester.pumpAndSettle();
}

Future<void> _confirmRevision(
  WidgetTester tester, {
  bool stopping = false,
}) async {
  await tester.tap(
    find.widgetWithText(FilledButton, stopping ? '确认停用' : '确认生效'),
  );
  await tester.pumpAndSettle();
}

Future<void> _pumpPage(
  WidgetTester tester,
  _FakeBudgetRepository budgetRepository, {
  AppThemePalette palette = AppThemePalette.teal,
  List<Category> categories = const [
    Category(
      id: 'cat-food',
      name: '餐饮',
      type: CategoryType.expense,
      icon: '🍽️',
      color: '#EF4444',
      isSystem: true,
      sortOrder: 1,
    ),
    Category(
      id: 'cat-traffic',
      name: '交通',
      type: CategoryType.expense,
      icon: '🚗',
      color: '#3B82F6',
      isSystem: true,
      sortOrder: 2,
    ),
  ],
  List<FamilyMember> familyMembers = const [
    FamilyMember(
      id: 'member-family',
      name: '家人',
      relationship: '家人',
      color: '#2563EB',
      isDefault: true,
      isEnabled: true,
    ),
  ],
}) async {
  tester.view.physicalSize = const Size(1200, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        budgetRepositoryProvider.overrideWithValue(budgetRepository),
        categoryRepositoryProvider.overrideWithValue(
          _FakeCategoryRepository(categories: categories),
        ),
        familyMembersProvider.overrideWith((ref) async => familyMembers),
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme(palette),
        darkTheme: AppTheme.darkTheme(palette),
        home: const BudgetPage(),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

class _FakeBudgetRepository implements BudgetRepository {
  BudgetListResponse budgetList = const BudgetListResponse(
    metadata: BudgetMetadata(
      contractVersion: 1,
      month: '2026-11',
      currentMonth: '2026-11',
      nextMonth: '2026-12',
      monthTimezone: 'Local',
    ),
    totalBudget: BudgetItem(
      id: 'total',
      categoryId: null,
      categoryName: '',
      amount: 3000,
      spent: 1200,
      remaining: 1800,
      percentage: 40,
      alertThreshold: 80,
    ),
    categoryBudgets: [
      BudgetItem(
        id: 'budget-food',
        categoryId: 'cat-food',
        categoryName: '餐饮',
        amount: 800,
        spent: 700,
        remaining: 100,
        percentage: 87,
        alertThreshold: 80,
      ),
    ],
    memberBudgets: [
      BudgetItem(
        id: 'member-budget-family',
        categoryId: null,
        categoryName: '',
        memberId: 'member-family',
        memberName: '家人',
        amount: 1200,
        spent: 420,
        remaining: 780,
        percentage: 35,
        alertThreshold: 80,
      ),
    ],
  );

  var getListCalls = 0;
  var getListErrors = 0;
  String? setTotalError;

  final List<_SetTotalCall> setTotalCalls = [];
  final List<_SetCategoryCall> setCategoryCalls = [];
  final List<String> deleteCalls = [];
  final List<BudgetRevisionRequest> revisionCalls = [];

  @override
  Future<BudgetRevision> saveRevision(BudgetRevisionRequest request) async {
    revisionCalls.add(request);
    if (setTotalError != null) throw StateError(setTotalError!);
    return BudgetRevision(
      id: 'revision-1',
      budgetId: 'synthetic-budget',
      revision: 1,
      effectiveMonth: request.effectiveMonth,
      amount: request.amount,
      alertThreshold: request.alertThreshold,
      isActive: request.isActive,
    );
  }

  @override
  Future<void> deleteBudget(String id) async {
    deleteCalls.add(id);
    budgetList = BudgetListResponse(
      totalBudget: budgetList.totalBudget,
      categoryBudgets: budgetList.categoryBudgets
          .where((budget) => budget.id != id)
          .toList(),
      memberBudgets: budgetList.memberBudgets,
    );
  }

  @override
  Future<BudgetListResponse?> getList({String? month}) async {
    getListCalls += 1;
    if (getListErrors > 0) {
      getListErrors -= 1;
      throw StateError('预算加载失败');
    }
    return budgetList;
  }

  @override
  Future<BudgetItem?> setCategoryBudget({
    required String categoryId,
    required double amount,
    required int alertThreshold,
    String? memberId,
  }) async {
    setCategoryCalls.add(
      _SetCategoryCall(
        categoryId: categoryId,
        amount: amount,
        alertThreshold: alertThreshold,
        memberId: memberId,
      ),
    );
    final item = BudgetItem(
      id: 'budget-$categoryId',
      categoryId: categoryId,
      categoryName: '交通',
      amount: amount,
      spent: 0,
      remaining: amount,
      percentage: 0,
      alertThreshold: alertThreshold,
    );
    budgetList = BudgetListResponse(
      totalBudget: budgetList.totalBudget,
      categoryBudgets: [...budgetList.categoryBudgets, item],
      memberBudgets: budgetList.memberBudgets,
    );
    return item;
  }

  @override
  Future<BudgetItem?> setTotalBudget({
    required double amount,
    required int alertThreshold,
    String? memberId,
  }) async {
    setTotalCalls.add(
      _SetTotalCall(
        amount: amount,
        alertThreshold: alertThreshold,
        memberId: memberId,
      ),
    );
    final error = setTotalError;
    if (error != null) {
      throw StateError(error);
    }
    final item = BudgetItem(
      id: 'total',
      categoryId: null,
      categoryName: '',
      amount: amount,
      spent: 1200,
      remaining: amount - 1200,
      percentage: 1200 / amount * 100,
      alertThreshold: alertThreshold,
    );
    budgetList = BudgetListResponse(
      totalBudget: item,
      categoryBudgets: budgetList.categoryBudgets,
      memberBudgets: budgetList.memberBudgets,
    );
    return item;
  }
}

class _FakeCategoryRepository implements CategoryRepository {
  _FakeCategoryRepository({
    this.categories = const [
      Category(
        id: 'cat-food',
        name: '餐饮',
        type: CategoryType.expense,
        icon: '🍽️',
        color: '#EF4444',
        isSystem: true,
        sortOrder: 1,
      ),
      Category(
        id: 'cat-traffic',
        name: '交通',
        type: CategoryType.expense,
        icon: '🚗',
        color: '#3B82F6',
        isSystem: true,
        sortOrder: 2,
      ),
    ],
  });

  final List<Category> categories;

  @override
  Future<Category> create(CreateCategoryRequest request) {
    throw UnimplementedError();
  }

  @override
  Future<void> delete(String id) {
    throw UnimplementedError();
  }

  @override
  Future<CategoryListResult> list(CategoryType type) async {
    return CategoryListResult(categories: categories);
  }

  @override
  Future<Category> update(String id, UpdateCategoryRequest request) {
    throw UnimplementedError();
  }
}

class _SetTotalCall {
  const _SetTotalCall({
    required this.amount,
    required this.alertThreshold,
    this.memberId,
  });

  final double amount;
  final int alertThreshold;
  final String? memberId;
}

class _SetCategoryCall {
  const _SetCategoryCall({
    required this.categoryId,
    required this.amount,
    required this.alertThreshold,
    this.memberId,
  });

  final String categoryId;
  final double amount;
  final int alertThreshold;
  final String? memberId;
}
