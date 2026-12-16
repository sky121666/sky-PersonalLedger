import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:personal_ledger/core/providers/retry_policy.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:personal_ledger/app/router/app_route_paths.dart';
import 'package:personal_ledger/features/home/data/home_repository.dart';
import 'package:personal_ledger/features/home/presentation/widgets/home_optional_cards.dart';
import 'package:personal_ledger/features/inventory/data/inventory_models.dart';
import 'package:personal_ledger/features/inventory/data/inventory_repository.dart';
import 'package:personal_ledger/features/reminders/data/reminder_repository.dart';
import 'package:personal_ledger/features/statistics/data/statistics_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FailingInventory extends Fake implements InventoryRepository {
  @override
  Future<InventorySnapshot> load() async => throw Exception('读取失败');
}

class _Inventory extends Fake implements InventoryRepository {
  @override
  Future<InventorySnapshot> load() async => InventorySnapshot(
    categories: [],
    items: [
      InventoryItem.fromJson({
        'id': 'milk',
        'name': '牛奶',
        'version': 1,
        'batches': [],
        'need_restock': true,
      }),
    ],
  );
}

class _Transactions extends Fake implements TransactionRepository {
  final queries = <TransactionListQuery>[];

  @override
  Future<TransactionListResult> list(TransactionListQuery query) async {
    queries.add(query);
    return TransactionListResult(
      list: const [],
      total: 0,
      page: 1,
      pageSize: 20,
      summary: const TransactionSummary(income: 0, expense: 0, net: 0),
    );
  }
}

Widget _page(Widget card) => Scaffold(
  body: MediaQuery(
    data: const MediaQueryData(
      size: Size(320, 640),
      textScaler: TextScaler.linear(2),
    ),
    child: SizedBox(
      width: 320,
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: card,
      ),
    ),
  ),
);

Widget _app(Widget card) {
  final router = GoRouter(
    routes: [
      GoRoute(path: '/', builder: (_, _) => _page(card)),
      GoRoute(
        path: '${AppRoutePaths.accountLogs}/:accountId',
        builder: (_, state) => Text('流水 ${state.pathParameters['accountId']}'),
      ),
      GoRoute(
        path: AppRoutePaths.reminders,
        builder: (_, _) => const Text('全部提醒'),
      ),
    ],
  );
  addTearDown(router.dispose);
  return MaterialApp.router(theme: ThemeData.dark(), routerConfig: router);
}

ReminderDashboard _dashboard(List<ReminderItem> items) => ReminderDashboard(
  reminders: items,
  summary: const DebtSummary.empty(),
  accounts: const [],
);

