import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../features/security/data/device_protection_store.dart';
import '../features/security/presentation/device_protection.dart';
import 'router/app_router.dart';
import 'shortcuts/ledger_shortcuts.dart';
import 'theme/app_theme.dart';
import 'theme/theme_mode_controller.dart';
import 'widgets/secure_storage_upgrade_banner.dart';

class PersonalLedgerApp extends ConsumerWidget {
  const PersonalLedgerApp({super.key});

  /// 构建个人记账应用入口并接入主题模式。
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final themeSettings = ref.watch(themeControllerProvider);
    return MaterialApp.router(
      title: '个人记账',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.lightTheme(
        themeSettings.palette,
        themeSettings.appearance,
        themeSettings.custom,
      ),
      darkTheme: AppTheme.darkTheme(
        themeSettings.palette,
        themeSettings.appearance,
        themeSettings.custom,
      ),
      themeAnimationDuration: AppTheme.themeAnimationDuration,
      themeAnimationCurve: AppTheme.themeAnimationCurve,
      themeMode: switch (themeSettings.mode) {
        AppThemeMode.system => ThemeMode.system,
        AppThemeMode.light => ThemeMode.light,
        AppThemeMode.dark => ThemeMode.dark,
      },
      routerConfig: ref.watch(appRouterProvider),
      builder: (context, child) => DeviceProtectionGate(
        store: ref.watch(deviceProtectionStoreProvider),
        child: LedgerShortcuts(
          child: SecureStorageUpgradeBanner(child: child!),
        ),
      ),
    );
  }
}
