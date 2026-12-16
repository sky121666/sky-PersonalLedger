import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/app/theme/theme_mode_controller.dart';
import 'package:personal_ledger/features/profile/presentation/appearance_panel.dart';
import 'package:personal_ledger/features/profile/presentation/custom_color_editor.dart';
import 'package:shared_preferences/shared_preferences.dart';

Finder item(String id) => find.byKey(ValueKey('profile-theme-$id'));

Future<void> tap(WidgetTester tester, String id) async {
  await tester.ensureVisible(item(id));
  await tester.pumpAndSettle();
  await tester.tap(item(id));
  await tester.pumpAndSettle();
}

Future<ProviderContainer> mount(WidgetTester tester) async {
  SharedPreferences.setMockInitialValues({});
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
  await tap(tester, 'custom-toggle');
  return container;
}

Future<void> enter(WidgetTester tester, String value) async {
  await tester.enterText(item('hex'), value);
  await tester.pumpAndSettle();
}

String hex(WidgetTester tester) =>
    tester.widget<TextField>(item('hex')).controller!.text;

void main() {
  testWidgets('编辑时按真实主题预览收支卡，无效色值拦截，取消不修改草稿', (tester) async {
    final container = await mount(tester);
    final saved = container.read(themeControllerProvider);
    expect(item('palette-violet'), findsNothing);
    await tap(tester, 'appearance-mist-blue');
    await tap(tester, 'custom-card');
    final initial = hex(tester);
    for (final value in ['#abcd', '12345x', '#12345678', '-12345', '']) {
      await enter(tester, value);
      expect(
        tester.widget<FilledButton>(item('color-confirm')).onPressed,
        isNull,
      );
    }
    await enter(tester, ' #5a2468 ');
    final expected = AppTheme.lightTheme(
      saved.palette,
      AppThemeAppearance.mistBlue,
      saved.custom.copyWith(enabled: true, card: const Color(0xff5a2468)),
    ).extension<AppFinanceColors>()!;
    final preview = tester.widget<Container>(
      find.descendant(
        of: find.byType(CustomColorEditor),
        matching: item('card-preview'),
      ),
    );
    expect((preview.decoration! as BoxDecoration).gradient!.colors, [
      expected.flowEnd,
      expected.flowStart,
    ]);
    await tap(tester, 'color-cancel');
    await tap(tester, 'custom-card');
    expect(hex(tester), initial);
    await tap(tester, 'color-cancel');
    await tap(tester, 'cancel');
    expect(item('palette-violet'), findsOneWidget);
    expect(container.read(themeControllerProvider), same(saved));
    expect((await SharedPreferences.getInstance()).getKeys(), isEmpty);
  });

  testWidgets('四个自选值可独立修改，关闭保留草稿和已应用的颜色，恢复默认可撤销', (tester) async {
    final container = await mount(tester);
    const values = {
      'primary': '#334455',
      'card': '#263544',
      'income': '#187655',
      'expense': '#901200',
    };
    for (final entry in values.entries) {
      await tap(tester, 'custom-${entry.key}');
      await enter(tester, entry.value);
      await tap(tester, 'color-confirm');
    }
    await tap(tester, 'custom-toggle');
    await tap(tester, 'palette-violet');
    await tap(tester, 'custom-toggle');
    await tap(tester, 'custom-income');
    expect(hex(tester), values['income']);
    await tap(tester, 'color-cancel');
    await tap(tester, 'custom-toggle');
    await tap(tester, 'apply');
    final saved = container.read(themeControllerProvider);
    expect(saved.palette, AppThemePalette.violet);
    expect(saved.custom.enabled, isFalse);
    expect(saved.custom.primary, const Color(0xff334455));
    expect(saved.custom.card, const Color(0xff263544));
    expect(saved.custom.income, const Color(0xff187655));
    expect(saved.custom.expense, const Color(0xff901200));
    await tap(tester, 'custom-toggle');
    await tap(tester, 'custom-reset');
    await tap(tester, 'custom-primary');
    expect(hex(tester), '#395B93');
    await tap(tester, 'color-cancel');
    await tap(tester, 'cancel');
    expect(container.read(themeControllerProvider), same(saved));
  });

  testWidgets('窄屏双倍字号和软键盘下可以通过滑杆修正色值并应用', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    addTearDown(tester.view.resetViewInsets);
    final container = await mount(tester);
    await tap(tester, 'custom-primary');
    await enter(tester, '#x');
    tester.view.viewInsets = const FakeViewPadding(bottom: 260);
    await tester.pumpAndSettle();
    final slider = find.byType(Slider).first;
    await tester.ensureVisible(slider);
    await tester.tap(slider);
    await tester.pumpAndSettle();
    final next = hex(tester);
    expect(next, matches(RegExp(r'^#[0-9A-F]{6}$')));
    expect(next, isNot('#395B93'));
    await tap(tester, 'color-confirm');
    tester.view.resetViewInsets();
    await tester.pumpAndSettle();
    await tap(tester, 'apply');
    final custom = container.read(themeControllerProvider).custom;
    expect(custom.enabled, isTrue);
    expect(
      custom.primary,
      Color(int.parse('ff${next.substring(1)}', radix: 16)),
    );
    expect(tester.takeException(), isNull);
  });
}
