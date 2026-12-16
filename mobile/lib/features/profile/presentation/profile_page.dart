import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/router/app_route_paths.dart';
import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/adaptive_page_container.dart';
import '../../../app/widgets/app_state_views.dart';
import '../../../app/widgets/finance_dashboard_widgets.dart';
import '../../../app/widgets/premium_surface.dart';
import '../../auth/application/auth_controller.dart';
import '../../main/navigation_preferences.dart';
import '../../main/presentation/main_shell_page.dart';
import 'appearance_panel.dart';

class ProfilePage extends ConsumerWidget {
  const ProfilePage({super.key});

  /// 构建功能入口和主题设置。
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final navigation = ShellNavigation.maybeOf(context);
    final sections = [
      _SettingsSection(
        title: '日常账本',
        accentColor: colorScheme.primary,
        childrenBuilder: () => [
          if (navigation != null)
            for (final entry in ShellDestination.defaults)
              if (!navigation.slots.contains(entry))
                _SettingsEntry(
                  icon: entry.icon,
                  title: entry.label,
                  onTap: () => navigation.openTab(entry.branch!),
                ),
          _SettingsEntry(
            icon: Icons.account_balance_wallet_outlined,
            title: '账户',
            onTap: () => context.push(AppRoutePaths.accounts),
          ),
          _SettingsEntry(
            icon: Icons.receipt_long_outlined,
            title: '账户明细',
            onTap: () => context.push(AppRoutePaths.accountLogs),
          ),
          _SettingsEntry(
            icon: Icons.insights_rounded,
            title: '扩展净值',
            onTap: () => context.push(AppRoutePaths.netWorth),
          ),
          _SettingsEntry(
            icon: Icons.inventory_2_outlined,
            title: '物品',
            onTap: () => context.push(AppRoutePaths.inventory),
          ),
          _SettingsEntry(
            icon: Icons.category_outlined,
            title: '分类',
            onTap: () => context.push(AppRoutePaths.categories),
          ),
          _SettingsEntry(
            icon: Icons.label_outline,
            title: '标签',
            onTap: () => context.push(AppRoutePaths.tags),
          ),
          _SettingsEntry(
            icon: Icons.bolt_outlined,
            title: '快捷模板',
            onTap: () => context.push(AppRoutePaths.templates),
          ),
          _SettingsEntry(
            icon: Icons.diversity_3_outlined,
            title: '家庭成员',
            onTap: () => context.push(AppRoutePaths.family),
          ),
        ],
      ),
      _SettingsSection(
        title: '计划与往来',
        accentColor: financeColors.warning,
        childrenBuilder: () => [
          _SettingsEntry(
            icon: Icons.savings_outlined,
            title: '预算',
            onTap: () => context.push(AppRoutePaths.budgets),
          ),
          _SettingsEntry(
            icon: Icons.credit_card_rounded,
            title: '负债管理',
            onTap: () => context.push(AppRoutePaths.debt),
          ),
          _SettingsEntry(
            icon: Icons.notifications_active_outlined,
            title: '负债提醒',
            onTap: () => context.push(AppRoutePaths.reminders),
          ),
          _SettingsEntry(
            icon: Icons.handshake_outlined,
            title: '借贷往来',
            onTap: () => context.push(AppRoutePaths.lendings),
          ),
        ],
      ),
      _SettingsSection(
        title: '智能与数据',
        accentColor: colorScheme.secondary,
        childrenBuilder: () => [
          _SettingsEntry(
            icon: Icons.auto_awesome_outlined,
            title: 'AI 分析',
            onTap: () => context.push(AppRoutePaths.aiReports),
          ),
          _SettingsEntry(
            icon: Icons.flash_on_outlined,
            title: '智能快记',
            onTap: () => context.push(AppRoutePaths.smartQuickLedger),
          ),
          _SettingsEntry(
            icon: Icons.summarize_outlined,
            title: '年度报告',
            onTap: () => context.push(AppRoutePaths.yearlyReport),
          ),
          _SettingsEntry(
            icon: Icons.storage_outlined,
            title: '数据备份',
            onTap: () => context.push(AppRoutePaths.dataManagement),
          ),
        ],
      ),
      _SettingsSection(
        title: '安全与数据',
        accentColor: colorScheme.onSurfaceVariant,
        childrenBuilder: () => [
          _SettingsEntry(
            icon: Icons.manage_accounts_outlined,
            title: '个人资料',
            onTap: () => context.push(AppRoutePaths.profileSettings),
          ),
          _SettingsEntry(
            icon: Icons.notifications_none_outlined,
            title: '通知设置',
            onTap: () => context.push(AppRoutePaths.notifications),
          ),
          _SettingsEntry(
            icon: Icons.vpn_key_outlined,
            title: '设备授权',
            onTap: () => context.push(AppRoutePaths.apiTokens),
          ),
          _SettingsEntry(
            icon: Icons.security_outlined,
            title: '账号安全',
            onTap: () => context.push(AppRoutePaths.securitySettings),
          ),
          _SettingsEntry(
            icon: Icons.swap_horiz,
            title: '更换账本',
            onTap: () => _confirmChangeServer(context, ref),
          ),
          _SettingsEntry(
            key: const ValueKey('profile-logout'),
            icon: Icons.logout_rounded,
            title: '退出登录',
            onTap: () => _confirmLogout(context, ref),
          ),
        ],
      ),
    ];

