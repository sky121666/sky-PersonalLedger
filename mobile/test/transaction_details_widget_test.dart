import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:personal_ledger/app/router/app_route_paths.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/app/theme/theme_mode_controller.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';
import 'package:personal_ledger/features/transactions/presentation/quick_transaction_page.dart';
import 'package:personal_ledger/features/transactions/presentation/transaction_details_page.dart';

void main() {
  group('TransactionDetailsPage', () {
    for (final spending in [20.0, 0.0, null]) {
      testWidgets('普通明细保留实际付款，另标消费贡献：$spending', (tester) async {
        final repository = _FakeTransactionRepository(
          items: [
            _transaction(
              amount: 1020,
              source: 'reminder',
              reminderId: 'r1',
              spendingPolicyVersion: 1,
              spendingAmount: spending,
            ),
          ],
        );
        await _pumpPage(tester, repository);
        expect(find.text('-¥1,020.00'), findsOneWidget);
        expect(
          find.text(
            '实际付款 ¥1,020.00 · 计入消费 ${spending == null
                ? '待确认'
                : spending == 0
                ? '¥0.00'
                : '¥20.00'}',
          ),
          findsOneWidget,
        );
      });
    }

    testWidgets('展示交易列表并可进入编辑页', (tester) async {
      final repository = _FakeTransactionRepository();
      await _pumpPage(tester, repository);

      expect(find.text('明细'), findsOneWidget);
      expect(find.text('交易明细总览'), findsNothing);
      expect(find.text('流水信号带'), findsNothing);
      expect(find.text('交易洞察轨道'), findsNothing);
      expect(find.text('流水构成矩阵'), findsNothing);
      expect(find.text('筛选'), findsNothing);
      expect(
        find.byKey(const ValueKey('transaction-filter-workbench')),
        findsOneWidget,
      );
      expect(
        tester
            .widget<TextField>(find.byKey(const ValueKey('transaction-search')))
            .decoration
            ?.hintText,
        '搜索明细',
      );
      expect(
        find.byKey(const ValueKey('transaction-filter-toggle')),
        findsOneWidget,
      );
      expect(find.widgetWithText(FilterChip, '全部'), findsNothing);
      expect(find.widgetWithText(FilterChip, '支出'), findsNothing);
      expect(find.text('餐饮'), findsAtLeastNWidgets(1));
      expect(find.textContaining('现金'), findsAtLeastNWidgets(1));
      expect(find.textContaining('2026-05-18 12:00'), findsAtLeastNWidgets(1));
      expect(find.text('分类'), findsNothing);
      expect(find.text('账户'), findsNothing);
      expect(find.text('入账'), findsNothing);
      expect(find.text('全部类型'), findsNothing);
      expect(find.text('全部账户'), findsNothing);
      expect(
        find.byKey(const ValueKey('transaction-amount-transaction-1')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('transaction-more-menu-transaction-1')),
        findsOneWidget,
      );
      expect(
        find.ancestor(
          of: find.byKey(const ValueKey('transaction-item-transaction-1')),
          matching: find.byType(Semantics),
        ),
        findsWidgets,
      );
      await tester.tap(
        find.byKey(const ValueKey('transaction-more-menu-transaction-1')),
      );
      await tester.pumpAndSettle();
      await _tapTransactionMenuAction(
        tester,
        transactionId: 'transaction-1',
        actionLabel: _toggleActionLabel(isTransactionExpanded: false),
        actionSuffix: 'toggle',
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('午餐'), findsOneWidget);

      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('transaction-item-transaction-1')),
        320,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('transaction-amount-transaction-1')),
        findsOneWidget,
      );
      await tester.tap(
        find.byKey(const ValueKey('transaction-item-transaction-1')),
      );
      await tester.pumpAndSettle();

      expect(find.byType(QuickTransactionPage), findsOneWidget);
      expect(find.byType(Hero), findsWidgets);
      expect(find.text('编辑交易'), findsOneWidget);
      expect(find.textContaining('午餐'), findsWidgets);
    });

    testWidgets('删除交易前需要确认并刷新列表', (tester) async {
      final repository = _FakeTransactionRepository();
      await _pumpPage(tester, repository);

      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('transaction-item-transaction-1')),
        320,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const ValueKey('transaction-more-menu-transaction-1')),
      );
      await tester.pumpAndSettle();
      await _tapTransactionMenuAction(
        tester,
        actionLabel: '删除',
        actionSuffix: 'delete',
        transactionId: 'transaction-1',
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('删除「餐饮」？'), findsOneWidget);
      expect(find.textContaining('余额将同步调整'), findsNothing);
      expect(find.textContaining('账户余额会自动调整'), findsNothing);
      expect(find.textContaining('同步回滚'), findsNothing);
      await tester.tap(find.widgetWithText(FilledButton, '删除'));
      await tester.pumpAndSettle();

      expect(repository.deleteCalls, ['transaction-1']);
      expect(find.text('餐饮'), findsNothing);
      expect(find.text('交易已删除'), findsOneWidget);
      expect(repository.listQueries.length, greaterThanOrEqualTo(2));
    });

    testWidgets('删除确认展示详情金额且只提交该确认版本', (tester) async {
      final repository = _FakeTransactionRepository();
      repository.details['transaction-1'] = _transaction(
        amount: 100,
        editVersion: 'confirmed-100',
      );
      await _pumpPage(tester, repository);
      await tester.tap(
        find.byKey(const ValueKey('transaction-more-menu-transaction-1')),
      );
      await tester.pumpAndSettle();
      await _tapTransactionMenuAction(
        tester,
        transactionId: 'transaction-1',
        actionLabel: '删除',
        actionSuffix: 'delete',
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('¥100.00'), findsOneWidget);
      repository.details['transaction-1'] = _transaction(
        amount: 200,
        editVersion: 'changed-200',
      );
      await tester.tap(find.widgetWithText(FilledButton, '删除'));
      await tester.pumpAndSettle();
      expect(repository.deleteRevisions, {'transaction-1': 'confirmed-100'});
      expect(repository.detailCalls, ['transaction-1']);
    });

    testWidgets('批删冲突保留选择并引导刷新重确认', (tester) async {
      final repository =
          _FakeTransactionRepository(
              items: [
                _transaction(id: 'transaction-1'),
                _transaction(id: 'transaction-2'),
              ],
            )
            ..deleteFailure = const ApiException(
              message: '交易已变化，本次未删除任何记录',
              code: 40914,
              statusCode: 409,
            );
      await _pumpPage(tester, repository);
      await tester.longPress(
        find.byKey(const ValueKey('transaction-item-transaction-1')),
      );
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const ValueKey('transaction-select-transaction-2')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('transaction-batch-delete')));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, '删除'));
      await tester.pumpAndSettle();
      expect(repository.batchDeleteRevisions, [
        {
          'transaction-1': 'revision-transaction-1',
          'transaction-2': 'revision-transaction-2',
        },
      ]);
      expect(find.text('已选择 2 笔'), findsOneWidget);
      expect(find.textContaining('重新确认'), findsOneWidget);
      expect(repository.items, hasLength(2));
      await tester.tap(find.text('刷新核对'));
      await tester.pumpAndSettle();
      expect(repository.batchDeleteCalls, hasLength(1));
      expect(find.text('已选择 2 笔'), findsOneWidget);
    });

    testWidgets('管理型交易可查看和删除但不提供普通编辑入口', (tester) async {
      final repository = _FakeTransactionRepository(
        items: [
          _transaction(
            id: 'managed-transaction',
            remark: '提醒自动入账',
            source: 'reminder',
          ),
        ],
      );
      await _pumpPage(tester, repository);

      await tester.tap(
        find.byKey(const ValueKey('transaction-item-managed-transaction')),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('编辑 managed-transaction'), findsNothing);
      expect(find.text('提醒自动入账'), findsOneWidget);

      await tester.tap(
        find.byKey(const ValueKey('transaction-more-menu-managed-transaction')),
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(
          const ValueKey('transaction-action-edit-managed-transaction'),
        ),
        findsNothing,
      );
      expect(
        find.byKey(
          const ValueKey('transaction-action-delete-managed-transaction'),
        ),
        findsOneWidget,
      );

      await _tapTransactionMenuAction(
        tester,
        transactionId: 'managed-transaction',
        actionLabel: '删除',
        actionSuffix: 'delete',
      );
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, '删除'));
      await tester.pumpAndSettle();

      expect(repository.deleteCalls, ['managed-transaction']);
      expect(
        find.byKey(const ValueKey('transaction-item-managed-transaction')),
        findsNothing,
      );
    });

    testWidgets('可以选择多笔交易并批量删除', (tester) async {
      final repository = _FakeTransactionRepository(
        items: [
          _transaction(id: 'transaction-1', remark: '午餐'),
          _transaction(id: 'transaction-2', remark: '晚餐'),
        ],
      );
      await _pumpPage(tester, repository);

      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('transaction-item-transaction-1')),
        320,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.pumpAndSettle();
      await tester.longPress(
        find.byKey(const ValueKey('transaction-item-transaction-1')),
      );
      await tester.pumpAndSettle();
      final transactionSelectSemantics = tester.widget<Semantics>(
        find.byKey(
          const ValueKey('transaction-select-semantics-transaction-1'),
        ),
      );
      expect(transactionSelectSemantics.properties.label, '选择交易 餐饮');
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('transaction-select-transaction-2')),
        260,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.tap(
        find.byKey(const ValueKey('transaction-select-transaction-2')),
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('transaction-clear-selection')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('transaction-select-all-current-page')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('transaction-batch-delete')),
        findsOneWidget,
      );
      await tester.tap(find.byKey(const ValueKey('transaction-batch-delete')));
      await tester.pumpAndSettle();
      expect(find.textContaining('删除 2 笔交易？'), findsOneWidget);
      expect(find.textContaining('余额将同步调整'), findsNothing);
      expect(find.textContaining('账户余额会自动调整'), findsNothing);
      expect(find.textContaining('同步回滚'), findsNothing);
      await tester.tap(find.widgetWithText(FilledButton, '删除'));
      await tester.pumpAndSettle();

      expect(repository.batchDeleteCalls, [
        ['transaction-1', 'transaction-2'],
      ]);
      expect(find.text('餐饮'), findsNothing);
      expect(find.textContaining('已删 2 笔'), findsOneWidget);
    });

    testWidgets('搜索和筛选会按条件刷新交易列表', (tester) async {
      final repository = _FakeTransactionRepository();
      await _pumpPage(tester, repository);
      expect(repository.listAccountsCalls, 1);

      await tester.enterText(
        find.byKey(const ValueKey('transaction-search')),
        '午餐',
      );
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pumpAndSettle();

      expect(repository.listQueries.last.keyword, '午餐');

      await tester.tap(find.byKey(const ValueKey('transaction-filter-toggle')));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilterChip, '支出'));
      await tester.pumpAndSettle();

      expect(repository.listQueries.last.type, TransactionType.expense);
      expect(find.text('2 项筛选 · 1/1'), findsOneWidget);
      expect(find.text('筛选构成'), findsNothing);
      expect(
        find.byKey(const ValueKey('transaction-filter-summary-clear')),
        findsOneWidget,
      );
      expect(find.text('支出'), findsOneWidget);
      expect(repository.listAccountsCalls, 1);
    });

    testWidgets('清空筛选会重置搜索和类型条件', (tester) async {
      final repository = _FakeTransactionRepository();
      await _pumpPage(tester, repository);

      await tester.enterText(
        find.byKey(const ValueKey('transaction-search')),
        '午餐',
      );
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('transaction-filter-toggle')));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilterChip, '支出'));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('transaction-filter-clear')));
      await tester.pumpAndSettle();

      final field = tester.widget<TextField>(
        find.byKey(const ValueKey('transaction-search')),
      );
      expect(field.controller?.text, isEmpty);
      expect(repository.listQueries.last.keyword, isEmpty);
      expect(repository.listQueries.last.type, isNull);
      expect(
        tester
            .widget<TextField>(find.byKey(const ValueKey('transaction-search')))
            .decoration
            ?.hintText,
        '搜索明细',
      );
    });

    testWidgets('滚动到底部时加载下一页交易', (tester) async {
      final repository = _FakeTransactionRepository(
        items: List.generate(
          25,
          (index) => _transaction(
            id: 'transaction-${index + 1}',
            remark: '流水 ${index + 1}',
          ),
        ),
      );
      await _pumpPage(tester, repository);

      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('transaction-item-transaction-20')),
        420,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.drag(find.byType(ListView), const Offset(0, -900));
      await tester.pumpAndSettle();

      expect(
        repository.listQueries.map((query) => query.page),
        containsAllInOrder([1, 2]),
      );
    });

    testWidgets('没有交易时展示空状态并可进入记账页', (tester) async {
      final repository = _FakeTransactionRepository(items: const []);
      await _pumpPage(tester, repository);

      expect(find.text('还没有明细'), findsOneWidget);
      expect(find.text('添加明细'), findsOneWidget);
      expect(find.text('右上角添加'), findsNothing);
      expect(find.text('右下角添加'), findsNothing);
      expect(find.text('还没有明细，先创建一笔交易'), findsNothing);
      expect(find.byKey(const ValueKey('transaction-add')), findsOneWidget);
      expect(find.text('暂无交易明细'), findsNothing);
      expect(find.text('还没有交易记录。'), findsNothing);
      expect(find.widgetWithText(FilledButton, '去记一笔'), findsNothing);

      await tester.tap(find.byKey(const ValueKey('transaction-add')));
      await tester.pumpAndSettle();
      expect(find.byType(QuickTransactionPage), findsOneWidget);
      expect(find.text('记一笔'), findsWidgets);
    });

    testWidgets('筛选无结果时展示匹配空状态', (tester) async {
      final repository = _FakeTransactionRepository();
      await _pumpPage(tester, repository);

      await tester.enterText(
        find.byKey(const ValueKey('transaction-search')),
        '晚餐',
      );
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pumpAndSettle();

      expect(find.text('没有匹配结果'), findsOneWidget);
      expect(find.text('清空筛选后查看全部'), findsOneWidget);
      expect(find.text('没有匹配的交易'), findsNothing);
      expect(find.text('调整筛选条件后再试。'), findsNothing);
    });

    testWidgets('初始加载失败时展示错误并可重试', (tester) async {
      final repository = _FakeTransactionRepository(failingListRequests: 1);
      await _pumpPage(tester, repository);

      expect(find.text('出错了'), findsOneWidget);
      expect(find.text('交易加载失败'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilledButton, '重试'));
      await tester.pumpAndSettle();

      expect(find.text('餐饮'), findsAtLeastNWidgets(1));
      expect(repository.listQueries.length, 2);
    });

    testWidgets('交易列表跟随主题色模板', (tester) async {
      final repository = _FakeTransactionRepository(
        items: [_transaction(type: TransactionType.income)],
      );
      await _pumpPage(tester, repository, palette: AppThemePalette.graphite);

      final amountText = tester.widget<Text>(
        find.byKey(const ValueKey('transaction-amount-transaction-1')),
      );
      expect(amountText.style?.color, AppThemePalette.graphite.incomeColor);
    });

    testWidgets('交易明细核心区域保持清晰列表层级', (tester) async {
      final repository = _FakeTransactionRepository(
        items: [
          _transaction(id: 'transaction-1', remark: '午餐'),
          _transaction(id: 'transaction-2', remark: '晚餐'),
        ],
      );
      await _pumpPage(tester, repository);

      expect(find.text('明细'), findsOneWidget);
      expect(find.text('餐饮'), findsAtLeastNWidgets(2));
      expect(
        find.byKey(const ValueKey('transaction-more-menu-transaction-1')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('transaction-item-transaction-1')),
        findsOneWidget,
      );
      final firstClip = tester.widget<ClipRRect>(
        find.byKey(const ValueKey('transaction-group-clip-transaction-1')),
      );
      final lastClip = tester.widget<ClipRRect>(
        find.byKey(const ValueKey('transaction-group-clip-transaction-2')),
      );
      expect(
        firstClip.borderRadius,
        const BorderRadius.vertical(
          top: Radius.circular(AppTheme.surfaceRadius),
        ),
      );
      expect(
        lastClip.borderRadius,
        const BorderRadius.vertical(
          bottom: Radius.circular(AppTheme.surfaceRadius),
        ),
      );
      expect(
        find.descendant(
          of: find.byKey(const ValueKey('transaction-item-transaction-1')),
          matching: find.byType(Divider),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(const ValueKey('transaction-item-transaction-2')),
          matching: find.byType(Divider),
        ),
        findsNothing,
      );
      await tester.tap(
        find.byKey(const ValueKey('transaction-more-menu-transaction-1')),
      );
      await tester.pumpAndSettle();
      await _tapTransactionMenuAction(
        tester,
        transactionId: 'transaction-1',
        actionLabel: _toggleActionLabel(isTransactionExpanded: false),
        actionSuffix: 'toggle',
      );
      await tester.pumpAndSettle();
      expect(find.text('午餐'), findsOneWidget);
    });
  });
}

