import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/app/theme/theme_mode_controller.dart';
import 'package:personal_ledger/features/profile/presentation/appearance_panel.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  Finder item(String id) => find.byKey(ValueKey('profile-theme-$id'));

  Future<void> tap(WidgetTester tester, String id) async {
    await tester.ensureVisible(item(id));
    await tester.tap(item(id));
    await tester.pumpAndSettle();
  }

  Future<ProviderContainer> mount(
    WidgetTester tester, {
    Map<String, Object> initial = const {},
  }) async {
    SharedPreferences.setMockInitialValues(initial);
    final container = ProviderContainer();
    addTearDown(container.dispose);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: const MaterialApp(
          home: Scaffold(body: SingleChildScrollView(child: AppearancePanel())),
        ),
      ),
    );
    await tester.pumpAndSettle();
    return container;
  }

  testWidgets('预览使用真实主题和收支色，取消或离开均不保存', (tester) async {
    final container = await mount(tester);
    final original = container.read(themeControllerProvider);
    await tap(tester, 'mode-dark');
    await tap(tester, 'appearance-mist-blue');
    await tap(tester, 'palette-violet');
    final context = tester.element(item('preview'));
    final expected = AppTheme.darkTheme(
      AppThemePalette.violet,
      AppThemeAppearance.mistBlue,
    );
    expect(Theme.of(context).colorScheme, expected.colorScheme);
    expect(
      Theme.of(context).textTheme.titleSmall?.color,
      expected.textTheme.titleSmall?.color,
    );
    final finance = expected.extension<AppFinanceColors>()!;
    expect(
      tester.widget<Text>(find.text('收入 +1,200')).style?.color,
      finance.income,
    );
    expect(
      tester
          .widget<LinearProgressIndicator>(
            find.byType(LinearProgressIndicator).last,
          )
          .color,
      finance.expense,
    );
    expect(
      tester
          .widget<LinearProgressIndicator>(
            find.byType(LinearProgressIndicator).first,
          )
          .color,
      finance.income,
    );
    expect(container.read(themeControllerProvider), same(original));
    await tap(tester, 'cancel');
    expect(
      Theme.of(tester.element(item('preview'))).brightness,
      Brightness.light,
    );
    expect(tester.widget<FilledButton>(item('apply')).onPressed, isNull);
    await tap(tester, 'mode-dark');
    await tester.pumpWidget(const SizedBox());
    expect((await SharedPreferences.getInstance()).getKeys(), isEmpty);
    expect(container.read(themeControllerProvider), same(original));
  });

  testWidgets('另一入口应用后旧草稿失效', (tester) async {
    final container = await mount(tester);
    final old = container.read(themeControllerProvider);
    await tap(tester, 'mode-dark');
    final controller = container.read(themeControllerProvider.notifier);
    await controller.setAppearance(AppThemeAppearance.smokyRose);
    await tester.pumpAndSettle();
    expect(tester.widget<FilledButton>(item('apply')).onPressed, isNull);
    expect(
      await controller.apply(
        old.copyWith(mode: AppThemeMode.dark),
        expected: old,
      ),
      isFalse,
    );
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('app_theme_appearance'), 'smoky-rose');
    expect(prefs.getString('app_theme_mode'), 'system');
  });

  testWidgets('偏好异常时撤回已写入项、提示失败并可重试', (tester) async {
    final container = await mount(tester, initial: {'app_theme_palette': 1});
    await tap(tester, 'mode-dark');
    await tap(tester, 'apply');
    expect(find.text('外观保存失败，请重试'), findsOneWidget);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.containsKey('app_theme_mode'), isFalse);
    expect(container.read(themeControllerProvider).mode, AppThemeMode.system);
    await prefs.remove('app_theme_palette');
    await tap(tester, 'apply');
    expect(find.text('外观保存失败，请重试'), findsNothing);
    expect(prefs.getString('app_theme_mode'), 'dark');
  });

  testWidgets('窄屏双倍字号下跟随系统明暗，所有选项和操作可达', (tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
    addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
    await tester.pumpWidget(
      const ProviderScope(
        child: MaterialApp(
          home: Scaffold(
            body: SafeArea(
              minimum: EdgeInsets.all(16),
              child: SingleChildScrollView(child: AppearancePanel()),
            ),
          ),
        ),
      ),
    );
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpAndSettle();
    expect(find.byType(ChoiceChip), findsNWidgets(13));
    expect(
      Theme.of(tester.element(item('preview'))).brightness,
      Brightness.dark,
    );
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.light;
    await tester.pumpAndSettle();
    expect(
      Theme.of(tester.element(item('preview'))).brightness,
      Brightness.light,
    );
    await tap(tester, 'appearance-smoky-rose');
    await tap(tester, 'palette-graphite');
    await tap(tester, 'apply');
    expect(
      (await SharedPreferences.getInstance()).getString('app_theme_palette'),
      'graphite',
    );
    expect(tester.takeException(), isNull);
  });
}
