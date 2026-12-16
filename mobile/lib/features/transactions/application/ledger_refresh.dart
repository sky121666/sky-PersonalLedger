import 'package:flutter_riverpod/misc.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/providers/core_providers.dart';
import '../../accounts/application/account_controller.dart';
import '../../budgets/data/budget_repository.dart';
import '../../family/data/family_repository.dart';
import '../../home/data/home_repository.dart';
import '../../net_worth/data/net_worth_repository.dart';
import '../../statistics/data/statistics_repository.dart';
import 'transaction_list_controller.dart';

// A filtered drilldown should refresh without discarding the current filters.
final transactionDrilldownRevisionProvider = Provider<Object>(
  (ref) => Object(),
);

void invalidateLedgerMutationProviders(
  void Function(ProviderOrFamily provider) invalidateProvider,
) {
  invalidateProvider(transactionListControllerProvider);
  invalidateProvider(transactionDrilldownRevisionProvider);
  invalidateProvider(accountListControllerProvider);
  invalidateProvider(homeSummaryProvider);
  invalidateProvider(homeSummaryByPeriodProvider);
  invalidateProvider(homeDateTransactionsProvider);
  invalidateProvider(statisticsDashboardProvider);
  invalidateProvider(statisticsPreviousTrendProvider);
  invalidateProvider(budgetDashboardProvider);
  invalidateProvider(memberBudgetsProvider);
  invalidateProvider(familySummaryProvider);
  invalidateProvider(familySummaryByPeriodProvider);
  invalidateProvider(familyStatisticsProvider);
  invalidateProvider(familyStatisticsByPeriodProvider);
  invalidateProvider(assetTrendProvider);
  invalidateProvider(netWorthSnapshotProvider);
}

// Keep a refresh callback alive across page disposal, while revoking it when
// the authenticated session or restored ledger changes.
final ledgerMutationRefreshProvider = Provider<void Function()>((ref) {
  ref.watch(ledgerSessionRevisionProvider);
  ref.watch(ledgerDataRevisionProvider);
  var current = true;
  ref.onDispose(() => current = false);
  return () {
    if (current) invalidateLedgerMutationProviders(ref.invalidate);
  };
});

// Create a request-bound completion before awaiting restore. Page disposal
// does not revoke it; session/data replacement and container disposal do.
final ledgerRestoreCompletionProvider = Provider<bool Function() Function()>((
  ref,
) {
  ref.watch(ledgerSessionRevisionProvider);
  ref.watch(ledgerDataRevisionProvider);
  var current = true;
  ref.onDispose(() => current = false);
  return () {
    var completed = false;
    return () {
      if (!current || completed) return false;
      completed = true;
      ref.read(ledgerDataRevisionProvider.notifier).bump();
      return true;
    };
  };
});

extension LedgerRefresh on WidgetRef {
  void invalidateRestoredLedger() {
    read(ledgerRestoreCompletionProvider)()();
  }

  void invalidateLedgerMutationViews() {
    read(ledgerMutationRefreshProvider)();
  }
}
