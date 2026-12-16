import 'package:material_ui/material_ui.dart';
import 'package:personal_ledger/core/providers/retry_policy.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_repository.dart';
import 'package:personal_ledger/features/net_worth/presentation/asset_trend_card.dart';

import 'net_worth_test_support.dart';

void main() {
  group('AssetTrendCard', () {
    testWidgets('展示净值、资产、负债与月份短标签', (tester) async {
      final repository = FakeNetWorthRepository(
        trend: buildAssetTrend(months: 3),
      );
      await _pumpCard(tester, repository);

      expect(find.text('资产趋势'), findsOneWidget);
      expect(find.text('近 12 月 · 账户余额'), findsOneWidget);
      expect(find.text('当前净值'), findsOneWidget);
      expect(
        tester
            .widget<Text>(
              find.byKey(const ValueKey('asset-trend-current-net-worth')),
            )
            .data,
        '¥820.00',
      );
      expect(find.text('资产'), findsOneWidget);
      expect(find.text('负债'), findsOneWidget);
      expect(find.text('净值'), findsOneWidget);
      expect(find.text('账户资产'), findsOneWidget);
      expect(find.text('账户负债'), findsOneWidget);
      expect(find.text('9月'), findsOneWidget);
      expect(find.text('10月'), findsOneWidget);
      expect(find.text('11月'), findsOneWidget);
      expect(find.byKey(const ValueKey('asset-trend-chart')), findsOneWidget);
      expect(repository.lastTrendMonths, 12);
    });

    testWidgets('加载失败时提供重试', (tester) async {
      final repository = FakeNetWorthRepository(
        trendError: const FormatException('资产趋势响应格式不正确'),
      );
      await _pumpCard(tester, repository);

      expect(find.text('趋势暂不可用'), findsOneWidget);
      repository.trendError = null;
      await tester.tap(find.byKey(const ValueKey('asset-trend-retry')));
      await tester.pumpAndSettle();

      expect(repository.trendCalls, 2);
      expect(find.text('当前净值'), findsOneWidget);
    });

    testWidgets('没有历史月份时展示空态', (tester) async {
      final repository = FakeNetWorthRepository(
        trend: buildAssetTrend(months: 0),
      );
      await _pumpCard(tester, repository);

      expect(find.byKey(const ValueKey('asset-trend-empty')), findsOneWidget);
      expect(find.text('暂无账户余额历史'), findsOneWidget);
    });

    testWidgets('窄屏暗色模式下可单独嵌入且不溢出', (tester) async {
      final repository = FakeNetWorthRepository(
        trend: buildAssetTrend(months: 12),
      );
      await _pumpCard(
        tester,
        repository,
        dark: true,
        size: const Size(320, 720),
        months: 6,
      );

      expect(tester.takeException(), isNull);
      expect(find.text('近 6 月 · 账户余额'), findsOneWidget);
      expect(repository.lastTrendMonths, 6);
    });
  });
}

Future<void> _pumpCard(
  WidgetTester tester,
  FakeNetWorthRepository repository, {
  bool dark = false,
  Size size = const Size(430, 900),
  int months = 12,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    ProviderScope(
      retry: manualRetryOnly,
      overrides: [netWorthRepositoryProvider.overrideWithValue(repository)],
      child: MaterialApp(
        theme: _theme(Brightness.light),
        darkTheme: _theme(Brightness.dark),
        themeMode: dark ? ThemeMode.dark : ThemeMode.light,
        home: Scaffold(
          body: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: AssetTrendCard(months: months),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

ThemeData _theme(Brightness brightness) {
  return ThemeData(
    useMaterial3: true,
    colorScheme: ColorScheme.fromSeed(
      seedColor: const Color(0xFF0F766E),
      brightness: brightness,
    ),
  );
}
