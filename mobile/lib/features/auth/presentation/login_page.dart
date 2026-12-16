import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/auth_flow_shell.dart';
import '../application/auth_controller.dart';
import '../../family/presentation/report_pass_sheet.dart';
import '../../transactions/presentation/offline_capture_page.dart';

class LoginPage extends ConsumerStatefulWidget {
  const LoginPage({super.key});

  @override
  ConsumerState<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends ConsumerState<LoginPage> {
  final TextEditingController _passwordController = TextEditingController();
  bool _obscurePassword = true;
  String? _localError;
  final FocusNode _passwordFocusNode = FocusNode();

  @override
  void dispose() {
    _passwordController.dispose();
    _passwordFocusNode.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final password = _passwordController.text;
    if (password.isEmpty) {
      setState(() => _localError = '请输入密码');
      return;
    }

    setState(() => _localError = null);
    await ref.read(authControllerProvider.notifier).login(password);
  }

  @override
  Widget build(BuildContext context) {
    final authState = ref.watch(authControllerProvider);
    final isLoading = authState.stage == AuthStage.checking;
    final errorText = _localError ?? authState.errorMessage;

    return AuthFlowShell(
      icon: Icons.lock_outline,
      title: '账本解锁',
      subtitle: '',
      primaryLabel: '登录',
      serverUrl: authState.serverUrl,
      accentColor: AppTheme.financeColors(context).asset,
      footer: Wrap(
        alignment: WrapAlignment.center,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          const OfflineCaptureButton(),
          const ReportPassButton(),
          TextButton.icon(
            onPressed: isLoading
                ? null
                : ref.read(authControllerProvider.notifier).changeServer,
            icon: const Icon(Icons.swap_horiz),
            label: const Text('更换账本'),
          ),
        ],
      ),
      children: [
        TextField(
          key: const ValueKey('auth-login-password-field'),
          controller: _passwordController,
          focusNode: _passwordFocusNode,
          autofocus: false,
          autocorrect: false,
          enableSuggestions: false,
          autofillHints: const [AutofillHints.password],
          obscureText: _obscurePassword,
          decoration: authFlowInputDecoration(
            context,
            labelText: '密码',
            errorText: errorText,
            prefixIcon: const Icon(Icons.password_outlined),
            suffixIcon: IconButton(
              key: const ValueKey('auth-login-password-visibility-toggle'),
              tooltip: _obscurePassword ? '显示密码' : '隐藏密码',
              onPressed: () => setState(() {
                _obscurePassword = !_obscurePassword;
              }),
              icon: Icon(
                _obscurePassword ? Icons.visibility : Icons.visibility_off,
              ),
            ),
          ),
          keyboardType: TextInputType.visiblePassword,
          textInputAction: TextInputAction.done,
          onSubmitted: (_) => isLoading ? null : _submit(),
          onTapOutside: (_) => FocusScope.of(context).unfocus(),
        ),
        const SizedBox(height: 16),
        SizedBox(
          height: 48,
          child: FilledButton.icon(
            key: const ValueKey('auth-login-submit-button'),
            onPressed: isLoading ? null : _submit,
            icon: isLoading
                ? const SizedBox.square(
                    dimension: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.login),
            label: const Text('登录'),
          ),
        ),
      ],
    );
  }
}
