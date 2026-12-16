import 'dart:async';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:personal_ledger/core/providers/retry_policy.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/home/data/home_preset.dart';
import 'package:personal_ledger/features/home/presentation/home_page.dart';

class PresetTestClient extends Fake implements ApiClient {
  PresetTestClient(this.preset);
  String? preset;
  bool reject = false;
  bool failRead = false;
  bool failCategories = false;
  int owner = 12;
  Completer<void>? delay;
  final calls = <String>[];
  final writes = <Object?>[];

  static const names = ['居住', '餐饮', '购物', '交通'];
  static const spent = [1850, 1293.60, 860, 470];
  static const limits = [2500, 1500, 2200, 1800];
  static const icons = ['house', 'utensils', 'shopping-bag', 'bus'];
  DateTime today = DateTime.now();
  final trendMonths = <String>[];
  bool failPreviousMonth = false;
  String get month => today.toIso8601String().substring(0, 7);
  int get remainingDays =>
      DateTime(today.year, today.month + 1, 0).day - today.day + 1;
  Map<String, dynamic> get profile => {
    'id': owner,
    if (preset != null) 'home_preset': preset,
  };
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
    if (path == '/statistics/trend') {
      final requested = queryParameters!['month'] as String;
      trendMonths.add(requested);
      if (failPreviousMonth && requested != month) throw Exception('offline');
    }
    if (failRead && path == '/auth/profile' ||
        failCategories && path == '/statistics/categories') {
      throw Exception('offline');
    }
    final result = switch (path) {
      '/auth/profile' => profile,
      '/accounts' => <String, dynamic>{'list': []},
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
            if (DateTime(
              today.year,
              today.month,
              today.day - i,
            ).toIso8601String().startsWith(queryParameters!['month'] as String))
              {
                'date': DateTime(
                  today.year,
                  today.month,
                  today.day - i,
                ).toIso8601String().substring(0, 10),
                'expense': [38.6, 107, 265, 679, 67, 252, 458][i],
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
        'total': 5,
        'page': 1,
        'page_size': 20,
        'list': [
          for (final (i, cat) in [1, 3, 2, 1, 0].indexed)
            {
              'id': 't$i',
              'account_id': 'a',
              'category_id': 'c$cat',
              'category': category(cat),
              'type': 'expense',
              'transaction_date': DateTime(
                today.year,
                today.month,
                today.day - [0, 0, 1, 1, 7][i],
              ).toIso8601String(),
              'amount': [32.60, 6, 86, 21, 1850][i],
              'remark': ['午餐', '地铁', '生活用品', '咖啡', '房租'][i],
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
    await delay?.future;
    if (reject) throw Exception('offline');
    preset = (data as Map)['home_preset'] as String;
    return fromJsonT!(profile);
  }
}

Future<void> showHome(
  WidgetTester tester,
  PresetTestClient api, {
  double scale = 1,
}) async {
  tester.view.physicalSize = Size(scale == 1 ? 390 : 320, 1200);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.view.resetPhysicalSize);
  await tester.pumpWidget(
    ProviderScope(
      retry: manualRetryOnly,
      key: UniqueKey(),
      overrides: [ledgerApiClientProvider.overrideWithValue(api)],
      child: MaterialApp(
        theme: scale == 1 ? AppTheme.lightTheme() : AppTheme.darkTheme(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(textScaler: TextScaler.linear(scale)),
          child: child!,
        ),
        home: HomePage(clock: () => api.today),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  Future<void> tap(WidgetTester tester, String key) async {
    await tester.tap(find.byKey(ValueKey(key)));
    await tester.pumpAndSettle();
  }

  testWidgets('账号预设切换、按需加载、重开恢复', (tester) async {
    final api = PresetTestClient('overview');
    await showHome(tester, api);
    expect(find.text('支出去向'), findsOneWidget);
    expect(api.calls, isNot(contains('/budgets')));
    expect(api.writes, isEmpty);
    await tap(tester, 'home-preset-picker');
    await tap(tester, 'home-preset-budget');
    expect(api.calls, contains('/auth/home-preset'));
    expect(api.writes, [
      {'home_preset': 'budget'},
    ]);
    expect(find.text('预算剩余'), findsOneWidget);
    expect(find.text('分类预算'), findsOneWidget);
    expect(find.text('支出去向'), findsNothing);
    expect(api.calls.where((p) => p == '/budgets'), hasLength(1));
    await tap(tester, 'home-preset-picker');
    await tap(tester, 'home-preset-transactions');
    expect(find.text('当月支出'), findsOneWidget);
    expect(find.byKey(const ValueKey('home-recent-activity')), findsOneWidget);
    expect(find.byKey(const ValueKey('home-transaction-t4')), findsOneWidget);
    expect(api.calls.where((p) => p == '/statistics/categories'), hasLength(1));
    await showHome(tester, api);
    expect(find.text('当月支出'), findsOneWidget);
    expect(api.writes, hasLength(2));
    await tap(tester, 'home-period-selector');
    await tester.tap(find.text('今年'));
    await tester.pumpAndSettle();
    expect(find.text('今年结余'), findsOneWidget);
    expect(find.byKey(const ValueKey('home-recent-activity')), findsNothing);
    expect(find.text('预算摘要'), findsNothing);
  });

  testWidgets('交易优先跨年补全 7 天，月底刷新后改查新月份', (tester) async {
    final api = PresetTestClient('transactions')
      ..today = DateTime(2026, 12, 31);
    await showHome(tester, api);
    expect(api.trendMonths, ['2026-12']);
    api.today = DateTime(2027, 1, 2);
    await tester.drag(find.byType(ListView).first, const Offset(0, 450));
    await tester.pumpAndSettle();
    expect(api.trendMonths, ['2026-12', '2027-01', '2026-12']);
    expect(find.text('2027年1月'), findsOneWidget);
    expect(find.text('近 7 天支出'), findsOneWidget);
    expect(find.textContaining('最高 12月30日 · ¥679.00'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('home-recent-activity-bar-2026-12-27')),
      findsOneWidget,
    );
    expect(api.writes, isEmpty);
  });

  testWidgets('月初上月趋势失败只画本月，重新读取后补回闰日', (tester) async {
    final api = PresetTestClient('overview')
      ..today = DateTime(2028, 3, 1)
      ..failPreviousMonth = true;
    await showHome(tester, api);
    expect(api.trendMonths, ['2028-03']);
    await tap(tester, 'home-preset-picker');
    await tap(tester, 'home-preset-transactions');
    expect(api.trendMonths, ['2028-03', '2028-02']);
    expect(find.text('本月至今支出'), findsOneWidget);
    expect(find.text('近 7 天支出'), findsNothing);
    api.failPreviousMonth = false;
    await tester.drag(find.byType(ListView).first, const Offset(0, 450));
    await tester.pumpAndSettle();
    expect(find.text('近 7 天支出'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('home-recent-activity-bar-2028-02-29')),
      findsOneWidget,
    );
    expect(api.trendMonths, ['2028-03', '2028-02', '2028-03', '2028-02']);
  });

  testWidgets('保存失败保留原布局，重试后才更新', (tester) async {
    final api = PresetTestClient('transactions')..reject = true;
    await showHome(tester, api);
    await tap(tester, 'home-preset-picker');
    await tap(tester, 'home-preset-budget');
    expect(find.text('保存失败，请重试'), findsOneWidget);
    expect(find.text('当月支出'), findsOneWidget);
    api.reject = false;
    await tap(tester, 'home-preset-budget');
    expect(find.text('预算剩余'), findsOneWidget);
  });

  for (final value in [null, 'unknown']) {
    testWidgets('旧版或未知预设 $value 只读兼容', (tester) async {
      final api = PresetTestClient(value);
      await showHome(tester, api);
      expect(find.text('当月结余'), findsOneWidget);
      expect(find.byKey(const ValueKey('home-preset-picker')), findsNothing);
      expect(api.writes, isEmpty);
    });
  }

  testWidgets('其他客户端修改后，下拉刷新应用同一账号的最新布局且不回写', (tester) async {
    final api = PresetTestClient('budget');
    await showHome(tester, api);
    expect(find.text('预算剩余'), findsOneWidget);
    api.preset = 'transactions';
    await tester.drag(find.byType(ListView).first, const Offset(0, 450));
    await tester.pumpAndSettle();
    expect(api.calls.where((p) => p == '/auth/profile'), hasLength(2));
    expect(find.text('当月支出'), findsOneWidget);
    expect(find.text('分类预算'), findsNothing);
    expect(api.writes, isEmpty);
  });

  testWidgets('重试后读到旧版资料时停止重试，不提示保存', (tester) async {
    final api = PresetTestClient(null)..failRead = true;
    await showHome(tester, api);
    await tap(tester, 'home-preset-picker');
    api.failRead = false;
    await tester.tap(find.text('重新读取首页布局'));
    await tester.pumpAndSettle();
    expect(find.text('当前版本暂不支持此布局'), findsOneWidget);
    expect(find.text('重新读取首页布局'), findsNothing);
    await tester.tap(find.byTooltip('关闭'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('home-preset-picker')), findsNothing);
    expect(api.writes, isEmpty);
  });

  testWidgets('偶发失败不挡首页并可单独重试', (tester) async {
    final api = PresetTestClient('overview')..failRead = true;
    await showHome(tester, api);
    expect(find.text('当月结余'), findsOneWidget);
    api.failRead = false;
    api.failCategories = true;
    await tap(tester, 'home-preset-picker');
    await tester.tap(find.text('重新读取首页布局'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('关闭'));
    await tester.pumpAndSettle();
    expect(find.text('重新加载支出去向'), findsOneWidget);
    api.failCategories = false;
    await tester.tap(find.text('重新加载支出去向'));
    await tester.pumpAndSettle();
    expect(find.text('支出去向'), findsOneWidget);
    expect(api.writes, isEmpty);
  });

  test('请求中禁止重入，账号切换后丢弃旧回包', () async {
    final api = PresetTestClient('overview')..delay = Completer<void>();
    final container = ProviderContainer(
      overrides: [ledgerApiClientProvider.overrideWithValue(api)],
    );
    container.listen(homePresetProvider, (_, _) {});
    final controller = container.read(homePresetProvider.notifier);
    await controller.reload();
    final saved = controller.select(HomePreset.budget);
    expect(await controller.select(HomePreset.transactions), isFalse);
    expect(api.writes, hasLength(1));
    container.dispose();
    api.delay!.complete();
    expect(await saved, isFalse);
  });

  test('回包用户不匹配时不应用', () async {
    final api = PresetTestClient('overview');
    final container = ProviderContainer(
      overrides: [ledgerApiClientProvider.overrideWithValue(api)],
    );
    container.listen(homePresetProvider, (_, _) {});
    final controller = container.read(homePresetProvider.notifier);
    await controller.reload();
    api.owner = 28;
    expect(await controller.select(HomePreset.budget), isFalse);
    expect(controller.state.value, HomePreset.overview);
    container.dispose();
  });

  for (final preset in HomePreset.values) {
    testWidgets('${preset.label} 暗色窄屏 200% 字号', (tester) async {
      await showHome(tester, PresetTestClient(preset.name), scale: 2);
      expect(tester.takeException(), isNull);
      await tap(tester, 'home-preset-picker');
      expect(find.text('收支概览'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
