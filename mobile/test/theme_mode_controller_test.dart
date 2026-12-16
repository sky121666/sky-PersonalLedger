import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/app/theme/theme_mode_controller.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('ThemeController 外观偏好', () {
    test('未保存偏好时使用经典外观和跟随系统', () async {
      SharedPreferences.setMockInitialValues({});
      final controller = ProviderContainer.test().read(
        themeControllerProvider.notifier,
      );
      await controller.load();

      expect(controller.state.mode, AppThemeMode.system);
      expect(controller.state.palette, AppThemePalette.teal);
      expect(controller.state.appearance, AppThemeAppearance.classic);
    });

    test('切换整套外观会持久化并在重启后恢复', () async {
      SharedPreferences.setMockInitialValues({});
      final controller = ProviderContainer.test().read(
        themeControllerProvider.notifier,
      );
      await controller.load();

      await controller.setAppearance(AppThemeAppearance.smokyRose);
      await controller.setPalette(AppThemePalette.violet);
      await controller.setThemeMode(AppThemeMode.dark);

      expect(controller.state.appearance, AppThemeAppearance.smokyRose);
      final preferences = await SharedPreferences.getInstance();
      expect(preferences.getString('app_theme_appearance'), 'smoky-rose');
      expect(preferences.getString('app_theme_palette'), 'violet');
      expect(preferences.getString('app_theme_mode'), AppThemeMode.dark.name);

      final restored = ProviderContainer.test().read(
        themeControllerProvider.notifier,
      );
      await restored.load();
      expect(restored.state.appearance, AppThemeAppearance.smokyRose);
      expect(restored.state.palette, AppThemePalette.violet);
      expect(restored.state.mode, AppThemeMode.dark);
    });

    test('旧版只保存模式与主色时保持经典外观', () async {
      SharedPreferences.setMockInitialValues({
        'app_theme_mode': 'light',
        'app_theme_palette': 'obsidian',
      });
      final controller = ProviderContainer.test().read(
        themeControllerProvider.notifier,
      );
      await controller.load();

      expect(controller.state.mode, AppThemeMode.light);
      // 旧的 16 色标识继续归并到六套可选主色。
      expect(controller.state.palette, AppThemePalette.plasma);
      expect(controller.state.appearance, AppThemeAppearance.classic);
    });

    test('未知外观标识回落到经典外观', () async {
      SharedPreferences.setMockInitialValues({
        'app_theme_appearance': 'midnight-gold',
      });
      final controller = ProviderContainer.test().read(
        themeControllerProvider.notifier,
      );
      await controller.load();

      expect(controller.state.appearance, AppThemeAppearance.classic);
    });

    test('四套外观都能完整往返持久化', () async {
      for (final appearance in AppThemeAppearance.values) {
        SharedPreferences.setMockInitialValues({});
        final controller = ProviderContainer.test().read(
          themeControllerProvider.notifier,
        );
        await controller.load();
        await controller.setAppearance(appearance);

        final restored = ProviderContainer.test().read(
          themeControllerProvider.notifier,
        );
        await restored.load();
        expect(restored.state.appearance, appearance);
      }
    });
  });
}
