import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/app/theme/theme_mode_controller.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('四个原始色独立于预设和明暗模式，关闭及重启后仍可恢复', () async {
    SharedPreferences.setMockInitialValues({});
    final first = ProviderContainer.test().read(
      themeControllerProvider.notifier,
    );
    await first.load();
    const raw = CustomPalette(
      primary: Color(0xff123456),
      card: Colors.white,
      income: Color(0xffaaff00),
      expense: Colors.black,
    );
    expect(first.state.custom.enabled, isFalse);
    expect(
      await first.apply(
        first.state.copyWith(custom: raw),
        expected: first.state,
      ),
      isTrue,
    );
    final stale = first.state;
    await first.setAppearance(AppThemeAppearance.mistBlue);
    await first.setThemeMode(AppThemeMode.dark);
    expect(await first.apply(stale, expected: stale), isFalse);
    final second = ProviderContainer.test().read(
      themeControllerProvider.notifier,
    );
    await second.load();
    expect(second.state.matches(first.state), isTrue);
    expect(second.state.custom, raw);
    expect(
      await second.apply(
        second.state.copyWith(custom: raw.copyWith(enabled: false)),
        expected: second.state,
      ),
      isTrue,
    );
    final third = ProviderContainer.test().read(
      themeControllerProvider.notifier,
    );
    await third.load();
    expect(third.state.custom.copyWith(enabled: true), raw);
    expect(third.state.custom.resolve(Brightness.light), isNull);
    // 未经重新读取的其他入口不能覆盖。
    expect(
      await first.apply(
        first.state.copyWith(custom: const CustomPalette()),
        expected: first.state,
      ),
      isFalse,
    );
  });

  test('非法、未知格式不得影响其他外观设置或被静默覆盖', () async {
    final good = const CustomPalette().encode();
    for (final bad in [
      '{',
      '[]',
      good.replaceFirst('395b93', '333'),
      good.replaceFirst('395b93', '12345678'),
      good.replaceFirst('"version":1', '"version":2'),
      good.replaceFirst('true', '1'),
      good.replaceFirst('{', '{"new":1,'),
    ]) {
      expect(CustomPalette.tryParse(bad), isNull);
      SharedPreferences.setMockInitialValues({
        'app_theme_custom': bad,
        'app_theme_mode': 'dark',
      });
      final controller = ProviderContainer.test().read(
        themeControllerProvider.notifier,
      );
      await controller.load();
      expect(controller.state.mode, AppThemeMode.dark);
      expect(controller.state.custom.enabled, isFalse);
      await controller.setPalette(AppThemePalette.violet);
      expect(controller.state.palette, AppThemePalette.violet);
      expect(
        await controller.apply(
          controller.state.copyWith(custom: const CustomPalette()),
          expected: controller.state,
        ),
        isFalse,
      );
      expect(
        (await SharedPreferences.getInstance()).getString('app_theme_custom'),
        bad,
      );
    }
  });

  test('与网页预览的八位 sRGB 结果逐色一致', () {
    const raw = CustomPalette();
    final light = raw.resolve(Brightness.light)!;
    final dark = raw.resolve(Brightness.dark)!;
    expect(light.primary, const Color(0xff395b93));
    expect(light.expense, const Color(0xffab483c));
    expect(light.flowStart, const Color(0xff18263f));
    expect(light.flowEnd, const Color(0xff23385c));
    expect(dark.primary, const Color(0xff9eafca));
    expect(dark.income, const Color(0xff88b8ab));
    expect(dark.flowIncome, const Color(0xffb4d3cb));
    expect(dark.flowExpense, const Color(0xffe5c5c1));
  });

  test('极端色与四套材质组合仍能看清金额、收支卡、选中态和按钮', () {
    void readable(Color ink, Color background) {
      expect(
        AppAppearanceTokens.contrastBetween(ink, background),
        greaterThanOrEqualTo(4.5),
        reason: '$ink on $background',
      );
    }

    for (final c in const [
      Colors.white,
      Colors.black,
      Color(0xffffff00),
      Color(0xff00ffff),
      Color(0xff777777),
      Color(0xffff0080),
      Color(0xff1100ff),
    ]) {
      final custom = CustomPalette(primary: c, card: c, income: c, expense: c);
      for (final appearance in AppThemeAppearance.values) {
        for (final build in [AppTheme.lightTheme, AppTheme.darkTheme]) {
          final theme = build(AppThemePalette.teal, appearance, custom);
          final scheme = theme.colorScheme;
          final colors = theme.extension<AppFinanceColors>()!;
          expect(colors.brand, scheme.primary);
          expect(colors.seriesIncome, colors.income);
          expect(colors.seriesExpense, colors.expense);
          for (final surface in [
            scheme.surface,
            theme.scaffoldBackgroundColor,
            scheme.surfaceContainerHigh,
          ]) {
            for (final ink in [colors.income, colors.expense, colors.brand]) {
              readable(ink, surface);
            }
          }
          for (final stop in [colors.flowStart, colors.flowEnd]) {
            for (final ink in [
              colors.flowIncome,
              colors.flowExpense,
              colors.flowHighlight,
              Colors.white,
            ]) {
              readable(ink, stop);
            }
          }
          readable(scheme.onPrimaryContainer, scheme.primaryContainer);
          readable(scheme.onPrimary, scheme.primary);
          final style = theme.filledButtonTheme.style!;
          readable(
            style.foregroundColor!.resolve({})!,
            style.backgroundColor!.resolve({})!,
          );
        }
      }
    }
  });
}