void main() {
  testWidgets('物品读取失败时首页不保留卡片', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(
      ProviderScope(
        retry: manualRetryOnly,
        overrides: [
          inventoryRepositoryProvider.overrideWithValue(_FailingInventory()),
        ],
        child: MaterialApp(
          home: Consumer(
            builder: (context, ref, _) =>
                HomeInventoryCard.visible(ref) ?? const SizedBox.shrink(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(HomeInventoryCard), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('可选物品待办有内容才占行，稍后即隐藏', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(
      ProviderScope(
        retry: manualRetryOnly,
        overrides: [
          inventoryRepositoryProvider.overrideWithValue(_Inventory()),
        ],
        child: MaterialApp(
          home: _page(
            Consumer(
              builder: (context, ref, _) {
                return HomeInventoryCard.visible(ref) ??
                    const SizedBox.shrink();
              },
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('物品待办'), findsOneWidget);
    expect(find.textContaining('牛奶'), findsOneWidget);
    await tester.tap(find.text('稍后'));
    await tester.pumpAndSettle();
    expect(find.byType(HomeInventoryCard), findsNothing);
  });

  const trend = TrendResponse(
    items: [
      TrendItem(date: '2024-03-01', income: 800, expense: 0, balance: 800),
      TrendItem(date: '2024-02-29', income: 20, expense: 7, balance: 13),
      TrendItem(date: '2024-02-02', income: 0, expense: 0, balance: 0),
    ],
    totalIncome: 820,
    totalExpense: 7,
  );
  testWidgets('闰月按周一开始，按完整日期匹配并打开当天收支选择', (tester) async {
    final repo = _Transactions();
    await tester.pumpWidget(
      ProviderScope(
        retry: manualRetryOnly,
        overrides: [transactionRepositoryProvider.overrideWithValue(repo)],
        child: _app(const HomeCalendarCard(trend: trend, month: '2024-02')),
      ),
    );
    double x(String text) => tester.getCenter(find.text(text)).dx;
    expect(x('1'), closeTo(x('四'), 0.1));
    expect(x('5'), closeTo(x('一'), 0.1));
    expect(x('29'), closeTo(x('四'), 0.1));
    expect(find.text('30'), findsNothing);
    expect(find.byIcon(Icons.add), findsOneWidget);
    expect(find.byIcon(Icons.remove), findsOneWidget);
    await tester.tap(find.text('2'));
    await tester.pumpAndSettle();
    expect(find.byType(BottomSheet), findsNothing);
    await tester.ensureVisible(find.text('29'));
    await tester.tap(find.text('29'));
    await tester.pumpAndSettle();
    expect(find.text('2024-02-29'), findsOneWidget);
    expect(find.textContaining('¥20.00'), findsOneWidget);
    expect(find.textContaining('¥7.00'), findsOneWidget);
    expect(repo.queries, isEmpty);
    await tester.tap(find.byKey(const ValueKey('cashflow-expense')));
    await tester.pumpAndSettle();
    final query = repo.queries.single;
    expect(query.type, TransactionType.expense);
    expect(query.startDate, DateTime(2024, 2, 29));
    expect(query.endDate, DateTime(2024, 2, 29));
    expect(query.statistics, isTrue);
    expect(find.byTooltip('返回首页'), findsOneWidget);
  });

  testWidgets('平年二月和跨年六行月份没有邻月日格', (tester) async {
    for (final month in ['2025-02', '2024-12']) {
      await tester.pumpWidget(
        MaterialApp(
          home: _page(HomeCalendarCard(trend: trend, month: month)),
        ),
      );
      expect(
        find.text('29'),
        month == '2025-02' ? findsNothing : findsOneWidget,
      );
      expect(find.byIcon(Icons.add), findsNothing);
    }
    expect(
      tester.getCenter(find.text('31')).dx,
      closeTo(tester.getCenter(find.text('二')).dx, .1),
    );
    expect(
      tester.getCenter(find.text('31')).dy,
      greaterThan(tester.getCenter(find.text('29')).dy),
    );
  });

  final accounts = AccountListResponse.fromJson({
    'list': [
      {'id': 'a', 'name': '其他账户'},
      {'id': 'b', 'name': '旅行账户', 'current_balance': -12345678.9},
      {'id': 'c', 'name': '归档账户', 'is_archived': true},
    ],
  });
  testWidgets('只显示指定账户并进入对应流水', (tester) async {
    await tester.pumpWidget(
      _app(HomeAccountCard(accounts: accounts, accountId: 'b')),
    );
    expect(find.text('-¥12,345,678.90'), findsOneWidget);
    await tester.tap(find.text('旅行账户'));
    await tester.pumpAndSettle();
    expect(find.text('流水 b'), findsOneWidget);
  });

  testWidgets('未选择、归档或失效时不回退到账户列表首项', (tester) async {
    for (final id in [null, 'c', 'missing']) {
      await tester.pumpWidget(
        MaterialApp(
          home: _page(HomeAccountCard(accounts: accounts, accountId: id)),
        ),
      );
      expect(find.textContaining('选择'), findsOneWidget);
      expect(find.textContaining('¥'), findsNothing);
      expect(find.byType(InkWell), findsNothing);
    }
  });

  testWidgets('提醒独立加载、失败重试后显示空态，可打开全部提醒', (tester) async {
    final first = Completer<ReminderDashboard>();
    var calls = 0;
    await tester.pumpWidget(
      ProviderScope(
        retry: manualRetryOnly,
        overrides: [
          reminderDashboardProvider.overrideWith(
            (ref) async => ++calls == 1 ? first.future : _dashboard([]),
          ),
        ],
        child: _app(const HomeRemindersCard()),
      ),
    );
    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    first.completeError(Exception('offline'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();
    expect(calls, 2);
    expect(find.text('暂无还款提醒'), findsOneWidget);
    await tester.tap(find.text('还款提醒'));
    await tester.pumpAndSettle();
    expect(find.text('全部提醒'), findsOneWidget);
  });

  testWidgets('提醒只显示进行中的真实条目，今天优先', (tester) async {
    final today = DateTime.now().day;
    final data = _dashboard([
      ReminderItem.fromJson({'name': '下期', 'payment_day': today % 28 + 1}),
      ReminderItem.fromJson({'name': '暂停', 'is_enabled': false}),
      ReminderItem.fromJson({'name': '已结清', 'paid_off_at': '2024-02-29'}),
      ReminderItem.fromJson({
        'name': '本期',
        'payment_day': today,
        'amount': 345.6,
      }),
    ]);
    await tester.pumpWidget(
      ProviderScope(
        retry: manualRetryOnly,
        overrides: [
          reminderDashboardProvider.overrideWith((ref) async => data),
        ],
        child: _app(const HomeRemindersCard()),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('暂停'), findsNothing);
    expect(find.text('已结清'), findsNothing);
    expect(find.text('今天还款'), findsOneWidget);
    expect(find.text('¥345.60'), findsOneWidget);
    expect(
      tester.getTopLeft(find.text('本期')).dy,
      lessThan(tester.getTopLeft(find.text('下期')).dy),
    );
  });
}
