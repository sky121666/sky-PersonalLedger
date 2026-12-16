import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/home/data/home_layout.dart';
import 'package:personal_ledger/features/home/data/home_preset.dart';
import 'package:personal_ledger/features/home/presentation/home_page.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _server = 'srv-a';
const _owner = 12;

class LayoutApi extends Fake implements ApiClient {
  LayoutApi(this.preset);
  String? preset;
  final calls = <String>[];
  final writes = <Object?>[];
  List<Map<String, dynamic>> accounts = [];
  final today = DateTime(2026, 12, 15);

  static const names = ['居住', '餐饮', '购物', '交通'];
  static const spent = [1850.0, 1293.60, 860.0, 470.0];
  static const limits = [2500.0, 1500.0, 2200.0, 1800.0];
  static const icons = ['house', 'utensils', 'shopping-bag', 'bus'];

  int get remainingDays =>
      DateTime(today.year, today.month + 1, 0).day - today.day + 1;

  Map<String, dynamic> category(int i) => {
    'id': 'c$i',
    'category_id': 'c$i',
    'name': names[i],
    'category_name': names[i],
    'icon': icons[i],
    'color': ['#136ACA', '#805AD5', '#BD5274', '#A56A2A'][i],
    'type': 'expense',
    'count': [1, 7, 3, 4][i],
    'amount': spent[i],
  };

