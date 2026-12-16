import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/features/accounts/application/account_controller.dart';
import 'package:personal_ledger/features/accounts/data/account.dart';
import 'package:personal_ledger/features/accounts/data/account_repository.dart';
import 'package:personal_ledger/features/categories/application/category_controller.dart';
import 'package:personal_ledger/features/categories/data/category.dart';
import 'package:personal_ledger/features/categories/data/category_repository.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';
import 'package:personal_ledger/features/tags/data/tag_repository.dart';
import 'package:personal_ledger/features/transactions/data/transaction_filter_store.dart';
import 'package:personal_ledger/features/transactions/data/transaction_filters.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/presentation/widgets/transaction_filter_sheet.dart';

const _accounts = <Account>[
  Account(
    id: 'acc-cash',
    name: '现金',
    type: 'cash',
    icon: 'wallet',
    color: '#3B82F6',
    initialBalance: 0,
    currentBalance: 0,
    isArchived: false,
    sortOrder: 0,
  ),
  Account(
    id: 'acc-bank',
    name: '工资卡',
    type: 'bank',
    icon: 'credit_card',
    color: '#6366F1',
    initialBalance: 0,
    currentBalance: 0,
    isArchived: true,
    sortOrder: 1,
  ),
];

const _categories = <Category>[
  Category(
    id: 'cat-food',
    name: '餐饮',
    type: CategoryType.expense,
    icon: 'utensils',
    color: '#EF4444',
    isSystem: false,
    sortOrder: 0,
  ),
  Category(
    id: 'cat-salary',
    name: '工资',
    type: CategoryType.income,
    icon: 'wallet',
    color: '#22C55E',
    isSystem: false,
    sortOrder: 1,
  ),
];

const _tags = <TagItem>[TagItem(id: 'tag-travel', name: '旅行')];

const _members = <FamilyMember>[
  FamilyMember(
    id: 'member-1',
    name: '小林',
    relationship: '本人',
    color: '#2563EB',
    isDefault: true,
    isEnabled: true,
  ),
];

class _Harness {
  TransactionFilters? value;
  late _FakeAccountRepository accountRepository;
  late _FakeCategoryRepository categoryRepository;
  late _FakeTagRepository tagRepository;
  var memberLoads = 0;
}

class _FakeAccountRepository implements AccountRepository {
  _FakeAccountRepository(this.accounts);

  final List<Account> accounts;
  var calls = 0;

