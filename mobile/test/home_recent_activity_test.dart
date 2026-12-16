import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';
import 'package:personal_ledger/features/home/presentation/widgets/home_recent_activity.dart';
import 'package:personal_ledger/features/statistics/data/statistics_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';
import 'package:personal_ledger/features/transactions/presentation/quick_transaction_page.dart';

void main() {
  group('HomeRecentActivity', () {
    testWidgets('用趋势数据画近 7 天柱图、高亮最高日并跳统计', (tester) async {
      var statisticsTaps = 0;
      final now = DateTime(2026, 5, 12, 9);
      final trend = TrendResponse(
        items: [
          _trend('2026-05-09', expense: 10),
          _trend('2026-05-10', expense: 50),
          _trend('2026-05-11', expense: 30),
          _trend('2026-05-12', expense: 20),
        ],
        totalIncome: 0,
        totalExpense: 110,
      );

      await _pump(
        tester,
        HomeRecentActivity(
          trend: trend,
          recent: const [],
          onStatistics: () => statisticsTaps++,
          now: now,
        ),
      );

      expect(find.text('近 7 天支出'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('home-recent-activity-bar-2026-05-06')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('home-recent-activity-bar-2026-05-12')),
        findsOneWidget,
      );
      expect(find.textContaining('最高 10日 · ¥50.00'), findsOneWidget);
      expect(find.text('今天'), findsOneWidget);

      await tester.tap(
        find.byKey(const ValueKey('home-recent-activity-chart')),
      );
      expect(statisticsTaps, 1);
    });

    testWidgets('不用最近交易推算每日总额', (tester) async {
      final now = DateTime(2026, 5, 12, 9);
      final trend = TrendResponse(
        items: [_trend('2026-05-12', expense: 5)],
        totalIncome: 0,
        totalExpense: 5,
      );
      final recent = [
        _tx(
          id: 'huge',
          type: TransactionType.expense,
          category: _food,
          date: DateTime(2026, 5, 9),
          amount: 99999,
        ),
      ];

      await _pump(
        tester,
        HomeRecentActivity(
          trend: trend,
          recent: recent,
          onStatistics: () {},
          now: now,
        ),
      );

      expect(find.bySemanticsLabel(RegExp('5月9日支出')), findsOneWidget);
      expect(find.textContaining('最高 12日 · ¥5.00'), findsOneWidget);
      expect(find.textContaining('99999'), findsNothing);
    });

    testWidgets('月初仅当月数据时显示本月至今并排除未来日期', (tester) async {
      final now = DateTime(2026, 5, 3, 9);
      final trend = TrendResponse(
        items: [
          _trend('2026-05-01', expense: 10),
          _trend('2026-05-02', expense: 20),
          _trend('2026-05-03', expense: 15),
          _trend('2026-05-04', expense: 9999),
        ],
        totalIncome: 0,
        totalExpense: 44,
      );

      await _pump(
        tester,
        HomeRecentActivity(
          trend: trend,
          recent: const [],
          onStatistics: () {},
          now: now,
        ),
      );

      expect(find.text('本月至今支出'), findsOneWidget);
      expect(find.text('近 7 天支出'), findsNothing);
      expect(
        find.byKey(const ValueKey('home-recent-activity-bar-2026-05-01')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('home-recent-activity-bar-2026-05-03')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('home-recent-activity-bar-2026-05-04')),
        findsNothing,
      );
      expect(find.textContaining('最高 2日 · ¥20.00'), findsOneWidget);
      expect(find.textContaining('9999'), findsNothing);
    });

    testWidgets('常用分类捷径最多四个、去重且含收支', (tester) async {
      final now = DateTime(2026, 5, 12, 9);
      final recent = [
        _tx(
          id: '1',
          type: TransactionType.expense,
          category: _food,
          date: DateTime(2026, 5, 12),
        ),
        _tx(
          id: '2',
          type: TransactionType.expense,
          category: _food,
          date: DateTime(2026, 5, 11),
        ),
        _tx(
          id: '3',
          type: TransactionType.income,
          category: _salary,
          date: DateTime(2026, 5, 10),
        ),
        _tx(
          id: '4',
          type: TransactionType.expense,
          category: _transport,
          date: DateTime(2026, 5, 9),
        ),
        _tx(
          id: '5',
          type: TransactionType.expense,
          category: _shopping,
          date: DateTime(2026, 5, 8),
        ),
        _tx(
          id: '6',
          type: TransactionType.expense,
          category: _housing,
          date: DateTime(2026, 5, 7),
        ),
      ];

      await _pump(
        tester,
        HomeRecentActivity(
          trend: const TrendResponse(
            items: [],
            totalIncome: 0,
            totalExpense: 0,
          ),
          recent: recent,
          onStatistics: () {},
          now: now,
        ),
      );

      expect(
        find.byKey(const ValueKey('home-recent-activity-shortcut-cat-food')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('home-recent-activity-shortcut-cat-salary')),
        findsOneWidget,
      );
      expect(
        find.byKey(
          const ValueKey('home-recent-activity-shortcut-cat-transport'),
        ),
        findsOneWidget,
      );
      expect(
        find.byKey(
          const ValueKey('home-recent-activity-shortcut-cat-shopping'),
        ),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('home-recent-activity-shortcut-cat-housing')),
        findsNothing,
      );
      expect(find.text('餐饮'), findsOneWidget);
      expect(find.bySemanticsLabel(RegExp('记一笔工资')), findsOneWidget);
    });

    testWidgets('点分类只打开预填的新建表单，不直接提交', (tester) async {
      final repository = _FakeTransactionRepository();
      final now = DateTime(2026, 5, 12, 9);
      final recent = [
        _tx(id: '1', type: TransactionType.expense, category: _food, date: now),
      ];

      await _pump(
        tester,
        HomeRecentActivity(
          trend: const TrendResponse(
            items: [],
            totalIncome: 0,
            totalExpense: 0,
          ),
          recent: recent,
          onStatistics: () {},
          now: now,
        ),
        repository: repository,
      );

      await tester.tap(
        find.byKey(const ValueKey('home-recent-activity-shortcut-cat-food')),
      );
      await tester.pumpAndSettle();

      expect(find.byType(QuickTransactionPage), findsOneWidget);
      expect(
        find.descendant(
          of: find.byType(QuickTransactionPage),
          matching: find.text('餐饮'),
        ),
        findsOneWidget,
      );
      expect(_selectedType(tester, '支出'), findsOneWidget);
      expect(repository.createCalls, isEmpty);
      expect(repository.updateCalls, isEmpty);
    });

    testWidgets('分类失效时不选错分类且不提交', (tester) async {
      final repository = _FakeTransactionRepository();
      await _pump(
        tester,
        QuickTransactionPage(
          embedded: true,
          initialType: TransactionType.income,
          initialCategoryId: 'cat-food',
        ),
        repository: repository,
      );

      await tester.enterText(
        find.byKey(const ValueKey('transaction-amount')),
        '12',
      );
      await tester.tap(find.byKey(const ValueKey('transaction-save')));
      await tester.pumpAndSettle();

      expect(find.text('请选择分类'), findsOneWidget);
      expect(repository.createCalls, isEmpty);
    });

    testWidgets('编辑交易仍按原交易预填，不被新参数覆盖', (tester) async {
      final editing = TransactionItem(
        id: 'edit-1',
        type: TransactionType.expense,
        amount: 18,
        accountId: 'account-1',
        categoryId: _food.id,
        category: _food,
        transactionDate: DateTime(2026, 5, 1),
        editVersion: 'r1',
      );
      final repository = _FakeTransactionRepository(detail: editing);
      await _pump(
        tester,
        QuickTransactionPage(
          embedded: true,
          editingTransaction: editing,
          initialType: TransactionType.income,
          initialCategoryId: 'cat-salary',
        ),
        repository: repository,
      );

      expect(
        find.descendant(
          of: find.byType(QuickTransactionPage),
          matching: find.text('餐饮'),
        ),
        findsOneWidget,
      );
      expect(_selectedType(tester, '支出'), findsOneWidget);
      expect(
        find.descendant(
          of: find.byType(QuickTransactionPage),
          matching: find.text('18.00'),
        ),
        findsWidgets,
      );
    });

    testWidgets('窄屏大字仍可正常渲染柱图与捷径', (tester) async {
      final now = DateTime(2026, 5, 12, 9);
      final trend = TrendResponse(
        items: [
          _trend('2026-05-11', expense: 30),
          _trend('2026-05-12', expense: 50),
        ],
        totalIncome: 0,
        totalExpense: 80,
      );

      await _pump(
        tester,
        HomeRecentActivity(
          trend: trend,
          recent: [
            _tx(
              id: '1',
              type: TransactionType.expense,
              category: _food,
              date: now,
            ),
          ],
          onStatistics: () {},
          now: now,
        ),
        size: const Size(320, 640),
        textScale: 2,
      );

      expect(tester.takeException(), isNull);
      expect(
        find.byKey(const ValueKey('home-recent-activity')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('home-recent-activity-chart')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('home-recent-activity-shortcut-cat-food')),
        findsOneWidget,
      );
    });
  });
}

