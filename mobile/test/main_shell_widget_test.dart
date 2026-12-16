import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:personal_ledger/app/router/app_route_paths.dart';
import 'package:personal_ledger/features/profile/presentation/profile_page.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/features/main/presentation/main_shell_page.dart';
import 'package:personal_ledger/features/main/navigation_preferences.dart';

Widget _shell({
  required StatefulNavigationShell navigationShell,
  WidgetBuilder? quickTransactionBuilder,
}) => ProviderScope(
  overrides: [navigationKeyProvider.overrideWith((ref) => null)],
  child: MainShellPage(
    navigationShell: navigationShell,
    quickTransactionBuilder: quickTransactionBuilder,
  ),
);

void main() {
  testWidgets('MainShellPage 底部导航和快速记账入口可达', (tester) async {
    tester.view.physicalSize = const Size(430, 932);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final router = GoRouter(
      initialLocation: AppRoutePaths.home,
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, navigationShell) => _shell(
            navigationShell: navigationShell,
            quickTransactionBuilder: (_) => const _RouteMarker('quick-content'),
          ),
          branches: [
            _branch(AppRoutePaths.home, 'home-content'),
            _branch(AppRoutePaths.transactions, 'transactions-content'),
            _branch(AppRoutePaths.statistics, 'statistics-content'),
            StatefulShellBranch(
              routes: [
                GoRoute(
                  path: AppRoutePaths.profile,
                  builder: (_, _) => Scaffold(
                    body: ListView(
                      children: const [
                        Text('profile-content'),
                        SizedBox(height: 2000),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp.router(
        theme: AppTheme.lightTheme(AppThemePalette.violet),
        darkTheme: AppTheme.darkTheme(AppThemePalette.violet),
        routerConfig: router,
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('home-content'), findsOneWidget);
    expect(
      tester
          .getBottomLeft(find.byKey(const ValueKey('main-shell-tab-home')))
          .dy,
      greaterThan(800),
    );
    expect(tester.getCenter(find.text('home-content')).dy, greaterThan(100));
    expect(find.byType(NavigationBar), findsNothing);
    expect(
      find.byKey(const ValueKey('main-shell-quick-transaction')),
      findsOneWidget,
    );
    expect(find.byType(FloatingActionButton), findsNothing);
    expect(find.byIcon(Icons.add_rounded), findsOneWidget);
    expect(find.text('快速记一笔'), findsNothing);
    final quickActionSize = tester.getSize(
      find.byKey(const ValueKey('main-shell-quick-transaction')),
    );
    expect(quickActionSize.width, greaterThanOrEqualTo(48));
    expect(quickActionSize.height, greaterThanOrEqualTo(48));
    expect(quickActionSize.height, lessThanOrEqualTo(72));
    expect(find.byKey(const ValueKey('main-shell-tab-home')), findsOneWidget);
    expect(
      find.ancestor(
        of: find.byKey(const ValueKey('main-shell-tab-home')),
        matching: find.byType(Semantics),
      ),
      findsWidgets,
    );
    final quick = find.byKey(const ValueKey('main-shell-quick-transaction'));
    final plus = find.byIcon(Icons.add_rounded);
    final resting = tester.getCenter(plus);
    final press = await tester.startGesture(tester.getCenter(quick));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(tester.getCenter(plus).dy, greaterThan(resting.dy));
    await press.cancel();
    await tester.pumpAndSettle();
    expect(tester.getCenter(plus), resting);
    // Simulate two activations before the modal barrier takes over hit testing.
    final activate = tester.widget<InkWell>(quick).onTap!;
    activate();
    activate();
    await tester.pumpAndSettle();
    expect(find.text('quick-content'), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('quick-content'), findsNothing);

    await tester.tap(find.byKey(const ValueKey('main-shell-tab-transactions')));
    await tester.pumpAndSettle();
    expect(find.text('transactions-content'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('main-shell-quick-transaction')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const ValueKey('main-shell-tab-statistics')));
    await tester.pumpAndSettle();
    expect(find.text('statistics-content'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('main-shell-quick-transaction')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const ValueKey('main-shell-tab-profile')));
    await tester.pumpAndSettle();
    expect(find.text('profile-content'), findsOneWidget);
    final navRect = tester.getRect(quick);
    final scroll = tester
        .state<ScrollableState>(find.byType(Scrollable))
        .position;
    await tester.drag(find.byType(ListView), const Offset(0, -320));
    await tester.pumpAndSettle();
    final offset = scroll.pixels;
    expect(offset, greaterThan(200));
    expect(tester.getRect(quick), navRect);
    await tester.tap(find.byKey(const ValueKey('main-shell-tab-statistics')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('main-shell-tab-profile')));
    await tester.pumpAndSettle();
    expect(scroll.pixels, offset);
    await tester.tap(find.byKey(const ValueKey('main-shell-tab-profile')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 90));
    expect(scroll.pixels, inExclusiveRange(0, offset));
    await tester.pumpAndSettle();
    expect(scroll.pixels, 0);
    expect(tester.getRect(quick), navRect);
    expect(
      find.byKey(const ValueKey('main-shell-quick-transaction')),
      findsOneWidget,
    );
  });

  testWidgets('MainShellPage 移动端胶囊导航跟随主题语义色', (tester) async {
    tester.view.physicalSize = const Size(430, 932);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final router = GoRouter(
      initialLocation: AppRoutePaths.home,
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, navigationShell) =>
              _shell(navigationShell: navigationShell),
          branches: [
            _branch(AppRoutePaths.home, 'home-content'),
            _branch(AppRoutePaths.transactions, 'transactions-content'),
            _branch(AppRoutePaths.statistics, 'statistics-content'),
            _branch(AppRoutePaths.profile, 'profile-content'),
          ],
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp.router(
        theme: AppTheme.lightTheme(AppThemePalette.graphite),
        darkTheme: AppTheme.darkTheme(AppThemePalette.graphite),
        routerConfig: router,
      ),
    );
    await tester.pumpAndSettle();

    final selectedHomeIcon = tester.widget<Icon>(
      find.descendant(
        of: find.byKey(const ValueKey('main-shell-tab-home')),
        matching: find.byIcon(Icons.home_rounded),
      ),
    );
    expect(selectedHomeIcon.color, AppTheme.seedColor);

    await tester.tap(find.byKey(const ValueKey('main-shell-tab-statistics')));
    await tester.pumpAndSettle();

    final selectedStatsIcon = tester.widget<Icon>(
      find.descendant(
        of: find.byKey(const ValueKey('main-shell-tab-statistics')),
        matching: find.byIcon(Icons.bar_chart_rounded),
      ),
    );
    expect(selectedStatsIcon.color, AppTheme.seedColor);
  });

  testWidgets('MainShellPage 选中底色包住图标和标签，跨分支不经过记一笔', (tester) async {
    tester.view.physicalSize = const Size(430, 932);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final router = GoRouter(
      initialLocation: AppRoutePaths.home,
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, navigationShell) =>
              _shell(navigationShell: navigationShell),
          branches: [
            _branch(AppRoutePaths.home, 'home-content'),
            _branch(AppRoutePaths.transactions, 'transactions-content'),
            _branch(AppRoutePaths.statistics, 'statistics-content'),
            _branch(AppRoutePaths.profile, 'profile-content'),
          ],
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp.router(
        theme: AppTheme.lightTheme(AppThemePalette.teal),
        darkTheme: AppTheme.darkTheme(AppThemePalette.teal),
        routerConfig: router,
      ),
    );
    await tester.pumpAndSettle();

    final indicator = find.byKey(
      const ValueKey('main-shell-selection-indicator'),
    );
    final quick = find.byKey(const ValueKey('main-shell-quick-transaction'));
    final dock = find.byKey(const ValueKey('main-shell-dock'));
    final addFace = find.byKey(const ValueKey('main-shell-add-face'));
    expect(tester.getCenter(addFace), tester.getCenter(dock));
    expect(tester.getSize(addFace), const Size.square(48));
    expect(tester.getCenter(addFace).dx, 215);
    expect(tester.getRect(dock).left, 12);
    expect(tester.getRect(dock).right, 418);
    expect(tester.getRect(dock).bottom, 922);
    void aligned(IconData icon, String label) {
      final rect = tester.getRect(indicator);
      final glyph = tester.getRect(find.byIcon(icon));
      final caption = tester.getRect(find.text(label));
      expect(rect.center.dx, closeTo(glyph.center.dx, .01));
      expect(rect.center.dx, closeTo(caption.center.dx, .01));
      expect(rect.contains(glyph.topCenter), isTrue);
      expect(rect.contains(caption.bottomCenter), isTrue);
      expect(rect.overlaps(tester.getRect(quick)), isFalse);
    }

    aligned(Icons.home_rounded, '首页');
    final label = tester.getCenter(find.text('首页'));
    await tester.tap(find.byKey(const ValueKey('main-shell-tab-statistics')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 80));
    aligned(Icons.bar_chart_rounded, '统计');
    expect(tester.getCenter(find.text('首页')), label);
    await tester.pumpAndSettle();
    aligned(Icons.bar_chart_rounded, '统计');

    tester.view.padding = const FakeViewPadding(left: 32);
    addTearDown(tester.view.resetPadding);
    await tester.pumpAndSettle();
    expect(tester.getCenter(addFace).dx, 215);
    final center = tester.getCenter(addFace);
    final press = await tester.startGesture(center);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 120));
    expect(tester.getCenter(addFace).dx, center.dx);
    expect(tester.getCenter(quick), center);
    await press.cancel();
    await tester.pumpAndSettle();

    tester.view.physicalSize = const Size(320, 640);
    tester.view.padding = const FakeViewPadding(right: 44);
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
    addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
    await tester.pumpAndSettle();
    expect(tester.getSize(quick).width, greaterThanOrEqualTo(48));
    expect(tester.getRect(dock).right, lessThanOrEqualTo(276));
    expect(tester.getCenter(addFace), tester.getCenter(dock));
    aligned(Icons.bar_chart_rounded, '统计');
  });

  testWidgets('MainShellPage 底部导航语义不重复朗读标签', (tester) async {
    tester.view.physicalSize = const Size(430, 932);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final semantics = tester.ensureSemantics();

    final router = GoRouter(
      initialLocation: AppRoutePaths.home,
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, navigationShell) =>
              _shell(navigationShell: navigationShell),
          branches: [
            _branch(AppRoutePaths.home, 'home-content'),
            _branch(AppRoutePaths.transactions, 'transactions-content'),
            _branch(AppRoutePaths.statistics, 'statistics-content'),
            _branch(AppRoutePaths.profile, 'profile-content'),
          ],
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp.router(
        theme: AppTheme.lightTheme(AppThemePalette.teal),
        darkTheme: AppTheme.darkTheme(AppThemePalette.teal),
        routerConfig: router,
      ),
    );
    await tester.pumpAndSettle();

    expect(find.bySemanticsLabel('首页'), findsOneWidget);
    expect(find.bySemanticsLabel('明细'), findsOneWidget);
    expect(find.bySemanticsLabel('统计'), findsOneWidget);
    expect(find.bySemanticsLabel('功能'), findsOneWidget);
    expect(find.bySemanticsLabel('记一笔'), findsOneWidget);
    expect(find.bySemanticsLabel('首页\n首页'), findsNothing);
    expect(find.bySemanticsLabel('明细\n明细'), findsNothing);
    expect(find.bySemanticsLabel('统计\n统计'), findsNothing);
    expect(find.bySemanticsLabel('功能\n功能'), findsNothing);
    semantics.dispose();
  });

  testWidgets('MainShellPage 宽屏侧栏跟随主题色模板', (tester) async {
    tester.view.physicalSize = const Size(1024, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final router = GoRouter(
      initialLocation: AppRoutePaths.home,
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, navigationShell) =>
              _shell(navigationShell: navigationShell),
          branches: [
            _branch(AppRoutePaths.home, 'home-content'),
            _branch(AppRoutePaths.transactions, 'transactions-content'),
            _branch(AppRoutePaths.statistics, 'statistics-content'),
            _branch(AppRoutePaths.profile, 'profile-content'),
          ],
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp.router(
        theme: AppTheme.lightTheme(AppThemePalette.graphite),
        darkTheme: AppTheme.darkTheme(AppThemePalette.graphite),
        routerConfig: router,
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(NavigationRail), findsOneWidget);
    expect(
      find.byKey(const ValueKey('main-shell-navigation-rail')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('main-shell-rail-statistics')),
      findsOneWidget,
    );
    final brandIcon = tester.widget<Icon>(
      find.byIcon(Icons.account_balance_wallet_outlined).first,
    );
    expect(brandIcon.color, AppTheme.seedColor);
    expect(
      find.byKey(const ValueKey('main-shell-quick-transaction')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const ValueKey('main-shell-rail-statistics')));
    await tester.pumpAndSettle();
    expect(find.text('statistics-content'), findsOneWidget);
  });

  testWidgets('MainShellPage 横屏手机仍使用底部导航而不是侧栏', (tester) async {
    tester.view.physicalSize = const Size(932, 430);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final router = GoRouter(
      initialLocation: AppRoutePaths.home,
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, navigationShell) =>
              _shell(navigationShell: navigationShell),
          branches: [
            _branch(AppRoutePaths.home, 'home-content'),
            _branch(AppRoutePaths.transactions, 'transactions-content'),
            _branch(AppRoutePaths.statistics, 'statistics-content'),
            _branch(AppRoutePaths.profile, 'profile-content'),
          ],
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp.router(
        theme: AppTheme.lightTheme(AppThemePalette.teal),
        darkTheme: AppTheme.darkTheme(AppThemePalette.teal),
        routerConfig: router,
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(NavigationRail), findsNothing);
    expect(
      find.byKey(const ValueKey('main-shell-navigation-rail')),
      findsNothing,
    );
    expect(find.byKey(const ValueKey('main-shell-tab-home')), findsOneWidget);
    expect(find.byType(FloatingActionButton), findsNothing);
    expect(
      find.byKey(const ValueKey('main-shell-quick-transaction')),
      findsOneWidget,
    );
  });

  testWidgets('MainShellPage 320宽、200% 字号、安全区与减少动态', (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final router = GoRouter(
      initialLocation: AppRoutePaths.home,
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (context, state, navigationShell) =>
              _shell(navigationShell: navigationShell),
          branches: [
            _branch(AppRoutePaths.home, 'home-content'),
            _branch(AppRoutePaths.transactions, 'transactions-content'),
            _branch(AppRoutePaths.statistics, 'statistics-content'),
            StatefulShellBranch(
              routes: [
                GoRoute(
                  path: AppRoutePaths.profile,
                  builder: (_, _) => const ProfilePage(),
                ),
              ],
            ),
          ],
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp.router(
        theme: AppTheme.lightTheme(AppThemePalette.teal),
        routerConfig: router,
        builder: (context, child) {
          final mediaQuery = MediaQuery.of(context);
          return MediaQuery(
            data: mediaQuery.copyWith(
              textScaler: const TextScaler.linear(2),
              disableAnimations: true,
              padding: const EdgeInsets.only(bottom: 34),
              viewPadding: const EdgeInsets.only(bottom: 34),
            ),
            child: child!,
          );
        },
      ),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    for (final key in const ['home', 'transactions', 'statistics', 'profile']) {
      final finder = find.byKey(ValueKey('main-shell-tab-$key'));
      expect(finder, findsOneWidget);
      expect(tester.getSize(finder).height, greaterThanOrEqualTo(48));
      expect(tester.getSize(finder).width, greaterThanOrEqualTo(48));
      expect(tester.getBottomLeft(finder).dy, 568 - 34);
    }
    expect(
      tester
          .getSize(find.byKey(const ValueKey('main-shell-quick-transaction')))
          .height,
      greaterThanOrEqualTo(48),
    );
    final plus = find.byIcon(Icons.add_rounded);
    final resting = tester.getCenter(plus);
    final press = await tester.startGesture(resting);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(tester.getCenter(plus), resting);
    await press.cancel();
    await tester.tap(find.byKey(const ValueKey('main-shell-tab-profile')));
    await tester.pumpAndSettle();
    final settings = find.byKey(const ValueKey('main-shell-customize'));
    expect(tester.getSize(settings).height, greaterThanOrEqualTo(48));
    expect(tester.getBottomLeft(settings).dy, lessThan(70));
    final list = find.byType(ListView).first;
    await tester.drag(list, const Offset(0, -260));
    await tester.pumpAndSettle();
    final scroll = tester
        .state<ScrollableState>(
          find.descendant(of: list, matching: find.byType(Scrollable)).first,
        )
        .position;
    expect(scroll.pixels, greaterThan(100));
    await tester.tap(find.byKey(const ValueKey('main-shell-tab-profile')));
    await tester.pump();
    expect(scroll.pixels, 0);
    expect(tester.getCenter(plus), resting);
    expect(tester.takeException(), isNull);
  });
}

StatefulShellBranch _branch(String path, String label) {
  return StatefulShellBranch(
    routes: [
      GoRoute(path: path, builder: (context, state) => _RouteMarker(label)),
    ],
  );
}

class _RouteMarker extends StatelessWidget {
  const _RouteMarker(this.label);

  final String label;

  @override
  Widget build(BuildContext context) {
    return Scaffold(body: Center(child: Text(label)));
  }
}