  @override
  Future<AccountListResult> list({bool includeArchived = true}) async {
    calls += 1;
    return AccountListResult(
      accounts: accounts,
      totalAssets: 0,
      totalLiabilities: 0,
      netAssets: 0,
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => throw UnimplementedError();
}

class _FakeCategoryRepository implements CategoryRepository {
  _FakeCategoryRepository({required this.expense, required this.income});

  final List<Category> expense;
  final List<Category> income;
  var calls = 0;
  bool fail = false;

  @override
  Future<CategoryListResult> list(CategoryType type) async {
    calls += 1;
    if (fail) throw StateError('分类加载失败');
    return CategoryListResult(
      categories: type == CategoryType.expense ? expense : income,
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => throw UnimplementedError();
}

class _FakeTagRepository implements TagRepository {
  _FakeTagRepository(this.tags);

  final List<TagItem> tags;
  var calls = 0;
  bool fail = false;

  @override
  Future<List<TagItem>> list() async {
    calls += 1;
    if (fail) throw StateError('标签加载失败');
    return tags;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => throw UnimplementedError();
}

Future<void> _pumpSheet(
  WidgetTester tester, {
  required TransactionFilters initial,
  required _Harness harness,
  bool nested = false,
  bool failOptions = false,
  Size size = const Size(390, 844),
  double textScale = 1,
  bool dark = false,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  harness.accountRepository = _FakeAccountRepository(_accounts);
  harness.categoryRepository = _FakeCategoryRepository(
    expense: _categories.where((c) => c.type == CategoryType.expense).toList(),
    income: _categories.where((c) => c.type == CategoryType.income).toList(),
  )..fail = failOptions;
  harness.tagRepository = _FakeTagRepository(_tags)..fail = failOptions;

  final page = Builder(
    builder: (context) => Scaffold(
      body: Center(
        child: TextButton(
          onPressed: () async {
            harness.value = await showTransactionFilterSheet(
              context,
              initial: initial,
            );
          },
          child: const Text('open'),
        ),
      ),
    ),
  );
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        accountRepositoryProvider.overrideWithValue(harness.accountRepository),
        categoryRepositoryProvider.overrideWithValue(
          harness.categoryRepository,
        ),
        tagRepositoryProvider.overrideWithValue(harness.tagRepository),
        familyMembersProvider.overrideWith((ref) async {
          harness.memberLoads += 1;
          if (failOptions) throw StateError('成员加载失败');
          return _members;
        }),
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme(),
        darkTheme: AppTheme.darkTheme(),
        themeMode: dark ? ThemeMode.dark : ThemeMode.light,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(textScaler: TextScaler.linear(textScale)),
          child: child!,
        ),
        home: nested
            ? Scaffold(
                body: Navigator(
                  onGenerateRoute: (_) =>
                      MaterialPageRoute<void>(builder: (_) => page),
                ),
                bottomNavigationBar: TextButton(
                  onPressed: () {},
                  child: const Text('底部导航'),
                ),
              )
            : page,
      ),
    ),
  );
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
}

Future<void> _pickOption(
  WidgetTester tester, {
  required String tileKey,
  required String optionKey,
}) async {
  final tile = find.byKey(ValueKey(tileKey));
  await tester.ensureVisible(tile);
  await tester.pumpAndSettle();
  await tester.tap(tile);
  await tester.pumpAndSettle();
  expect(
    find.byKey(const ValueKey('transaction-filter-option-sheet')),
    findsOneWidget,
  );
  final option = find.byKey(ValueKey(optionKey));
  await tester.ensureVisible(option);
  await tester.pumpAndSettle();
  await tester.tap(option);
  await tester.pumpAndSettle();
  expect(
    find.byKey(const ValueKey('transaction-filter-option-sheet')),
    findsNothing,
  );
}

Future<void> _enterAmount(WidgetTester tester, String key, String value) async {
  final field = find.byKey(ValueKey(key));
  await tester.ensureVisible(field);
  await tester.pumpAndSettle();
  await tester.enterText(field, value);
  await tester.pump();
}

Future<void> _tapSheet(WidgetTester tester, String key) async {
  final target = find.byKey(ValueKey(key));
  await tester.ensureVisible(target);
  await tester.pumpAndSettle();
  await tester.tap(target);
  await tester.pumpAndSettle();
}

class _SavedStore extends Fake implements TransactionFilterStore {
  @override
  bool get isCurrent => true;

  @override
  Future<TransactionFilters?> read() async => const TransactionFilters(
    accountId: 'acc-cash',
    categoryId: 'cat-food',
    memberId: 'member-1',
  );
}

void main() {
  testWidgets('筛选书签使用当前账户、分类和成员名称，不查询无关选项', (tester) async {
    final store = _SavedStore();
    final tags = _FakeTagRepository(_tags);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          transactionFilterStoreProvider.overrideWithValue(store),
          accountRepositoryProvider.overrideWithValue(
            _FakeAccountRepository(_accounts),
          ),
          categoryRepositoryProvider.overrideWithValue(
            _FakeCategoryRepository(
              expense: _categories.take(1).toList(),
              income: _categories.skip(1).toList(),
            ),
          ),
          familyMembersProvider.overrideWith((ref) async => _members),
          tagRepositoryProvider.overrideWithValue(tags),
        ],
        child: MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => showSavedTransactionFilters(
                  context,
                  store,
                  const TransactionFilters(),
                ),
                child: const Text('书签'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('书签'));
    await tester.pumpAndSettle();
    for (final label in ['账户 现金', '分类 餐饮', '成员 小林']) {
      expect(find.textContaining(label), findsOneWidget);
    }
    expect(find.textContaining('member-1'), findsNothing);
    expect(tags.calls, 0);
  });

  testWidgets('嵌套导航中筛选覆盖底栏，关闭后底栏才可操作', (tester) async {
    await _pumpSheet(
      tester,
      harness: _Harness(),
      initial: const TransactionFilters(),
      nested: true,
    );
    expect(find.text('底部导航').hitTestable(), findsNothing);
    await _tapSheet(tester, 'transaction-filter-apply');
    expect(find.text('底部导航').hitTestable(), findsOneWidget);
  });

  testWidgets('取消关闭不应用任何条件', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(
        keyword: '午餐',
        type: TransactionType.expense,
        accountId: 'acc-cash',
      ),
    );

    expect(
      find.byKey(const ValueKey('transaction-filter-sheet')),
      findsOneWidget,
    );
    expect(find.text('现金'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('transaction-filter-close')));
    await tester.pumpAndSettle();

    expect(harness.value, isNull);
    expect(
      find.byKey(const ValueKey('transaction-filter-sheet')),
      findsNothing,
    );
  });

  testWidgets('应用组合条件并保留关键词', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(keyword: '午餐'),
    );

    expect(harness.accountRepository.calls, 1);
    expect(harness.categoryRepository.calls, 2);
    expect(harness.tagRepository.calls, 1);
    expect(harness.memberLoads, 1);

    await tester.tap(find.widgetWithText(FilterChip, '支出'));
    await tester.pumpAndSettle();
    await _pickOption(
      tester,
      tileKey: 'transaction-filter-account',
      optionKey: 'transaction-filter-option-acc-cash',
    );
    expect(find.text('现金'), findsOneWidget);
    expect(find.textContaining('工资卡'), findsNothing);

    await _pickOption(
      tester,
      tileKey: 'transaction-filter-category',
      optionKey: 'transaction-filter-option-cat-food',
    );
    await _pickOption(
      tester,
      tileKey: 'transaction-filter-member',
      optionKey: 'transaction-filter-option-member-1',
    );
    await _pickOption(
      tester,
      tileKey: 'transaction-filter-tag',
      optionKey: 'transaction-filter-option-旅行',
    );

    await _tapSheet(tester, 'transaction-filter-this-month');
    await _enterAmount(tester, 'transaction-filter-min-amount', '10.5');
    await _enterAmount(tester, 'transaction-filter-max-amount', '99.99');

    // 打开选择器不会重复发起选项请求。
    expect(harness.categoryRepository.calls, 2);
    expect(harness.tagRepository.calls, 1);

    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    final now = DateTime.now();
    expect(
      harness.value,
      TransactionFilters(
        keyword: '午餐',
        type: TransactionType.expense,
        accountId: 'acc-cash',
        categoryId: 'cat-food',
        memberId: 'member-1',
        tagName: '旅行',
        startDate: DateTime(now.year, now.month),
        endDate: DateTime(now.year, now.month + 1, 0),
        minAmount: 10.5,
        maxAmount: 99.99,
      ),
    );
  });

  testWidgets('统计口径强制收入或支出并关闭系统流水', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(
        type: TransactionType.transfer,
        includeSystem: true,
      ),
    );

    expect(find.text('含系统流水'), findsOneWidget);
    expect(
      tester
          .widget<SwitchListTile>(
            find.byKey(const ValueKey('transaction-filter-include-system')),
          )
          .value,
      isTrue,
    );

    await _tapSheet(tester, 'transaction-filter-scope-statistics');

    expect(find.text('含系统流水'), findsNothing);
    final transferChip = tester.widget<FilterChip>(
      find.descendant(
        of: find.byKey(const ValueKey('transaction-filter-type-transfer')),
        matching: find.byType(FilterChip),
      ),
    );
    expect(transferChip.onSelected, isNull);

    await _tapSheet(tester, 'transaction-filter-scope-ledger');
    expect(find.text('含系统流水'), findsOneWidget);
    expect(
      tester
          .widget<SwitchListTile>(
            find.byKey(const ValueKey('transaction-filter-include-system')),
          )
          .value,
      isFalse,
    );

    await _tapSheet(tester, 'transaction-filter-scope-statistics');
    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    expect(harness.value?.statistics, isTrue);
    expect(harness.value?.includeSystem, isFalse);
    expect(harness.value?.type, TransactionType.expense);
  });

  testWidgets('未归属、未分类与具体成员、分类互斥', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(
        memberId: 'member-1',
        categoryId: 'cat-food',
      ),
    );

    await _pickOption(
      tester,
      tileKey: 'transaction-filter-member',
      optionKey: 'transaction-filter-option-none',
    );
    expect(find.text('未归属'), findsOneWidget);
    await _pickOption(
      tester,
      tileKey: 'transaction-filter-category',
      optionKey: 'transaction-filter-option-none',
    );
    expect(find.text('未分类'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    expect(harness.value?.memberId, isNull);
    expect(harness.value?.unassignedMember, isTrue);
    expect(harness.value?.categoryId, isNull);
    expect(harness.value?.uncategorized, isTrue);
  });

  testWidgets('选择具体成员和分类会清除未归属与未分类', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(
        unassignedMember: true,
        uncategorized: true,
      ),
    );

    await _pickOption(
      tester,
      tileKey: 'transaction-filter-member',
      optionKey: 'transaction-filter-option-member-1',
    );
    await _pickOption(
      tester,
      tileKey: 'transaction-filter-category',
      optionKey: 'transaction-filter-option-cat-food',
    );

    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    expect(harness.value?.memberId, 'member-1');
    expect(harness.value?.unassignedMember, isFalse);
    expect(harness.value?.categoryId, 'cat-food');
    expect(harness.value?.uncategorized, isFalse);
  });

  testWidgets('金额区间不合法时阻止应用', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(keyword: '午餐'),
    );

    await _enterAmount(tester, 'transaction-filter-min-amount', '20');
    await _enterAmount(tester, 'transaction-filter-max-amount', '10');
    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    expect(harness.value, isNull);
    expect(
      find.byKey(const ValueKey('transaction-filter-sheet')),
      findsOneWidget,
    );
    expect(find.text('不能高于最高金额'), findsOneWidget);
    expect(find.text('不能低于最低金额'), findsOneWidget);

    await _enterAmount(tester, 'transaction-filter-max-amount', '30.25');
    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    expect(harness.value?.minAmount, 20);
    expect(harness.value?.maxAmount, 30.25);
  });

  testWidgets('不能提交被服务端忽略的零元上限，零元下限按不限处理', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(),
    );
    await _enterAmount(tester, 'transaction-filter-max-amount', '0.00');
    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();
    expect(harness.value, isNull);
    expect(find.text('最高金额须大于零'), findsOneWidget);
    await _enterAmount(tester, 'transaction-filter-max-amount', '10');
    await _enterAmount(tester, 'transaction-filter-min-amount', '0');
    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();
    expect(harness.value?.minAmount, isNull);
    expect(harness.value?.maxAmount, 10);
  });

  testWidgets('开始日期晚于结束日期时阻止应用', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: TransactionFilters(
        startDate: DateTime(2026, 5, 2),
        endDate: DateTime(2026, 5, 1),
      ),
    );

    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    expect(harness.value, isNull);
    expect(
      find.byKey(const ValueKey('transaction-filter-date-error')),
      findsOneWidget,
    );
    expect(find.text('开始日期不能晚于结束日期'), findsOneWidget);

    await _tapSheet(tester, 'transaction-filter-clear-end-date');

    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    expect(harness.value?.startDate, DateTime(2026, 5, 2));
    expect(harness.value?.endDate, isNull);
  });

  testWidgets('窄屏大字暗色下可滚动完成筛选', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(keyword: '午餐'),
      size: const Size(320, 640),
      textScale: 2,
      dark: true,
    );

    expect(tester.takeException(), isNull);
    expect(
      find.byKey(const ValueKey('transaction-filter-sheet')),
      findsOneWidget,
    );

    await _tapSheet(tester, 'transaction-filter-scope-statistics');
    await _enterAmount(tester, 'transaction-filter-min-amount', '1.05');

    // 模拟键盘弹出：面板收缩，内容改为滚动，底部操作仍可达。
    tester.view.viewInsets = const FakeViewPadding(bottom: 320);
    addTearDown(tester.view.resetViewInsets);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(harness.value?.statistics, isTrue);
    expect(harness.value?.type, TransactionType.expense);
    expect(harness.value?.minAmount, 1.05);
  });

  testWidgets('选项加载失败仍可应用其他条件', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(keyword: '午餐'),
      failOptions: true,
    );

    await tester.tap(find.byKey(const ValueKey('transaction-filter-category')));
    await tester.pumpAndSettle();
    expect(find.text('加载失败'), findsWidgets);
    final retry = find.byKey(const ValueKey('transaction-filter-option-retry'));
    expect(retry, findsOneWidget);

    final callsBeforeRetry = harness.categoryRepository.calls;
    await tester.tap(retry);
    await tester.pumpAndSettle();
    expect(harness.categoryRepository.calls, greaterThan(callsBeforeRetry));
    expect(find.text('加载失败'), findsWidgets);

    // 恢复后重试可在当前面板内拿到选项。
    harness.categoryRepository.fail = false;
    await tester.tap(retry);
    await tester.pumpAndSettle();
    expect(find.text('加载失败'), findsNothing);
    expect(find.text('餐饮'), findsOneWidget);

    await tester.tap(
      find.byKey(const ValueKey('transaction-filter-option-close')),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('transaction-filter-member')));
    await tester.pumpAndSettle();
    expect(find.text('加载失败'), findsWidgets);
    await tester.tap(
      find.byKey(const ValueKey('transaction-filter-option-close')),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    expect(harness.value?.keyword, '午餐');
    expect(harness.value?.count, 1);
  });

  testWidgets('常规窄屏金额上下限保持同一行', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(),
      size: const Size(390, 844),
    );

    expect(
      find.byKey(const ValueKey('transaction-filter-amount-inline')),
      findsOneWidget,
    );
    final minField = tester.getRect(
      find.byKey(const ValueKey('transaction-filter-min-amount')),
    );
    final maxField = tester.getRect(
      find.byKey(const ValueKey('transaction-filter-max-amount')),
    );
    expect(minField.top, moreOrLessEquals(maxField.top, epsilon: 0.5));
    expect(minField.right, lessThan(maxField.left));

    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();
    // 320px 常规字号仍保持同一行，只有更窄或更大字号才换行。
    await _pumpSheet(
      tester,
      harness: _Harness(),
      initial: const TransactionFilters(),
      size: const Size(320, 640),
    );
    expect(
      find.byKey(const ValueKey('transaction-filter-amount-inline')),
      findsOneWidget,
    );
  });

  testWidgets('320px 大字暗色下金额换行、关键词可辨且键盘不挡输入', (tester) async {
    final harness = _Harness();
    await _pumpSheet(
      tester,
      harness: harness,
      initial: const TransactionFilters(keyword: '午餐'),
      size: const Size(320, 640),
      textScale: 2,
      dark: true,
    );
    expect(tester.takeException(), isNull);

    // 关键字在筛选面板里有短摘要，不必回看列表。
    expect(find.text('关键词“午餐”'), findsOneWidget);
    // 极窄或大字时上下限改为两行，输入框不被挤扁。
    expect(
      find.byKey(const ValueKey('transaction-filter-amount-stacked')),
      findsOneWidget,
    );
    final minField = tester.getRect(
      find.byKey(const ValueKey('transaction-filter-min-amount')),
    );
    final maxField = tester.getRect(
      find.byKey(const ValueKey('transaction-filter-max-amount')),
    );
    expect(maxField.top, greaterThan(minField.bottom));

    final minInput = find.byKey(
      const ValueKey('transaction-filter-min-amount'),
    );
    await tester.ensureVisible(minInput);
    await tester.pumpAndSettle();
    await tester.showKeyboard(minInput);
    await tester.pump();
    expect(tester.testTextInput.hasAnyClients, isTrue);
    expect(
      tester
          .widget<TextField>(
            find.byKey(const ValueKey('transaction-filter-min-amount')),
          )
          .textInputAction,
      TextInputAction.next,
    );

    // 模拟键盘弹出后仍能完成两个金额输入并应用。
    tester.view.viewInsets = const FakeViewPadding(bottom: 320);
    addTearDown(tester.view.resetViewInsets);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    await _enterAmount(tester, 'transaction-filter-min-amount', '12');
    await _enterAmount(tester, 'transaction-filter-max-amount', '30');
    await tester.tap(find.byKey(const ValueKey('transaction-filter-apply')));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(harness.value?.minAmount, 12);
    expect(harness.value?.maxAmount, 30);
    expect(harness.value?.keyword, '午餐');
  });
}