Future<void> _pumpPage(
  WidgetTester tester,
  _FakeTransactionRepository repository, {
  AppThemePalette palette = AppThemePalette.teal,
}) async {
  tester.view.physicalSize = const Size(1200, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  late final GoRouter router;
  router = GoRouter(
    initialLocation: AppRoutePaths.transactions,
    routes: [
      GoRoute(
        path: AppRoutePaths.transactions,
        builder: (context, state) => const TransactionDetailsPage(),
      ),
      GoRoute(
        path: AppRoutePaths.quickTransaction,
        builder: (context, state) {
          final transaction = state.extra as TransactionItem?;
          final header = transaction == null
              ? '编辑 new'
              : '编辑 ${transaction.id}';
          final subtitle = transaction?.remark.trim();
          return Scaffold(
            appBar: AppBar(title: const Text('编辑页')),
            body: Text(
              subtitle == null || subtitle.isEmpty
                  ? header
                  : '$header $subtitle',
            ),
          );
        },
      ),
    ],
  );

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        transactionRepositoryProvider.overrideWithValue(repository),
        themeControllerProvider.overrideWith(
          (ref) => _FixedThemeController(palette),
        ),
      ],
      child: MaterialApp.router(
        theme: AppTheme.lightTheme(palette),
        darkTheme: AppTheme.darkTheme(palette),
        routerConfig: router,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

class _FixedThemeController extends ThemeController {
  _FixedThemeController(AppThemePalette palette) {
    state = AppThemeSettings(palette: palette);
  }

  @override
  Future<void> load() async {}

  @override
  Future<void> setPalette(AppThemePalette palette) async {
    state = state.copyWith(palette: palette);
  }
}

String _toggleActionLabel({required bool isTransactionExpanded}) =>
    isTransactionExpanded ? '收起' : '详情';

Future<void> _tapTransactionMenuAction(
  WidgetTester tester, {
  required String transactionId,
  required String actionLabel,
  String? actionSuffix,
}) async {
  Finder finder = actionSuffix == null
      ? find.text(actionLabel)
      : find.byKey(ValueKey('transaction-action-$actionSuffix-$transactionId'));
  if (!tester.any(finder)) {
    finder = find.text(actionLabel);
  }
  await tester.tap(finder);
}

class _FakeTransactionRepository implements TransactionRepository {
  _FakeTransactionRepository({
    List<TransactionItem>? items,
    this.failingListRequests = 0,
  }) : items = items ?? [_transaction()];

  var items = <TransactionItem>[];
  var failingListRequests = 0;

  final List<TransactionListQuery> listQueries = [];
  final List<String> deleteCalls = [];
  final List<List<String>> batchDeleteCalls = [];
  final Map<String, TransactionItem> details = {};
  final List<String> detailCalls = [];
  final Map<String, String?> deleteRevisions = {};
  final List<Map<String, String>?> batchDeleteRevisions = [];
  ApiException? deleteFailure;
  int listAccountsCalls = 0;

  @override
  Future<void> batchDelete(
    List<String> ids, {
    Map<String, String>? expectedRevisions,
  }) async {
    batchDeleteCalls.add(ids);
    batchDeleteRevisions.add(expectedRevisions);
    if (deleteFailure != null) throw deleteFailure!;
    items = items.where((item) => !ids.contains(item.id)).toList();
  }

  @override
  Future<TransactionItem> create(TransactionFormData formData) {
    throw UnimplementedError();
  }

  @override
  Future<void> delete(String id, {String? expectedRevision}) async {
    deleteCalls.add(id);
    deleteRevisions[id] = expectedRevision;
    if (deleteFailure != null) throw deleteFailure!;
    items = items.where((item) => item.id != id).toList();
  }

  @override
  Future<TransactionItem> getById(String id) async {
    detailCalls.add(id);
    return details[id] ?? items.firstWhere((item) => item.id == id);
  }

  @override
  Future<TransactionListResult> list(TransactionListQuery query) async {
    listQueries.add(query);
    if (failingListRequests > 0) {
      failingListRequests -= 1;
      throw StateError('加载交易失败');
    }
    var filtered = items;
    if (query.keyword != null && query.keyword!.trim().isNotEmpty) {
      filtered = filtered
          .where((item) => item.remark.contains(query.keyword!.trim()))
          .toList();
    }
    if (query.type != null) {
      filtered = filtered.where((item) => item.type == query.type).toList();
    }
    final start = (query.page - 1) * query.pageSize;
    final pageItems = start >= filtered.length
        ? const <TransactionItem>[]
        : filtered.skip(start).take(query.pageSize).toList();
    return TransactionListResult(
      list: pageItems,
      total: filtered.length,
      page: query.page,
      pageSize: query.pageSize,
    );
  }

  @override
  Future<List<LedgerAccount>> listAccounts() async {
    listAccountsCalls += 1;
    return const [LedgerAccount(id: 'account-1', name: '现金', type: 'cash')];
  }

  @override
  Future<List<LedgerCategory>> listCategories({String? type}) async {
    return const [
      LedgerCategory(id: 'category-food', name: '餐饮', type: 'expense'),
    ];
  }

  @override
  Future<List<LedgerTag>> listTags() async {
    return const [];
  }

  @override
  Future<TransactionItem> update(String id, TransactionFormData formData) {
    throw UnimplementedError();
  }

  @override
  Future<TransactionItem> updateAttachments(
    String id,
    String images, {
    required String expectedRevision,
  }) {
    throw UnimplementedError();
  }
}

TransactionItem _transaction({
  String id = 'transaction-1',
  String remark = '午餐',
  TransactionType type = TransactionType.expense,
  String source = 'manual',
  String? lendingId,
  String? reminderId,
  double amount = 32.5,
  String? editVersion,
  int spendingPolicyVersion = 0,
  double? spendingAmount,
}) {
  return TransactionItem(
    id: id,
    type: type,
    amount: amount,
    editVersion: editVersion ?? 'revision-$id',
    accountId: 'account-1',
    categoryId: 'category-food',
    transactionDate: DateTime(2026, 5, 18, 12),
    remark: remark,
    source: source,
    lendingId: lendingId,
    reminderId: reminderId,
    category: const LedgerCategory(
      id: 'category-food',
      name: '餐饮',
      type: 'expense',
    ),
    account: const LedgerAccount(id: 'account-1', name: '现金', type: 'cash'),
    tags: const ['日常'],
    spendingPolicyVersion: spendingPolicyVersion,
    spendingAmount: spendingAmount,
  );
}
