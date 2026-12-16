import 'package:flutter_riverpod/misc.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/features/budgets/data/budget_repository.dart';
import 'package:personal_ledger/features/budgets/presentation/budget_page.dart';
import 'package:personal_ledger/features/categories/application/category_controller.dart';
import 'package:personal_ledger/features/categories/data/category.dart';
import 'package:personal_ledger/features/categories/data/category_repository.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';
import 'package:personal_ledger/features/family/presentation/family_page.dart';
import 'package:personal_ledger/features/tags/data/tag_repository.dart';
import 'package:personal_ledger/features/tags/presentation/tag_page.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';
import 'package:personal_ledger/features/transactions/presentation/transaction_details_page.dart';

void main() {
  group('预算已用明细入口', () {
    testWidgets('总额、分类和成员已用额度都按账本月份携带原始 ID', (tester) async {
      final ledger = await _pumpModule(
        tester,
        home: const BudgetPage(),
        overrides: [
          budgetRepositoryProvider.overrideWithValue(
            _FakeBudgetRepository(_budgetResponse()),
          ),
          categoryRepositoryProvider.overrideWithValue(
            _FakeCategoryRepository(_categories),
          ),
          familyMembersProvider.overrideWith(
            (ref) async => const [
              FamilyMember(
                id: 'member-family',
                name: '家人',
                relationship: '家人',
                color: '#2563EB',
                isDefault: true,
                isEnabled: true,
              ),
            ],
          ),
        ],
      );

      await _tapKey(tester, 'budget-total-spent-drilldown');
      expect(find.byType(TransactionDetailsPage), findsOneWidget);
      var query = ledger.queries.last;
      expect(query.statistics, isTrue);
      expect(query.type, TransactionType.expense);
      expect(query.categoryId, isNull);
      expect(query.memberId, isNull);
      expect(query.startDate, DateTime(2026, 9, 1));
      expect(query.endDate, DateTime(2026, 9, 30));

      await _closeDetails(tester);
      await tester.pumpAndSettle();
      await _tapKey(tester, 'budget-category-spent-budget-food');
      query = ledger.queries.last;
      expect(query.categoryId, 'cat-food');
      expect(query.memberId, isNull);
      expect(query.startDate, DateTime(2026, 9, 1));

      await _closeDetails(tester);
      await tester.pumpAndSettle();
      await _tapKey(tester, 'budget-member-panel-toggle');
      await _tapKey(tester, 'budget-member-spent-member-budget-family');
      query = ledger.queries.last;
      expect(query.memberId, 'member-family');
      expect(query.categoryId, isNull);

      await _closeDetails(tester);
      await tester.pumpAndSettle();
      await _tapKey(tester, 'budget-member-spent-member-budget-food');
      query = ledger.queries.last;
      expect(query.memberId, 'member-family');
      expect(query.categoryId, 'cat-food');
    });

    testWidgets('账本月份缺失时不提供会误开的明细入口', (tester) async {
      final ledger = await _pumpModule(
        tester,
        home: const BudgetPage(),
        overrides: [
          budgetRepositoryProvider.overrideWithValue(
            _FakeBudgetRepository(
              _budgetResponse(
                metadata: const BudgetMetadata(
                  contractVersion: 1,
                  month: '',
                  currentMonth: '2026-09',
                  nextMonth: '2026-10',
                  monthTimezone: 'Local',
                ),
              ),
            ),
          ),
          categoryRepositoryProvider.overrideWithValue(
            _FakeCategoryRepository(_categories),
          ),
          familyMembersProvider.overrideWith((ref) async => const []),
        ],
      );

      await tester.pumpAndSettle();
      expect(find.byType(TransactionDetailsPage), findsNothing);
      expect(
        find.descendant(
          of: find.byKey(const ValueKey('budget-total-spent-drilldown')),
          matching: find.byType(InkWell),
        ),
        findsNothing,
      );
      expect(ledger.queries, isEmpty);
    });
  });

  group('家庭成员与分类明细入口', () {
    testWidgets('成员、成员分类和真实未归属差额均可下钻', (tester) async {
      final ledger = await _pumpModule(
        tester,
        home: const FamilyPage(),
        overrides: _familyOverrides(
          totalExpense: 320,
          memberExpenses: const [200, 100],
        ),
      );
      final month = _currentMonth();
      final lastDay = DateTime(month.year, month.month + 1, 0);

      await _tapKey(tester, 'family-member-drilldown-member-1');
      var query = ledger.queries.last;
      expect(query.statistics, isTrue);
      expect(query.type, TransactionType.expense);
      expect(query.memberId, 'member-1');
      expect(query.categoryId, isNull);
      expect(query.unassignedMember, isFalse);
      expect(query.startDate, DateTime(month.year, month.month, 1));
      expect(query.endDate, lastDay);

      await _closeDetails(tester);
      await tester.pumpAndSettle();
      await _tapKey(tester, 'family-category-drilldown-category-food');
      query = ledger.queries.last;
      expect(query.memberId, 'member-1');
      expect(query.categoryId, 'category-food');
      expect(query.uncategorized, isFalse);

      await _closeDetails(tester);
      await tester.pumpAndSettle();
      expect(find.text('未归属'), findsOneWidget);
      expect(find.text('¥20.00'), findsOneWidget);
      await _tapKey(tester, 'family-unassigned-drilldown');
      query = ledger.queries.last;
      expect(query.unassignedMember, isTrue);
      expect(query.memberId, isNull);
      expect(query.categoryId, isNull);
      expect(query.uncategorized, isFalse);
    });

    testWidgets('成员合计超出总额或仅有浮点余数时不虚构未归属', (tester) async {
      await _pumpModule(
        tester,
        home: const FamilyPage(),
        overrides: _familyOverrides(
          totalExpense: 100,
          memberExpenses: const [150],
        ),
      );
      expect(
        find.byKey(const ValueKey('family-unassigned-drilldown')),
        findsNothing,
      );

      await _pumpModule(
        tester,
        home: const FamilyPage(),
        overrides: _familyOverrides(
          totalExpense: 0.3,
          memberExpenses: const [0.1, 0.2],
        ),
      );
      expect(
        find.byKey(const ValueKey('family-unassigned-drilldown')),
        findsNothing,
      );
    });

    testWidgets('仅月份口径启用下钻，年度视图保持静态', (tester) async {
      final ledger = await _pumpModule(
        tester,
        home: const FamilyPage(),
        overrides: _familyOverrides(
          totalExpense: 320,
          memberExpenses: const [200, 100],
        ),
      );
      await tester.tap(find.text('今年'));
      await tester.pumpAndSettle();

      expect(
        find.descendant(
          of: find.byKey(const ValueKey('family-member-drilldown-member-1')),
          matching: find.byType(InkWell),
        ),
        findsNothing,
      );
      expect(
        find.byKey(const ValueKey('family-unassigned-drilldown')),
        findsNothing,
      );
      await tester.tap(
        find.byKey(const ValueKey('family-member-drilldown-member-1')),
      );
      await tester.pumpAndSettle();
      expect(find.byType(TransactionDetailsPage), findsNothing);
      expect(ledger.queries, isEmpty);
    });
  });

  group('标签明细入口', () {
    testWidgets('标签使用次数进入不限月份的条件明细且保留编辑删除', (tester) async {
      final ledger = await _pumpModule(
        tester,
        home: const TagPage(),
        overrides: [
          tagRepositoryProvider.overrideWithValue(
            _FakeTagRepository(const [
              TagItem(id: 'tag-weekend', name: '周末', usedCount: 7),
            ]),
          ),
        ],
      );

      final semantics = tester.widget<Semantics>(
        find
            .ancestor(
              of: find.byKey(const ValueKey('tag-drilldown-tag-weekend')),
              matching: find.byType(Semantics),
            )
            .first,
      );
      expect(semantics.properties.label, '查看标签 周末 的明细');

      await _tapKey(tester, 'tag-drilldown-tag-weekend');
      expect(find.byType(TransactionDetailsPage), findsOneWidget);
      final query = ledger.queries.last;
      expect(query.tagName, '周末');
      expect(query.statistics, isFalse);
      expect(query.startDate, isNull);
      expect(query.endDate, isNull);
      expect(query.type, isNull);

      await _closeDetails(tester);
      await tester.pumpAndSettle();
      await _tapKey(tester, 'tag-toggle-details-tag-weekend');
      expect(
        find.byKey(const ValueKey('tag-action-edit-tag-weekend')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('tag-action-delete-tag-weekend')),
        findsOneWidget,
      );
    });
  });
}

