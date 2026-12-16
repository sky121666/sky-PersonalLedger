import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/providers/core_providers.dart';

import '../../features/account_logs/presentation/account_log_page.dart';
import '../../features/accounts/presentation/accounts_page.dart';
import '../../features/api_tokens/presentation/api_token_page.dart';
import '../../features/auth/application/auth_controller.dart';
import '../../features/auth/presentation/login_page.dart';
import '../../features/auth/presentation/setup_password_page.dart';
import '../../features/bootstrap/presentation/bootstrap_page.dart';
import '../../features/budgets/presentation/budget_page.dart';
import '../../features/categories/presentation/categories_page.dart';
import '../../features/data_management/presentation/data_management_page.dart';
import '../../features/ai/presentation/ai_reports_page.dart';
import '../../features/family/presentation/family_page.dart';
import '../../features/debt/presentation/debt_page.dart';
import '../../features/inventory/presentation/inventory_page.dart';
import '../../features/net_worth/presentation/net_worth_page.dart';
import '../../features/home/presentation/home_page.dart';
import '../../features/lendings/presentation/lending_page.dart';
import '../../features/main/presentation/main_shell_page.dart';
import '../../features/notifications/presentation/notification_settings_page.dart';
import '../../features/profile/presentation/profile_page.dart';
import '../../features/profile/presentation/profile_settings_page.dart';
import '../../features/reminders/presentation/reminder_page.dart';
import '../../features/reports/presentation/yearly_report_page.dart';
import '../../features/server_config/presentation/server_config_page.dart';
import '../../features/security/presentation/security_settings_page.dart';
import '../../features/smart_quick_ledger/presentation/smart_quick_ledger_page.dart';
import '../../features/statistics/presentation/mobile_statistics_page.dart';
import '../../features/tags/presentation/tag_page.dart';
import '../../features/templates/presentation/template_page.dart';
import '../../features/transactions/data/transaction_models.dart';
import '../../features/transactions/presentation/quick_transaction_page.dart';
import '../../features/transactions/presentation/transaction_details_page.dart';
import 'app_route_paths.dart';

