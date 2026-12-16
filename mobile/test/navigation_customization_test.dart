import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:personal_ledger/app/router/app_route_paths.dart';
import 'package:personal_ledger/features/main/navigation_preferences.dart';
import 'package:personal_ledger/features/main/presentation/main_shell_page.dart';
import 'package:personal_ledger/features/profile/presentation/profile_page.dart';
import 'package:shared_preferences/shared_preferences.dart';

final _owner = NotifierProvider<_Owner, int?>(_Owner.new);
String? keyFor(int? owner) => navigationKey('https://demo.invalid/api', owner);
Finder keyed(String id) => find.byKey(ValueKey(id));

Future<void> tap(WidgetTester tester, Finder item) async {
  await tester.ensureVisible(item);
  await tester.pumpAndSettle();
  await tester.tap(item);
  await tester.pumpAndSettle();
  expect(tester.takeException(), isNull);
}

Future<ProviderContainer> launch(
  WidgetTester tester, {
  bool wide = false,
}) async {
  tester.view.physicalSize = wide ? const Size(960, 640) : const Size(320, 568);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final container = ProviderContainer(
    overrides: [
      navigationKeyProvider.overrideWith((ref) => keyFor(ref.watch(_owner))),
    ],
  );
  addTearDown(container.dispose);
  final router = GoRouter(
    initialLocation: AppRoutePaths.home,
    routes: [
      StatefulShellRoute.indexedStack(
        builder: (_, _, shell) => MainShellPage(
          navigationShell: shell,
          quickTransactionBuilder: (_) => const Text('quick'),
        ),
        branches: [
          for (final path in [
            AppRoutePaths.home,
            AppRoutePaths.transactions,
            AppRoutePaths.statistics,
            AppRoutePaths.profile,
          ])
            StatefulShellBranch(
              routes: [
                GoRoute(
                  path: path,
                  builder: (_, _) => path == AppRoutePaths.profile
                      ? const ProfilePage()
                      : Scaffold(
                          body: Center(
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(path),
                                if (path == AppRoutePaths.transactions)
                                  const TextField(),
                              ],
                            ),
                          ),
                        ),
                ),
              ],
            ),
        ],
      ),
      for (final path in [AppRoutePaths.accounts, AppRoutePaths.budgets])
        GoRoute(
          path: path,
          builder: (_, _) => Scaffold(body: Text(path)),
        ),
    ],
  );
  addTearDown(router.dispose);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp.router(
        theme: ThemeData.dark(),
        routerConfig: router,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(textScaler: const TextScaler.linear(2)),
          child: child!,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return container;
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('按服务地址与已验证用户隔离，兼容旧版、损坏和未来版本', () async {
    final key = keyFor(7)!;
    expect(key, navigationKey('https://demo.invalid/api/', 7));
    expect(key, isNot(navigationKey('https://other.invalid/api', 7)));
    expect(key, isNot(keyFor(8)));
    expect(keyFor(null), isNull);
    expect(keyFor(0), isNull);
    expect(navigationKey('', 7), isNull);
    for (final raw in [
      '{',
      '{"version":0,"slots":["accounts","budgets"]}',
      '{"version":1,"slots":["accounts","accounts"]}',
      '{"version":1,"slots":["home","accounts"]}',
    ]) {
      expect(NavigationPreferences.parse(raw).slots, ShellDestination.defaults);
    }
    const future = '{"version":2,"slots":["new","accounts"]}';
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(key, future);
    expect(NavigationPreferences.parse(future).readOnly, isTrue);
    expect(
      await NavigationPreferences.save(key, ShellDestination.defaults),
      isFalse,
    );
    expect(prefs.getString(key), future);
  });

  testWidgets('窄屏深色大字选择、交换、业务返回、隐藏分支、切换用户和恢复默认', (tester) async {
    final container = await launch(tester);
    expect(keyed('main-shell-customize'), findsNothing);
    await tap(tester, keyed('main-shell-tab-transactions'));
    await tester.enterText(find.byType(TextField), '保留筛选');
    await tap(tester, keyed('main-shell-tab-profile'));
    await tap(tester, keyed('main-shell-customize'));
    await tap(tester, keyed('navigation-choice-accounts'));
    await tap(tester, keyed('navigation-choice-budgets'));
    for (final (slot, label) in [(0, '账户'), (1, '预算')]) {
      final name = find.descendant(
        of: keyed('navigation-slot-$slot'),
        matching: find.text(label),
      );
      expect(name, findsOneWidget);
      final bounds = tester.getRect(keyed('navigation-slot-$slot'));
      expect(bounds.contains(tester.getCenter(name)), isTrue);
    }
    await tap(tester, find.byTooltip('交换顺序'));
    await tap(tester, find.text('保存'));
    final budgets = keyed('main-shell-tab-budgets');
    final accounts = keyed('main-shell-tab-accounts');
    expect(
      tester.getCenter(budgets).dx,
      lessThan(tester.getCenter(accounts).dx),
    );
    for (final id in ['accounts', 'budgets']) {
      await tap(tester, keyed('main-shell-tab-$id'));
      expect(find.text('/$id'), findsOneWidget);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(keyed('main-shell-customize'), findsOneWidget);
    }
    for (final label in ['明细', '统计']) {
      await tap(tester, find.text(label));
      expect(find.text(label == '明细' ? '保留筛选' : '/statistics'), findsOneWidget);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(keyed('main-shell-customize'), findsOneWidget);
    }
    await tap(tester, keyed('main-shell-quick-transaction'));
    expect(find.text('quick'), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    container.read(_owner.notifier).set(8);
    await tester.pumpAndSettle();
    expect(accounts, findsNothing);
    container.read(_owner.notifier).set(7);
    await tester.pumpAndSettle();
    expect(accounts, findsOneWidget);
    await tap(tester, keyed('main-shell-customize'));
    await tap(tester, find.text('恢复默认'));
    await tap(tester, find.text('保存'));
    expect(keyed('main-shell-tab-statistics'), findsOneWidget);
    expect(keyed('main-shell-tab-transactions'), findsOneWidget);
    expect(accounts, findsNothing);
  });

  testWidgets('横屏大字加安全区还能点最后一项，取消不覆盖原来的导航', (tester) async {
    await launch(tester);
    await tap(tester, keyed('main-shell-tab-profile'));
    tester.view.physicalSize = const Size(568, 320);
    tester.view.padding = const FakeViewPadding(top: 24, bottom: 21);
    addTearDown(tester.view.resetPadding);
    await tester.pumpAndSettle();
    await tap(tester, keyed('main-shell-customize'));
    final save = find.widgetWithText(FilledButton, '保存');
    expect(tester.widget<FilledButton>(save).onPressed, isNull);
    final last = keyed('navigation-choice-account-logs');
    await tap(tester, last);
    expect(tester.widget<FilledButton>(save).onPressed, isNotNull);
    expect(
      find.descendant(
        of: keyed('navigation-slot-0'),
        matching: find.text('流水'),
      ),
      findsOneWidget,
    );
    expect(save.hitTestable(), findsOneWidget);
    await tap(tester, find.byType(CloseButton));
    expect(keyed('main-shell-tab-transactions'), findsOneWidget);
    expect(keyed('main-shell-tab-account-logs'), findsNothing);
  });

  testWidgets('编辑期间切换账号丢弃旧草稿，未验证身份不能编辑', (tester) async {
    final container = await launch(tester);
    await tap(tester, keyed('main-shell-tab-profile'));
    await tap(tester, keyed('main-shell-customize'));
    await tap(tester, keyed('navigation-choice-accounts'));
    container.read(_owner.notifier).set(8);
    await tester.pumpAndSettle();
    await tap(tester, find.text('保存'));
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.get(keyFor(7)!), isNull);
    expect(prefs.get(keyFor(8)!), isNull);
    container.read(_owner.notifier).set(null);
    await tester.pumpAndSettle();
    await tap(tester, keyed('main-shell-customize'));
    expect(find.text('保存'), findsNothing);
    expect(find.textContaining('暂时无法读取'), findsOneWidget);
  });

  testWidgets('宽屏分支交换后选中位置、取消和重新打开', (tester) async {
    await launch(tester, wide: true);
    await tap(tester, keyed('main-shell-rail-profile'));
    await tap(tester, keyed('main-shell-customize'));
    await tap(tester, find.byTooltip('交换顺序'));
    await tap(tester, find.text('保存'));
    await tap(tester, keyed('main-shell-rail-statistics'));
    expect(find.text('/statistics'), findsOneWidget);
    expect(
      tester.widget<NavigationRail>(find.byType(NavigationRail)).selectedIndex,
      1,
    );
    await tap(tester, keyed('main-shell-rail-profile'));
    await tap(tester, keyed('main-shell-customize'));
    await tap(tester, find.text('恢复默认'));
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    final prefs = await SharedPreferences.getInstance();
    expect(
      NavigationPreferences.parse(prefs.get(keyFor(7)!)).slots.first,
      ShellDestination.statistics,
    );
  });
}

class _Owner extends Notifier<int?> {
  @override
  int? build() => 7;
  void set(int? value) => state = value;
}