const _food = LedgerCategory(
  id: 'cat-food',
  name: '餐饮',
  type: 'expense',
  icon: '🍽️',
);
const _salary = LedgerCategory(
  id: 'cat-salary',
  name: '工资',
  type: 'income',
  icon: '💰',
);
const _transport = LedgerCategory(
  id: 'cat-transport',
  name: '交通',
  type: 'expense',
  icon: '🚗',
);
const _shopping = LedgerCategory(
  id: 'cat-shopping',
  name: '购物',
  type: 'expense',
  icon: '🛍️',
);
const _housing = LedgerCategory(
  id: 'cat-housing',
  name: '居住',
  type: 'expense',
  icon: '🏠',
);

TrendItem _trend(String date, {double expense = 0, double income = 0}) {
  return TrendItem(
    date: date,
    expense: expense,
    income: income,
    balance: income - expense,
  );
}

TransactionItem _tx({
  required String id,
  required TransactionType type,
  required LedgerCategory category,
  required DateTime date,
  double amount = 10,
}) {
  return TransactionItem(
    id: id,
    type: type,
    amount: amount,
    accountId: 'account-1',
    categoryId: category.id,
    category: category,
    transactionDate: date,
    editVersion: 'r1',
  );
}

Finder _selectedType(WidgetTester tester, String label) {
  return find.byWidgetPredicate(
    (widget) =>
        widget is Semantics &&
        widget.properties.button == true &&
        widget.properties.selected == true &&
        widget.properties.label == label,
  );
}