Future<_FakeLedger> _pumpModule(
  WidgetTester tester, {
  required Widget home,
  required List<Override> overrides,
}) async {
  tester.view.physicalSize = const Size(380, 900);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  final ledger = _FakeLedger();
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        transactionRepositoryProvider.overrideWithValue(ledger),
        ...overrides,
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme(AppThemePalette.teal),
        darkTheme: AppTheme.darkTheme(AppThemePalette.teal),
        themeMode: ThemeMode.dark,
        home: home,
      ),
    ),
  );
  await tester.pumpAndSettle();
  return ledger;
}

Future<void> _tapKey(
  WidgetTester tester,
  String key, {
  bool settle = true,
}) async {
  final finder = find.byKey(ValueKey(key));
  await tester.scrollUntilVisible(
    finder,
    200,
    scrollable: find.byType(Scrollable).first,
  );
  await tester.pumpAndSettle();
  await tester.tap(finder);
  if (settle) {
    await tester.pumpAndSettle();
  }
}

Future<void> _closeDetails(WidgetTester tester) async {
  final context = tester.element(find.byType(TransactionDetailsPage));
  Navigator.of(context).pop();
  await tester.pumpAndSettle();
}

DateTime _currentMonth() {
  final now = DateTime.now();
  return DateTime(now.year, now.month);
}

