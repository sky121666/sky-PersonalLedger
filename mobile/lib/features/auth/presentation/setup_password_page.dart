import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/auth_flow_shell.dart';
import '../application/auth_controller.dart';
import 'setup_wizard.dart';

class SetupPasswordPage extends ConsumerStatefulWidget {
  const SetupPasswordPage({super.key});

  @override
  ConsumerState<SetupPasswordPage> createState() => _SetupPasswordPageState();
}

class _SetupPasswordPageState extends ConsumerState<SetupPasswordPage> {
  String? selected;

  @override
  Widget build(BuildContext context) {
    final authState = ref.watch(authControllerProvider);
    final isLoading = authState.stage == AuthStage.checking;
    final serverUrl = authState.serverUrl;
    final canStart =
        authState.stage == AuthStage.setupRequired &&
        authState.initialized == false &&
        serverUrl != null &&
        serverUrl.isNotEmpty;
    if (canStart && selected == serverUrl) {
      return SetupWizard(
        server: serverUrl,
        onExit: () => setState(() => selected = null),
        recheck: ref.read(authControllerProvider.notifier).bootstrap,
      );
    }

    return AuthFlowShell(
      icon: Icons.admin_panel_settings_outlined,
      title: '账本尚未初始化',
      subtitle: '请由部署管理员完成首次设置',
      primaryLabel: '首次使用',
      serverUrl: serverUrl,
      accentColor: AppTheme.financeColors(context).warning,
      footer: TextButton.icon(
        onPressed: isLoading
            ? null
            : ref.read(authControllerProvider.notifier).changeServer,
        icon: const Icon(Icons.swap_horiz),
        label: const Text('更换账本'),
      ),
      children: [
        if (canStart) ...[
          FilledButton(
            onPressed: () => setState(() => selected = serverUrl),
            child: const Text('在手机上初始化'),
          ),
          const SizedBox(height: 16),
        ],
        const Text('也可在浏览器打开部署时提供的初始化链接，按提示使用初始化令牌。其他用户请联系管理员。'),
        if (serverUrl != null && serverUrl.isNotEmpty) ...[
          const SizedBox(height: 16),
          OutlinedButton.icon(
            key: const ValueKey('auth-setup-copy-address'),
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: serverUrl));
              if (context.mounted) {
                ScaffoldMessenger.of(context)
                    .showSnackBar(const SnackBar(content: Text('账本地址已复制')));
              }
            },
            icon: const Icon(Icons.copy_outlined),
            label: const Text('复制账本地址'),
          ),
        ],
        const SizedBox(height: 12),
        OutlinedButton(
          key: const ValueKey('auth-setup-recheck-button'),
          onPressed: isLoading
              ? null
              : ref.read(authControllerProvider.notifier).bootstrap,
          child: Text(isLoading ? '正在检查…' : '已完成，重新检查'),
        ),
      ],
    );
  }
}