Future<void> _pump(
  WidgetTester tester,
  Widget child, {
  _FakeTransactionRepository? repository,
  Size size = const Size(390, 844),
  double textScale = 1,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  final repo = repository ?? _FakeTransactionRepository();
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        transactionRepositoryProvider.overrideWithValue(repo),
        familyMembersProvider.overrideWith(
          (ref) async => const <FamilyMember>[],
        ),
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme(),
        home: Builder(
          builder: (context) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: TextScaler.linear(textScale)),
            child: Scaffold(body: SingleChildScrollView(child: child)),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

class _FakeTransactionRepository implements TransactionRepository {
  _FakeTransactionRepository({List<LedgerCategory>? categories, this.detail})
    : categories =
          categories ?? const [_food, _salary, _transport, _shopping, _housing];

  final List<LedgerCategory> categories;
  final TransactionItem? detail;
  final List<TransactionFormData> createCalls = [];
  final List<(String, TransactionFormData)> updateCalls = [];

  @override
  Future<TransactionListResult> list(TransactionListQuery query) async {
    return const TransactionListResult(
      list: [],
      total: 0,
      page: 1,
      pageSize: 20,
    );
  }

  @override
  Future<TransactionItem> getById(String id) async => detail!;

  @override
  Future<TransactionItem> create(TransactionFormData formData) async {
    createCalls.add(formData);
    return _itemFromForm('new-1', formData);
  }

  @override
  Future<TransactionItem> update(
    String id,
    TransactionFormData formData,
  ) async {
    updateCalls.add((id, formData));
    return _itemFromForm(id, formData);
  }

  @override
  Future<TransactionItem> updateAttachments(
    String id,
    String images, {
    required String expectedRevision,
  }) async {
    return detail!;
  }

  @override
  Future<void> delete(String id, {String? expectedRevision}) async {}

  @override
  Future<void> batchDelete(
    List<String> ids, {
    Map<String, String>? expectedRevisions,
  }) async {}

  @override
  Future<List<LedgerAccount>> listAccounts() async {
    return const [LedgerAccount(id: 'account-1', name: '现金', type: 'cash')];
  }

  @override
  Future<List<LedgerCategory>> listCategories({String? type}) async {
    if (type == null) return categories;
    return categories.where((category) => category.type == type).toList();
  }

  @override
  Future<List<LedgerTag>> listTags() async => const [];

  TransactionItem _itemFromForm(String id, TransactionFormData form) {
    return TransactionItem(
      id: id,
      editVersion: 'r1',
      type: form.type,
      amount: form.amount,
      accountId: form.accountId,
      categoryId: form.categoryId,
      transactionDate: form.transactionDate,
      remark: form.remark,
    );
  }
}