  @override
  Future<T?> get<T>(
    String path, {
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    calls.add(path);
    final result = switch (path) {
      '/auth/profile' => <String, dynamic>{
        'id': _owner,
        if (preset != null) 'home_preset': preset,
      },
      '/accounts' => <String, dynamic>{'list': accounts},
      '/family/summary' => <String, dynamic>{'members': []},
      '/statistics/overview' => <String, dynamic>{
        'income': 12800,
        'expense': 4473.6,
        'balance': 8326.40,
        'transaction_count': 16,
      },
      '/statistics/categories' => <String, dynamic>{
        'total': 4473.6,
        'items': List.generate(4, category),
      },
      '/statistics/trend' => <String, dynamic>{
        'items': [
          for (int i = 0; i < 7; i++)
            {
              'date': DateTime(
                2026,
                12,
                15 - i,
              ).toIso8601String().substring(0, 10),
              'expense': [38.6, 107.0, 265.0, 679.0, 67.0, 252.0, 458.0][i],
            },
        ],
      },
      '/budgets/summary' => <String, dynamic>{
        'total_amount': 8000,
        'total_spent': 4473.6,
        'percentage': 55.92,
        'daily_available': (352640 / remainingDays).round() / 100,
        'days_remaining': remainingDays,
        'scope_basis': 'recorded',
      },
      '/budgets' => <String, dynamic>{
        'category_budgets': [
          for (int i = 0; i < 4; i++)
            {
              ...category(i),
              'spent': spent[i],
              'amount': limits[i],
              'remaining': limits[i] - spent[i],
              'percentage': 100 * spent[i] / limits[i],
              'scope_basis': 'recorded',
              'alert_threshold': 80,
            },
        ],
      },
      '/transactions' => <String, dynamic>{
        'total': 3,
        'page': 1,
        'page_size': 20,
        'list': [
          for (final (i, cat) in [1, 3, 2].indexed)
            {
              'id': 't$i',
              'account_id': 'a',
              'category_id': 'c$cat',
              'category': category(cat),
              'type': 'expense',
              'transaction_date': DateTime(2026, 12, 15 - i).toIso8601String(),
              'amount': [32.60, 6.0, 86.0][i],
              'remark': ['午餐', '地铁', '生活用品'][i],
            },
        ],
      },
      _ => throw StateError(path),
    };
    return fromJsonT!(result);
  }

  @override
  Future<T?> put<T>(
    String path, {
    Object? data,
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    calls.add(path);
    writes.add(data);
    preset = (data as Map)['home_preset'] as String;
    return fromJsonT!(<String, dynamic>{
      'id': _owner,
      if (preset != null) 'home_preset': preset,
    });
  }
}

Future<void> showHome(
  WidgetTester tester,
  LayoutApi api, {
  String server = _server,
}) async {
  tester.view.physicalSize = const Size(390, 1200);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.view.resetPhysicalSize);
  await tester.pumpWidget(
    ProviderScope(
      key: UniqueKey(),
      overrides: [
        ledgerApiClientProvider.overrideWithValue(api),
        homeLayoutStoreProvider.overrideWithValue(
          HomeLayoutStore(serverKey: () async => server),
        ),
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme(),
        home: HomePage(clock: () => api.today),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> openPicker(WidgetTester tester) async {
  await tester.tap(find.byKey(const ValueKey('home-preset-picker')));
  await tester.pumpAndSettle();
}

Future<void> closePicker(WidgetTester tester) async {
  await tester.tap(find.byTooltip('关闭'));
  await tester.pumpAndSettle();
}

Future<void> tapKey(WidgetTester tester, String key) async {
  await tester.tap(find.byKey(ValueKey(key)));
  await tester.pumpAndSettle();
}

double topOf(WidgetTester tester, Finder finder) =>
    tester.getTopLeft(finder).dy;

String? storedLayout(String server, HomePreset preset) {
  final key = HomeLayoutStore.keyFor(
    server: server,
    owner: _owner,
    preset: preset,
  );
  return _cachedPreferences?.getString(key);
}

SharedPreferences? _cachedPreferences;

Future<void> cachePreferences() async {
  _cachedPreferences = await SharedPreferences.getInstance();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    await cachePreferences();
  });

  testWidgets('面板里隐藏、恢复月度卡片并写进本机', (tester) async {
    final api = LayoutApi('overview');
    await showHome(tester, api);
    expect(find.text('支出去向'), findsOneWidget);

    await openPicker(tester);
    expect(find.text('首页卡片'), findsOneWidget);
    await tapKey(tester, 'home-layout-toggle-spending');
    await closePicker(tester);
    expect(find.text('支出去向'), findsNothing);
    await cachePreferences();
    final saved = jsonDecode(storedLayout(_server, HomePreset.overview)!);
    expect(saved['hidden'], ['spending']);

    await openPicker(tester);
    await tapKey(tester, 'home-layout-toggle-spending');
    await closePicker(tester);
    expect(find.text('支出去向'), findsOneWidget);
    expect(api.writes, isEmpty);
  });

  testWidgets('上下移动立即改变首页顺序并在重开后保留', (tester) async {
    await showHome(tester, LayoutApi('overview'));
    final spending = find.byKey(const ValueKey('home-spending-breakdown-card'));
    final budget = find.byKey(const ValueKey('home-budget-summary-card'));
    expect(topOf(tester, budget), lessThan(topOf(tester, spending)));

    await openPicker(tester);
    await tapKey(tester, 'home-layout-up-spending');
    await closePicker(tester);
    expect(topOf(tester, spending), lessThan(topOf(tester, budget)));

    await showHome(tester, LayoutApi('overview'));
    expect(topOf(tester, spending), lessThan(topOf(tester, budget)));
  });

  testWidgets('展开密度真正放宽收支与预算卡片', (tester) async {
    await showHome(tester, LayoutApi('overview'));
    expect(find.byIcon(Icons.south_west_rounded), findsOneWidget);
    expect(find.byIcon(Icons.north_east_rounded), findsOneWidget);

    await openPicker(tester);
    await tester.tap(find.text('展开'));
    await tester.pumpAndSettle();
    await closePicker(tester);
    expect(find.byIcon(Icons.south_west_rounded), findsNothing);
    expect(find.byIcon(Icons.north_east_rounded), findsNothing);
    expect(find.byKey(const ValueKey('home-period-selector')), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('home-budget-summary-card')),
        matching: find.byIcon(Icons.track_changes_rounded),
      ),
      findsNothing,
    );

    await openPicker(tester);
    await tester.tap(find.text('紧凑'));
    await tester.pumpAndSettle();
    await closePicker(tester);
    expect(find.byIcon(Icons.south_west_rounded), findsOneWidget);
  });

  testWidgets('恢复预设清空顺序、隐藏和密度且按钮随后禁用', (tester) async {
    await showHome(tester, LayoutApi('overview'));
    await openPicker(tester);
    await tapKey(tester, 'home-layout-toggle-recent');
    await tapKey(tester, 'home-layout-down-flow');
    await tester.tap(find.text('展开'));
    await tester.pumpAndSettle();
    final reset = tester.widget<TextButton>(
      find.byKey(const ValueKey('home-layout-reset')),
    );
    expect(reset.onPressed, isNotNull);

    await tapKey(tester, 'home-layout-reset');
    expect(find.text('最近交易'), findsWidgets);
    final compact = tester.widget<TextButton>(
      find.byKey(const ValueKey('home-layout-reset')),
    );
    expect(compact.onPressed, isNull);
    await closePicker(tester);
    expect(find.text('最近交易'), findsOneWidget);
    expect(find.byIcon(Icons.south_west_rounded), findsOneWidget);
  });

  testWidgets('切换预设各自保留本机布局，互不覆盖', (tester) async {
    final api = LayoutApi('overview');
    await showHome(tester, api);
    await openPicker(tester);
    await tapKey(tester, 'home-layout-toggle-recent');
    await closePicker(tester);
    expect(find.text('最近交易'), findsNothing);

    await openPicker(tester);
    await tapKey(tester, 'home-preset-budget');
    expect(find.text('预算剩余'), findsOneWidget);
    expect(find.text('最近交易'), findsOneWidget);

    await openPicker(tester);
    await tapKey(tester, 'home-preset-overview');
    expect(find.text('最近交易'), findsNothing);
    expect(find.text('支出去向'), findsOneWidget);
  });

  testWidgets('别的服务器或用户的本地布局不会串到当前账号', (tester) async {
    final hidden = jsonEncode({
      'version': HomeLayout.version,
      'density': 'compact',
      'order': ['flow', 'budget', 'spending', 'recent'],
      'hidden': ['spending'],
    });
    SharedPreferences.setMockInitialValues({
      HomeLayoutStore.keyFor(
        server: 'srv-b',
        owner: _owner,
        preset: HomePreset.overview,
      ): hidden,
      HomeLayoutStore.keyFor(
        server: _server,
        owner: _owner + 1,
        preset: HomePreset.overview,
      ): hidden,
    });
    await cachePreferences();

    await showHome(tester, LayoutApi('overview'), server: _server);
    expect(find.text('支出去向'), findsOneWidget);

    await showHome(tester, LayoutApi('overview'), server: 'srv-b');
    expect(find.text('支出去向'), findsNothing);
  });

  testWidgets('不认识的新版本布局只读，页面按默认布局且不回写', (tester) async {
    final key = HomeLayoutStore.keyFor(
      server: _server,
      owner: _owner,
      preset: HomePreset.overview,
    );
    final raw = jsonEncode({
      'version': 99,
      'density': 'expanded',
      'order': ['recent', 'flow'],
      'hidden': ['budget'],
    });
    SharedPreferences.setMockInitialValues({key: raw});
    await cachePreferences();

    await showHome(tester, LayoutApi('overview'));
    expect(find.text('支出去向'), findsOneWidget);
    expect(find.byIcon(Icons.south_west_rounded), findsOneWidget);

    await openPicker(tester);
    expect(find.byKey(const ValueKey('home-layout-readonly')), findsOneWidget);
    expect(find.byKey(const ValueKey('home-layout-toggle-flow')), findsNothing);
    final reset = tester.widget<TextButton>(
      find.byKey(const ValueKey('home-layout-reset')),
    );
    expect(reset.onPressed, isNull);
    await closePicker(tester);

    await cachePreferences();
    expect(_cachedPreferences!.getString(key), raw);
  });

  testWidgets('隐藏金额后真实数字、图表和读屏提示不可见，换预设仍隐藏', (tester) async {
    final api = LayoutApi('overview');
    // testWidgets 默认开启语义树。
    await showHome(tester, api);
    expect(find.textContaining('8,326.40'), findsWidgets);
    await tapKey(tester, 'home-toggle-amounts');
    void checkPrivate() {
      expect(find.byTooltip('显示首页金额'), findsOneWidget);
      expect(find.textContaining('¥'), findsNothing);
      expect(find.textContaining('%'), findsNothing);
      expect(
        find.bySemanticsLabel(RegExp(r'¥|8,326|4,473|1,850|32\.60')),
        findsNothing,
      );
      expect(find.byKey(const ValueKey('home-cash-flow-trend')), findsNothing);
      expect(find.text('••••'), findsWidgets);
    }

    checkPrivate();
    await openPicker(tester);
    await tapKey(tester, 'home-preset-budget');
    checkPrivate();
    expect(api.calls, isNot(contains('/budgets')));
    await tapKey(tester, 'home-toggle-amounts');
    expect(find.byTooltip('隐藏首页金额'), findsOneWidget);
    expect(find.textContaining('¥'), findsWidgets);
    expect(api.calls, contains('/budgets'));
  });

  testWidgets('选配日历和指定账户，切换账户且重开准确保留，移除恢复预设', (tester) async {
    final api = LayoutApi('overview')
      ..accounts = [
        {'id': 'a', 'name': '钱包', 'current_balance': 281.62},
        {'id': 'b', 'name': '储蓄卡', 'current_balance': 432.16},
        {'id': 'c', 'name': '旧账户', 'is_archived': true},
      ];
    await showHome(tester, api);
    await openPicker(tester);
    await tapKey(tester, 'home-add-card');
    await tapKey(tester, 'home-catalog-calendar');
    await tapKey(tester, 'home-add-card');
    await tapKey(tester, 'home-catalog-account');
    expect(find.text('旧账户'), findsNothing);
    await tapKey(tester, 'home-account-choice-a');
    await closePicker(tester);
    expect(find.text('收支日历'), findsOneWidget);
    expect(find.text('¥281.62'), findsOneWidget);
    await openPicker(tester);
    await tapKey(tester, 'home-change-account');
    await tapKey(tester, 'home-account-choice-b');
    await closePicker(tester);
    await showHome(tester, api);
    expect(find.text('¥432.16'), findsOneWidget);
    await tapKey(tester, 'home-toggle-amounts');
    expect(find.textContaining('¥'), findsNothing);
    expect(find.text('收支日历'), findsOneWidget);
    await tapKey(tester, 'home-toggle-amounts');
    await openPicker(tester);
    await tapKey(tester, 'home-layout-toggle-account');
    await tapKey(tester, 'home-layout-toggle-calendar');
    await closePicker(tester);
    final saved = jsonDecode(storedLayout(_server, HomePreset.overview)!);
    expect(saved.containsKey('account'), isFalse);
    expect(saved['order'], isNot(contains('calendar')));
    expect(find.text('收支日历'), findsNothing);
    expect(api.writes, isEmpty);
  });

  testWidgets('多账户相邻配对，独立展开通栏，大字单列，隐私模式移除余额语义', (tester) async {
    final api = LayoutApi('overview')
      ..accounts = [
        {'id': 'a', 'name': '钱包', 'current_balance': 281.62},
        {'id': 'b', 'name': '储蓄卡', 'current_balance': 432.16},
      ];
    await showHome(tester, api);
    await openPicker(tester);
    for (final id in ['a', 'b']) {
      await tapKey(tester, 'home-add-card');
      await tapKey(tester, 'home-catalog-account');
      if (id == 'b') {
        expect(
          find.byKey(const ValueKey('home-account-choice-a')),
          findsNothing,
        );
      }
      await tapKey(tester, 'home-account-choice-$id');
    }
    await tapKey(tester, 'home-layout-down-account-2');
    await closePicker(tester);
    await showHome(tester, api);
    Rect bounds(String id) =>
        tester.getRect(find.byKey(ValueKey('home-slot-$id')));
    expect(bounds('account').bottom, lessThan(bounds('account-2').top));
    tester.view.physicalSize = const Size(1180, 820);
    await tester.pumpAndSettle();
    final first = bounds('account');
    final second = bounds('account-2');
    expect(first.top, second.top);
    expect(first.right, lessThan(second.left));
    expect(bounds('flow').width, greaterThan(first.width * 2));
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpAndSettle();
    expect(bounds('account').bottom, lessThan(bounds('account-2').top));
    tester.platformDispatcher.clearTextScaleFactorTestValue();
    tester.view.physicalSize = const Size(390, 1200);
    await tester.pumpAndSettle();
    await openPicker(tester);
    await tapKey(tester, 'home-density-account');
    await tester.tap(find.widgetWithText(CheckedPopupMenuItem<String>, '展开'));
    await tester.pumpAndSettle();
    await closePicker(tester);
    await showHome(tester, api);
    tester.view.physicalSize = const Size(1180, 820);
    await tester.pumpAndSettle();
    expect(bounds('account').width, bounds('flow').width);
    expect(bounds('account').height, greaterThan(first.height));
    expect(bounds('account-2').height, second.height);
    expect(find.text('¥281.62'), findsWidgets);
    expect(find.text('¥432.16'), findsWidgets);
    await tapKey(tester, 'home-toggle-amounts');
    expect(find.textContaining('¥'), findsNothing);
    expect(find.bySemanticsLabel(RegExp(r'281\.62|432\.16')), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('窄屏双倍字号下可添加卡片并查看隐藏后的首页', (tester) async {
    await showHome(tester, LayoutApi('transactions'));
    tester.view.physicalSize = const Size(320, 640);
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpAndSettle();
    await openPicker(tester);
    Future<void> select(String key) async {
      await tester.ensureVisible(find.byKey(ValueKey(key)));
      await tester.pumpAndSettle();
      await tapKey(tester, key);
    }

    await select('home-add-card');
    await select('home-catalog-spending');
    await tester.ensureVisible(find.byTooltip('关闭'));
    await closePicker(tester);
    await tapKey(tester, 'home-toggle-amounts');
    expect(find.textContaining('¥'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('三套预设都能打开卡片编辑区且无溢出', (tester) async {
    for (final preset in HomePreset.values) {
      await showHome(tester, LayoutApi(preset.name));
      await openPicker(tester);
      expect(find.text('首页卡片'), findsOneWidget);
      final editor = find.byKey(ValueKey('home-layout-card-flow'));
      expect(
        editor.evaluate().isEmpty
            ? find.byKey(ValueKey('home-layout-card-budgetFocus'))
            : editor,
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
      await closePicker(tester);
    }
  });
}
