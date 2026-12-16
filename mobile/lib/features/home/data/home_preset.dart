import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/providers/core_providers.dart';
import '../../budgets/data/budget_repository.dart';
import '../../profile/data/profile_repository.dart';
import '../../statistics/data/statistics_models.dart';
import '../../statistics/data/statistics_repository.dart';
import 'home_repository.dart';

enum HomePreset {
  overview('收支概览'),
  budget('预算优先'),
  transactions('交易优先');

  const HomePreset(this.label);
  final String label;
}

final homePresetProvider =
    NotifierProvider.autoDispose<HomePresetController, AsyncValue<HomePreset?>>(
      HomePresetController.new,
    );

class HomePresetController extends Notifier<AsyncValue<HomePreset?>> {
  @override
  AsyncValue<HomePreset?> build() {
    _client = ref.watch(ledgerApiClientProvider);
    _owner = null;
    _busy = false;
    final lifecycle = ref;
    Future.microtask(() {
      if (lifecycle.mounted) return reload();
    });
    return const AsyncLoading();
  }

  late ApiClient _client;
  int? _owner;
  bool _busy = false;

  /// 已核实的当前账号；本机布局按它隔离。未知账号不读写本机布局。
  int? get ownerId => _owner;
  Object get ledgerKey => _client;

  // A missing or newer preset keeps the existing layout. Never write a
  // fallback to the server during startup or a pull-to-refresh.
  Future<void> reload() async {
    if (_busy) return;
    final lifecycle = ref;
    _busy = true;
    try {
      final profile = await ProfileRepository(_client).getProfile();
      if (!lifecycle.mounted) return;
      if (profile.id <= 0 || (_owner != null && _owner != profile.id)) {
        throw const FormatException('无法确认当前账号');
      }
      _owner = profile.id;
      final next = HomePreset.values
          .where((v) => v.name == profile.homePreset)
          .firstOrNull;
      state = AsyncData(next);
    } catch (error, stack) {
      if (lifecycle.mounted && state.value == null) {
        state = AsyncError<HomePreset?>(error, stack);
      }
    } finally {
      if (lifecycle.mounted) _busy = false;
    }
  }

  Future<bool> select(HomePreset preset) async {
    if (_busy || !ref.mounted || _owner == null || state.value == null) {
      return false;
    }
    if (state.value == preset) return true;
    final lifecycle = ref;
    _busy = true;
    try {
      final result = await _client.put<UserProfile>(
        '/auth/home-preset',
        data: {'home_preset': preset.name},
        fromJsonT: UserProfile.fromJson,
      );
      if (!lifecycle.mounted ||
          result?.id != _owner ||
          result?.homePreset != preset.name) {
        return false;
      }
      state = AsyncData(preset);
      return true;
    } catch (_) {
      return false;
    } finally {
      if (lifecycle.mounted) _busy = false;
    }
  }
}

// Only the selected month's visible preset needs its extra query. Watching the
// summary ties these projections to existing transaction and budget refreshes.
final homeSpendingProvider = FutureProvider.autoDispose
    .family<CategoryStatResponse?, HomeSummaryQuery>((ref, query) {
      if (ref.watch(homeSummaryByPeriodProvider(query)).isLoading) return null;
      return ref
          .watch(statisticsRepositoryProvider)
          .getCategoryStats(
            month: query.month,
            period: query.period,
            type: 'expense',
          );
    });

// The current trend already comes with the summary. Only the first six days
// of the month can require one more trend to complete the seven-day window.
final homePreviousTrendProvider = FutureProvider.autoDispose
    .family<TrendResponse?, ({HomeSummaryQuery summary, String month})>((
      ref,
      window,
    ) {
      if (ref.watch(homeSummaryByPeriodProvider(window.summary)).isLoading) {
        return null;
      }
      return ref.watch(statisticsRepositoryProvider).getTrend(window.month);
    });

final homeCategoryBudgetsProvider = FutureProvider.autoDispose
    .family<List<BudgetItem>, HomeSummaryQuery>((ref, query) async {
      final source = ref.watch(homeSummaryByPeriodProvider(query));
      if (source.isLoading) return const [];
      final summary = source.value;
      final month = summary?.budgetSummary.metadata?.currentMonth;
      final list = await ref
          .watch(budgetRepositoryProvider)
          .getList(month: month?.isNotEmpty == true ? month : null);
      if (month != null &&
          month.isNotEmpty &&
          list?.metadata != null &&
          list!.metadata!.month != month) {
        throw const FormatException('预算月份已变化');
      }
      return list?.categoryBudgets ?? const [];
    });
