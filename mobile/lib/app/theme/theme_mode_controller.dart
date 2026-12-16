import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app_theme.dart';

final themeControllerProvider =
    NotifierProvider<ThemeController, AppThemeSettings>(ThemeController.new);

enum AppThemeMode { system, light, dark }

class AppThemeSettings {
  const AppThemeSettings({
    this.mode = AppThemeMode.system,
    this.palette = AppThemePalette.teal,
    this.appearance = AppThemeAppearance.classic,
    this.custom = const CustomPalette(enabled: false),
  });

  final AppThemeMode mode;
  final AppThemePalette palette;
  final AppThemeAppearance appearance;
  final CustomPalette custom;

  bool matches(AppThemeSettings other) =>
      mode == other.mode &&
      palette == other.palette &&
      appearance == other.appearance &&
      custom == other.custom;

  AppThemeSettings copyWith({
    AppThemeMode? mode,
    AppThemePalette? palette,
    AppThemeAppearance? appearance,
    CustomPalette? custom,
  }) {
    return AppThemeSettings(
      mode: mode ?? this.mode,
      palette: palette ?? this.palette,
      appearance: appearance ?? this.appearance,
      custom: custom ?? this.custom,
    );
  }
}

class ThemeController extends Notifier<AppThemeSettings> {
  @override
  AppThemeSettings build() {
    final lifecycle = ref;
    Future.microtask(() {
      if (lifecycle.mounted) return load();
    });
    return const AppThemeSettings();
  }

  static const _modeKey = 'app_theme_mode';
  static const _paletteKey = 'app_theme_palette';
  static const _appearanceKey = 'app_theme_appearance';
  static const _customKey = 'app_theme_custom';
  bool _saving = false;

  /// 读取本机保存的主题偏好。
  Future<void> load() async {
    final initial = state;
    try {
      final preferences = await SharedPreferences.getInstance();
      if (!ref.mounted || _saving || !identical(initial, state)) return;
      final mode = _themeModeFromName(preferences.getString(_modeKey));
      final palette = AppThemePalette.fromId(
        preferences.getString(_paletteKey),
      );
      // 旧版本只保存了模式与主色；缺失外观时保持经典外观，不改变既有观感。
      final appearance = AppThemeAppearance.fromId(
        preferences.getString(_appearanceKey),
      );
      final raw = preferences.get(_customKey);
      state = AppThemeSettings(
        custom:
            (raw is String ? CustomPalette.tryParse(raw) : null) ??
            const CustomPalette(enabled: false),
        mode: mode,
        palette: palette,
        appearance: appearance,
      );
    } catch (_) {
      // 保留默认值或已应用的主题。
    }
  }

  /// 切换应用主题模式。
  Future<void> setThemeMode(AppThemeMode mode) async {
    await apply(state.copyWith(mode: mode), expected: state);
  }

  /// 切换应用主题色。
  Future<void> setPalette(AppThemePalette palette) async {
    await apply(state.copyWith(palette: palette), expected: state);
  }

  /// 切换整套外观。
  Future<void> setAppearance(AppThemeAppearance appearance) async {
    await apply(state.copyWith(appearance: appearance), expected: state);
  }

  /// 只接受基于当前版本的草稿，全部写入成功后一次通知所有入口。
  Future<bool> apply(
    AppThemeSettings next, {
    required AppThemeSettings expected,
  }) async {
    if (_saving || !identical(state, expected)) return false;
    _saving = true;
    try {
      final preferences = await SharedPreferences.getInstance();
      final changed = next.custom != expected.custom;
      // 切换普通外观不覆盖未知格式的自选色。旧草稿也不能覆盖已更新的颜色。
      if (changed) {
        final raw = preferences.get(_customKey);
        if (raw != null &&
            (raw is! String ||
                CustomPalette.tryParse(raw) != expected.custom)) {
          return false;
        }
      }
      final previous = <String, String?>{};
      try {
        for (final entry in {
          _modeKey: next.mode.name,
          _paletteKey: next.palette.id,
          _appearanceKey: next.appearance.id,
          if (changed) _customKey: next.custom.encode(),
        }.entries) {
          final old = preferences.getString(entry.key);
          if (old == entry.value) continue;
          // SharedPreferences 在平台返回结果前已修改缓存。
          previous[entry.key] = old;
          if (!await preferences.setString(entry.key, entry.value)) {
            throw StateError('Theme preference write failed');
          }
        }
      } catch (_) {
        for (final entry in previous.entries) {
          try {
            final value = entry.value;
            if (value == null) {
              await preferences.remove(entry.key);
            } else {
              await preferences.setString(entry.key, value);
            }
          } catch (_) {
            // 单项恢复失败时继续恢复其余偏好。
          }
        }
        return false;
      }
      if (ref.mounted) state = next;
      return true;
    } catch (_) {
      return false;
    } finally {
      _saving = false;
    }
  }

  AppThemeMode _themeModeFromName(String? value) {
    return AppThemeMode.values.firstWhere(
      (mode) => mode.name == value,
      orElse: () => AppThemeMode.system,
    );
  }
}