    return Scaffold(
      appBar: AppBar(
        title: const Text('功能'),
        toolbarHeight: 56,
        centerTitle: false,
        titleSpacing: 16,
        titleTextStyle: Theme.of(context).textTheme.titleLarge?.copyWith(
          color: colorScheme.onSurface,
          fontWeight: FontWeight.w700,
          letterSpacing: -0.5,
        ),
        actions: [
          if (navigation != null)
            IconButton(
              key: const ValueKey('main-shell-customize'),
              onPressed: navigation.customize,
              icon: Icon(
                Icons.tune_rounded,
                size: 21,
                color: colorScheme.onSurfaceVariant,
              ),
              tooltip: '自定义导航',
            ),
          const SizedBox(width: 8),
        ],
      ),
      body: AdaptivePageContainer(
        bottomSafeArea: false,
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final wide =
                constraints.maxWidth >= 720 &&
                MediaQuery.textScalerOf(context).scale(14) <= 18;
            return ListView(
              padding: EdgeInsets.only(
                bottom: MediaQuery.paddingOf(context).bottom + 16,
              ),
              children: [
                if (wide)
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (var side = 0; side < 2; side++) ...[
                        if (side == 1) const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            children: [
                              for (var i = side; i < sections.length; i += 2)
                                Padding(
                                  padding: const EdgeInsets.only(bottom: 12),
                                  child: sections[i],
                                ),
                            ],
                          ),
                        ),
                      ],
                    ],
                  )
                else
                  for (final section in sections)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: section,
                    ),
                const AppearancePanel(),
              ],
            );
          },
        ),
      ),
    );
  }

  /// 展示退出确认弹窗。
  Future<void> _confirmLogout(BuildContext context, WidgetRef ref) async {
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: '确认退出',
      message: '下次需要重新登录。',
      confirmText: '退出',
      isDanger: true,
    );
    if (!confirmed) {
      return;
    }
    await ref.read(authControllerProvider.notifier).logout();
  }

  /// 展示更换账本确认弹窗。
  Future<void> _confirmChangeServer(BuildContext context, WidgetRef ref) async {
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: '更换账本',
      message: '需要重新登录。',
      confirmText: '更换',
      isDanger: true,
    );
    if (!confirmed) {
      return;
    }
    await ref.read(authControllerProvider.notifier).changeServer();
  }
}

class _SettingsSection extends StatelessWidget {
  const _SettingsSection({
    required this.title,
    required this.accentColor,
    required this.childrenBuilder,
  });

  final String title;
  final Color accentColor;
  final List<Widget> Function() childrenBuilder;

  @override
  Widget build(BuildContext context) {
    final children = childrenBuilder();
    return PremiumSurface(
      key: ValueKey('profile-section-$title'),
      accentColor: accentColor,
      padding: const EdgeInsets.fromLTRB(16, 14, 8, 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: Theme.of(context).textTheme.titleMedium
                ?.copyWith(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 6),
          LayoutBuilder(
            builder: (context, constraints) {
              final twoColumns =
                  constraints.maxWidth >= 300 &&
                  MediaQuery.textScalerOf(context).scale(14) <= 17;
              final width = twoColumns
                  ? (constraints.maxWidth - 12) / 2
                  : constraints.maxWidth;
              return IconTheme.merge(
                data: IconThemeData(color: accentColor),
                child: Wrap(
                  spacing: 12,
                  children: [
                    for (final entry in children)
                      SizedBox(width: width, child: entry),
                  ],
                ),
              );
            },
          ),
        ],
      ),
    );
  }
}

class _SettingsEntry extends StatelessWidget {
  const _SettingsEntry({
    super.key,
    required this.icon,
    required this.title,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Semantics(
      button: true,
      label: title,
      onTap: onTap,
      child: ExcludeSemantics(
        child: Material(
          key: ValueKey('profile-entry-$title'),
          color: Colors.transparent,
          child: InkWell(
            borderRadius: BorderRadius.circular(10),
            onTap: onTap,
            hoverColor: colorScheme.primary.withValues(alpha: 0.05),
            focusColor: colorScheme.primary.withValues(alpha: 0.07),
            splashColor: colorScheme.primary.withValues(alpha: 0.07),
            highlightColor: colorScheme.primary.withValues(alpha: 0.04),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 56),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(0, 7, 4, 7),
                child: Row(
                  children: [
                    IconBadge(
                      icon: icon,
                      color: IconTheme.of(context).color ?? colorScheme.primary,
                      size: 34,
                      iconSize: 18,
                      tinted: true,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          color: colorScheme.onSurface,
                          fontWeight: FontWeight.w500,
                          letterSpacing: -0.1,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
