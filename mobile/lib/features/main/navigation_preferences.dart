import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../app/router/app_route_paths.dart';
import '../../core/providers/core_providers.dart';
import '../home/data/home_preset.dart';

enum ShellDestination {
  home(
    'home',
    '首页',
    Icons.home_outlined,
    branch: 0,
    active: Icons.home_rounded,
  ),
  transactions(
    'transactions',
    '明细',
    Icons.receipt_long_outlined,
    branch: 1,
    active: Icons.receipt_long_rounded,
  ),
  statistics(
    'statistics',
    '统计',
    Icons.bar_chart_outlined,
    branch: 2,
    active: Icons.bar_chart_rounded,
  ),
  budgets('budgets', '预算', Icons.savings_outlined, path: AppRoutePaths.budgets),
  accounts(
    'accounts',
    '账户',
    Icons.account_balance_wallet_outlined,
    path: AppRoutePaths.accounts,
  ),
  reminders(
    'reminders',
    '负债',
    Icons.credit_card_outlined,
    path: AppRoutePaths.debt,
  ),
  lendings(
    'lendings',
    '借贷',
    Icons.handshake_outlined,
    path: AppRoutePaths.lendings,
  ),
  family('family', '家庭', Icons.people_outline, path: AppRoutePaths.family),
  inventory(
    'inventory',
    '物品',
    Icons.inventory_2_outlined,
    path: AppRoutePaths.inventory,
  ),
  ai(
    'ai',
    'AI',
    Icons.auto_awesome_outlined,
    path: AppRoutePaths.aiReports,
    title: 'AI 分析',
  ),
  report(
    'report',
    '报告',
    Icons.assessment_outlined,
    path: AppRoutePaths.yearlyReport,
  ),
  categories(
    'categories',
    '分类',
    Icons.category_outlined,
    path: AppRoutePaths.categories,
  ),
  tags('tags', '标签', Icons.sell_outlined, path: AppRoutePaths.tags),
  templates(
    'templates',
    '模板',
    Icons.copy_outlined,
    path: AppRoutePaths.templates,
  ),
  logs(
    'account-logs',
    '流水',
    Icons.list_alt_outlined,
    path: AppRoutePaths.accountLogs,
    title: '账户明细',
  ),
  profile(
    'profile',
    '功能',
    Icons.grid_view_outlined,
    branch: 3,
    active: Icons.grid_view_rounded,
  );

  const ShellDestination(
    this.id,
    this.label,
    this.icon, {
    this.branch,
    this.path,
    IconData? active,
    String? title,
  }) : assert((branch == null) != (path == null)),
       selectedIcon = active ?? icon,
       title = title ?? label;

  final String id, label, title;
  final IconData icon, selectedIcon;
  final int? branch;
  final String? path;
  static const defaults = [transactions, statistics];
  static final choices = values
      .where((d) => d != home && d != profile)
      .toList(growable: false);
}

// Share the verified profile lookup with Home. A session change replaces both
// providers, so a pending read cannot publish into another user's shell.
final navigationKeyProvider = Provider.autoDispose<String?>((ref) {
  final client = ref.watch(ledgerApiClientProvider);
  ref.watch(homePresetProvider);
  final owner = ref.watch(homePresetProvider.notifier).ownerId;
  return navigationKey(client.dio.options.baseUrl, owner);
});

String? navigationKey(String server, int? owner) {
  final uri = Uri.tryParse(server.trim());
  if (owner == null ||
      owner <= 0 ||
      uri == null ||
      uri.host.isEmpty ||
      !{'http', 'https'}.contains(uri.scheme) ||
      uri.hasQuery ||
      uri.hasFragment ||
      uri.userInfo.isNotEmpty) {
    return null;
  }
  final base = uri.toString().replaceFirst(RegExp(r'/+$'), '');
  return 'main_navigation.${base64Url.encode(utf8.encode(base))}.$owner';
}

final navigationPreferencesProvider = FutureProvider.autoDispose
    .family<NavigationPreferences, String>((ref, key) async {
      final prefs = await SharedPreferences.getInstance();
      return NavigationPreferences.parse(prefs.get(key));
    });

class NavigationPreferences {
  const NavigationPreferences({
    this.slots = ShellDestination.defaults,
    this.readOnly = false,
  });
  final List<ShellDestination> slots;
  final bool readOnly;
  static const version = 1;

  static NavigationPreferences parse(Object? raw) {
    if (raw is! String) return const NavigationPreferences();
    final Object? data;
    try {
      data = jsonDecode(raw);
    } on FormatException {
      return const NavigationPreferences();
    }
    if (data is! Map) return const NavigationPreferences();
    final schema = data['version'];
    if (schema != version) {
      return NavigationPreferences(
        readOnly: schema != null && (schema is! num || schema > version),
      );
    }
    final ids = data['slots'];
    if (ids is! List || ids.length != 2 || ids.first == ids.last) {
      return const NavigationPreferences();
    }
    final slots = <ShellDestination>[];
    for (final id in ids) {
      final entry = ShellDestination.choices
          .where((d) => d.id == id)
          .firstOrNull;
      if (entry == null) return const NavigationPreferences();
      slots.add(entry);
    }
    return NavigationPreferences(slots: List.unmodifiable(slots));
  }

  static Future<bool> save(String key, List<ShellDestination> slots) async {
    if (slots.length != 2 ||
        slots.first == slots.last ||
        !slots.every(ShellDestination.choices.contains)) {
      return false;
    }
    final raw = jsonEncode({
      'version': version,
      'slots': slots.map((d) => d.id).toList(),
    });
    try {
      final prefs = await SharedPreferences.getInstance();
      if (parse(prefs.get(key)).readOnly) return false;
      try {
        if (await prefs.setString(key, raw)) return true;
      } catch (_) {
        // 平台写入失败时不可从缓存中应用未保存的导航。
      }
      await prefs.reload();
      return false;
    } catch (_) {
      return false;
    }
  }
}