final appRouterProvider = Provider<GoRouter>((ref) {
  ref.watch(ledgerDataRevisionProvider);
  final refreshNotifier = _RouterRefreshNotifier(ref);

  final router = GoRouter(
    initialLocation: AppRoutePaths.bootstrap,
    refreshListenable: refreshNotifier,
    redirect: (context, state) {
      final authState = ref.read(authControllerProvider);
      final location = state.matchedLocation;

      return switch (authState.stage) {
        AuthStage.checking =>
          location == AppRoutePaths.bootstrap ? null : AppRoutePaths.bootstrap,
        AuthStage.serverRequired =>
          location == AppRoutePaths.serverConfig
              ? null
              : AppRoutePaths.serverConfig,
        AuthStage.setupRequired =>
          location == AppRoutePaths.setupPassword
              ? null
              : AppRoutePaths.setupPassword,
        AuthStage.loginRequired =>
          location == AppRoutePaths.login ? null : AppRoutePaths.login,
        AuthStage.authenticated => _redirectAuthenticated(location),
      };
    },
    routes: [
      GoRoute(
        path: AppRoutePaths.bootstrap,
        builder: (context, state) => const BootstrapPage(),
      ),
      GoRoute(
        path: AppRoutePaths.serverConfig,
        builder: (context, state) => const ServerConfigPage(),
      ),
      GoRoute(
        path: AppRoutePaths.setupPassword,
        builder: (context, state) => const SetupPasswordPage(),
      ),
      GoRoute(
        path: AppRoutePaths.login,
        builder: (context, state) => const LoginPage(),
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) =>
            MainShellPage(navigationShell: navigationShell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutePaths.home,
                builder: (context, state) => const HomePage(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutePaths.transactions,
                builder: (context, state) => const TransactionDetailsPage(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutePaths.statistics,
                builder: (context, state) => const MobileStatisticsPage(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutePaths.profile,
                builder: (context, state) => const ProfilePage(),
              ),
            ],
          ),
        ],
      ),
      GoRoute(
        path: AppRoutePaths.quickTransaction,
        builder: (context, state) => QuickTransactionPage(
          editingTransaction: state.extra is TransactionItem
              ? state.extra! as TransactionItem
              : null,
        ),
      ),
      GoRoute(
        path: AppRoutePaths.inventory,
        builder: (context, state) =>
            InventoryPage(initialTab: state.uri.queryParameters['tab']),
      ),
      GoRoute(
        path: AppRoutePaths.netWorth,
        builder: (context, state) => const NetWorthPage(),
      ),
      GoRoute(
        path: AppRoutePaths.debt,
        builder: (context, state) => const DebtPage(),
      ),
      GoRoute(
        path: AppRoutePaths.accounts,
        builder: (context, state) => const AccountsPage(),
      ),
      GoRoute(
        path: AppRoutePaths.accountLogs,
        builder: (context, state) => const AccountLogPage(),
      ),
      GoRoute(
        path: AppRoutePaths.profileSettings,
        builder: (context, state) => const ProfileSettingsPage(),
      ),
      GoRoute(
        path: '${AppRoutePaths.accountLogs}/:accountId',
        builder: (context, state) => AccountLogPage(
          accountId: state.pathParameters['accountId'],
          account: state.extra is AccountLogPageAccount
              ? (state.extra! as AccountLogPageAccount).account
              : null,
        ),
      ),
      GoRoute(
        path: AppRoutePaths.apiTokens,
        builder: (context, state) => const ApiTokenPage(),
      ),
      GoRoute(
        path: AppRoutePaths.securitySettings,
        builder: (context, state) => const SecuritySettingsPage(),
      ),
      GoRoute(
        path: AppRoutePaths.tags,
        builder: (context, state) => const TagPage(),
      ),
      GoRoute(
        path: AppRoutePaths.templates,
        builder: (context, state) => const TemplatePage(),
      ),
      GoRoute(
        path: AppRoutePaths.categories,
        builder: (context, state) => const CategoriesPage(),
      ),
      GoRoute(
        path: AppRoutePaths.budgets,
        builder: (context, state) => const BudgetPage(),
      ),
      GoRoute(
        path: AppRoutePaths.reminders,
        builder: (context, state) => const ReminderPage(),
      ),
      GoRoute(
        path: AppRoutePaths.lendings,
        builder: (context, state) => const LendingPage(),
      ),
      GoRoute(
        path: AppRoutePaths.notifications,
        builder: (context, state) => const NotificationSettingsPage(),
      ),
      GoRoute(
        path: AppRoutePaths.smartQuickLedger,
        builder: (context, state) =>
            SmartQuickLedgerPage(takeSharedImage: state.extra == true),
      ),
      GoRoute(
        path: AppRoutePaths.dataManagement,
        builder: (context, state) => const DataManagementPage(),
      ),
      GoRoute(
        path: AppRoutePaths.yearlyReport,
        builder: (context, state) => const YearlyReportPage(),
      ),
      GoRoute(
        path: AppRoutePaths.family,
        builder: (context, state) => const FamilyPage(),
      ),
      GoRoute(
        path: AppRoutePaths.aiReports,
        builder: (context, state) => AIReportsPage(
          providersOnly: state.uri.queryParameters['view'] == 'providers',
        ),
      ),
    ],
  );
  ref.onDispose(() {
    router.dispose();
    refreshNotifier.dispose();
  });
  return router;
});

String? _redirectAuthenticated(String location) {
  final authOnlyRoutes = {
    AppRoutePaths.bootstrap,
    AppRoutePaths.serverConfig,
    AppRoutePaths.setupPassword,
    AppRoutePaths.login,
  };
  return authOnlyRoutes.contains(location) ? AppRoutePaths.home : null;
}

class _RouterRefreshNotifier extends ChangeNotifier {
  _RouterRefreshNotifier(Ref ref) {
    _removeListener = ref.listen<AuthState>(authControllerProvider, (_, _) {
      notifyListeners();
    }).close;
  }

  late final void Function() _removeListener;

  @override
  void dispose() {
    _removeListener();
    super.dispose();
  }
}