const _categories = [
  Category(
    id: 'cat-food',
    name: '餐饮',
    type: CategoryType.expense,
    icon: '🍽️',
    color: '#EF4444',
    isSystem: true,
    sortOrder: 1,
  ),
];

BudgetListResponse _budgetResponse({BudgetMetadata? metadata}) {
  return BudgetListResponse(
    metadata:
        metadata ??
        const BudgetMetadata(
          contractVersion: 1,
          month: '2026-09',
          currentMonth: '2026-09',
          nextMonth: '2026-10',
          monthTimezone: 'Local',
        ),
    totalBudget: const BudgetItem(
      id: 'total',
      categoryId: null,
      categoryName: '',
      amount: 3000,
      spent: 1200,
      remaining: 1800,
      percentage: 40,
      alertThreshold: 80,
    ),
    categoryBudgets: const [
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
    memberBudgets: const [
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
      BudgetItem(
        id: 'member-budget-food',
        categoryId: 'cat-food',
        categoryName: '餐饮',
        memberId: 'member-family',
        memberName: '家人',
        amount: 500,
        spent: 260,
        remaining: 240,
        percentage: 52,
        alertThreshold: 80,
      ),
    ],
  );
}

List<Override> _familyOverrides({
  required double totalExpense,
  required List<double> memberExpenses,
}) {
  final memberNames = ['成员A', '成员B'];
  return [
    familyMembersProvider.overrideWith((ref) async {
      return [
        for (var index = 0; index < memberExpenses.length; index++)
          FamilyMember(
            id: 'member-${index + 1}',
            name: memberNames[index % memberNames.length],
            relationship: '家人',
            color: index == 0 ? '#2563EB' : '#059669',
            isDefault: index == 0,
            isEnabled: true,
          ),
      ];
    }),
    familySummaryByPeriodProvider.overrideWith((ref, query) async {
      return FamilySummary(
        month: query.month,
        period: query.period,
        label: '本月',
        totalExpense: totalExpense,
        members: [
          for (var index = 0; index < memberExpenses.length; index++)
            FamilyMemberSummary(
              memberId: 'member-${index + 1}',
              name: memberNames[index % memberNames.length],
              relationship: '家人',
              color: index == 0 ? '#2563EB' : '#059669',
              expenseTotal: memberExpenses[index],
              count: 1,
            ),
        ],
      );
    }),
    familyStatisticsByPeriodProvider.overrideWith((ref, query) async {
      return FamilyStatistics(
        month: query.month,
        period: query.period,
        label: '本月',
        totalExpense: totalExpense,
        members: [
          FamilyStatisticsMember(
            memberId: 'member-1',
            name: '成员A',
            relationship: '家人',
            color: '#2563EB',
            expenseTotal: memberExpenses.first,
            count: 1,
            categories: [
              FamilyStatisticsCategory(
                categoryId: 'category-food',
                name: '餐饮',
                color: '#F97316',
                amount: memberExpenses.first,
                count: 1,
              ),
            ],
          ),
        ],
      );
    }),
    memberBudgetsProvider.overrideWith((ref) async => const []),
  ];
}

class _FakeLedger implements TransactionRepository {
  final List<TransactionListQuery> queries = [];

  @override
  Future<TransactionListResult> list(TransactionListQuery query) async {
    queries.add(query);
    return const TransactionListResult(
      list: [],
      total: 0,
      page: 1,
      pageSize: 20,
    );
  }

  @override
  Future<List<LedgerAccount>> listAccounts() async => const [];

  @override
  Future<List<LedgerCategory>> listCategories({String? type}) async => const [];

  @override
  Future<List<LedgerTag>> listTags() async => const [];

  @override
  Future<TransactionItem> getById(String id) => throw UnimplementedError();

  @override
  Future<TransactionItem> create(TransactionFormData formData) =>
      throw UnimplementedError();

  @override
  Future<TransactionItem> update(String id, TransactionFormData formData) =>
      throw UnimplementedError();

  @override
  Future<TransactionItem> updateAttachments(
    String id,
    String images, {
    required String expectedRevision,
  }) => throw UnimplementedError();

  @override
  Future<void> delete(String id, {String? expectedRevision}) =>
      throw UnimplementedError();

  @override
  Future<void> batchDelete(
    List<String> ids, {
    Map<String, String>? expectedRevisions,
  }) => throw UnimplementedError();
}

class _FakeBudgetRepository implements BudgetRepository {
  const _FakeBudgetRepository(this.response);

  final BudgetListResponse response;

  @override
  Future<BudgetListResponse?> getList({String? month}) async => response;

  @override
  Future<BudgetRevision> saveRevision(BudgetRevisionRequest request) =>
      throw UnimplementedError();

  @override
  Future<BudgetItem?> setTotalBudget({
    required double amount,
    required int alertThreshold,
    String? memberId,
  }) => throw UnimplementedError();

  @override
  Future<BudgetItem?> setCategoryBudget({
    required String categoryId,
    required double amount,
    required int alertThreshold,
    String? memberId,
  }) => throw UnimplementedError();

  @override
  Future<void> deleteBudget(String id) => throw UnimplementedError();
}

class _FakeCategoryRepository implements CategoryRepository {
  const _FakeCategoryRepository(this.categories);

  final List<Category> categories;

  @override
  Future<CategoryListResult> list(CategoryType type) async =>
      CategoryListResult(categories: categories);

  @override
  Future<Category> create(CreateCategoryRequest request) =>
      throw UnimplementedError();

  @override
  Future<Category> update(String id, UpdateCategoryRequest request) =>
      throw UnimplementedError();

  @override
  Future<void> delete(String id) => throw UnimplementedError();
}

class _FakeTagRepository implements TagRepository {
  const _FakeTagRepository(this.tags);

  final List<TagItem> tags;

  @override
  Future<List<TagItem>> list() async => tags;

  @override
  Future<TagItem> create(TagRequest request) => throw UnimplementedError();

  @override
  Future<TagItem> update(String id, TagRequest request) =>
      throw UnimplementedError();

  @override
  Future<void> delete(String id) => throw UnimplementedError();
}
