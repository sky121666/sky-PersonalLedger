import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/providers/active_sources.dart';
import '../data/transaction_filters.dart';
import '../data/transaction_models.dart';
import '../data/transaction_repository.dart';

typedef TransactionListScope = TransactionFilters;

final transactionListControllerProvider =
    NotifierProvider.autoDispose<
      TransactionListController,
      TransactionListState
    >(TransactionListController.new);

final scopedTransactionListControllerProvider = NotifierProvider.autoDispose
    .family<
      TransactionListController,
      TransactionListState,
      TransactionListScope
    >(TransactionListController.new);

class TransactionListState {
  const TransactionListState({
    this.items = const [],
    this.page = 1,
    this.pageSize = 20,
    this.total = 0,
    this.isLoading = false,
    this.isRefreshing = false,
    this.isLoadingMore = false,
    this.errorMessage,
    this.filters = const TransactionFilters(),
    this.summary,
  });

  final List<TransactionItem> items;
  final int page;
  final int pageSize;
  final int total;
  final bool isLoading;
  final bool isRefreshing;
  final bool isLoadingMore;
  final String? errorMessage;

  /// 当前生效的服务端筛选条件。
  final TransactionFilters filters;

  /// 统计口径下的全结果汇总；非统计口径为 `null`。
  final TransactionSummary? summary;

  String get keyword => filters.keyword;
  TransactionType? get type => filters.type;
  String? get accountId => filters.accountId;
  String? get categoryId => filters.categoryId;

  /// 全结果命中条数（服务端 `total`），未请求汇总时为空。
  int? get summaryCount => summary == null ? null : total;

  /// 全结果金额汇总：统计口径下按收入/支出取对应金额，否则取结余。
  double? get summaryAmount {
    final value = summary;
    if (value == null) {
      return null;
    }
    return switch (type) {
      TransactionType.income => value.income,
      TransactionType.expense => value.expense,
      _ => value.net,
    };
  }

  bool get hasMore => page * pageSize < total;

  bool get hasActiveFilter => filters.isNotEmpty;

  TransactionListState copyWith({
    List<TransactionItem>? items,
    int? page,
    int? pageSize,
    int? total,
    bool? isLoading,
    bool? isRefreshing,
    bool? isLoadingMore,
    String? errorMessage,
    TransactionFilters? filters,
    TransactionSummary? summary,
    String? keyword,
    TransactionType? type,
    String? accountId,
    String? categoryId,
    bool clearError = false,
    bool clearSummary = false,
    bool clearType = false,
    bool clearAccount = false,
    bool clearCategory = false,
  }) {
    var nextFilters = filters ?? this.filters;
    if (keyword != null ||
        type != null ||
        accountId != null ||
        categoryId != null ||
        clearType ||
        clearAccount ||
        clearCategory) {
      nextFilters = nextFilters.copyWith(
        keyword: keyword,
        type: type,
        accountId: accountId,
        categoryId: categoryId,
        clearType: clearType,
        clearAccount: clearAccount,
        clearCategory: clearCategory,
      );
    }
    return TransactionListState(
      items: items ?? this.items,
      page: page ?? this.page,
      pageSize: pageSize ?? this.pageSize,
      total: total ?? this.total,
      isLoading: isLoading ?? this.isLoading,
      isRefreshing: isRefreshing ?? this.isRefreshing,
      isLoadingMore: isLoadingMore ?? this.isLoadingMore,
      errorMessage: clearError ? null : errorMessage ?? this.errorMessage,
      filters: nextFilters,
      summary: clearSummary ? null : summary ?? this.summary,
    );
  }
}

class TransactionListController extends Notifier<TransactionListState> {
  TransactionListController([this.scope]);
  final TransactionListScope? scope;
  late TransactionRepository _repository;

  @override
  TransactionListState build() {
    if (scope == null) {
      ref.read(activeSourcesProvider).track(TransactionListController, ref);
    }
    _repository = ref.watch(transactionRepositoryProvider);
    _hasCurrentPage = false;
    ref.onDispose(() {
      _queryGeneration++;
      _searchDebounce?.cancel();
    });
    final generation = _queryGeneration;
    final lifecycle = ref;
    Future.microtask(() {
      if (lifecycle.mounted && generation == _queryGeneration) return refresh();
    });
    return TransactionListState(
      isLoading: true,
      filters: scope ?? const TransactionFilters(),
    );
  }

  Timer? _searchDebounce;
  int _queryGeneration = 0;
  bool _hasCurrentPage = false;

  /// 下拉刷新交易列表。
  Future<void> refresh() async {
    if (!ref.mounted) return;
    _searchDebounce?.cancel();
    final generation = ++_queryGeneration;
    _hasCurrentPage = false;
    await _loadPage(
      page: 1,
      generation: generation,
      refresh: state.items.isNotEmpty,
    );
  }

  /// 加载下一页交易。
  Future<void> loadMore() async {
    if (!ref.mounted ||
        !_hasCurrentPage ||
        state.isLoading ||
        state.isRefreshing ||
        state.isLoadingMore ||
        !state.hasMore) {
      return;
    }
    await _loadPage(
      page: state.page + 1,
      generation: _queryGeneration,
      append: true,
    );
  }

  /// 更新搜索关键词并执行 300ms 防抖刷新；其余筛选条件保持不变。
  void updateKeyword(String keyword) {
    if (!ref.mounted) return;
    _queryGeneration++;
    _hasCurrentPage = false;
    state = state.copyWith(
      filters: state.filters.copyWith(keyword: keyword),
      items: const [],
      total: 0,
      page: 1,
      isLoading: true,
      isRefreshing: false,
      isLoadingMore: false,
      clearError: true,
      clearSummary: true,
    );
    _searchDebounce?.cancel();
    _searchDebounce = Timer(const Duration(milliseconds: 300), refresh);
  }

  /// 整体替换筛选条件并刷新列表。
  Future<void> applyFilters(TransactionFilters filters) async {
    if (!ref.mounted) return;
    _searchDebounce?.cancel();
    _queryGeneration++;
    _hasCurrentPage = false;
    state = state.copyWith(
      filters: _normalize(filters),
      items: const [],
      total: 0,
      page: 1,
      isLoading: true,
      isRefreshing: false,
      isLoadingMore: false,
      clearError: true,
      clearSummary: true,
    );
    await refresh();
  }

  /// 增量更新筛选条件并刷新列表。
  Future<void> updateFilters({
    TransactionType? type,
    String? accountId,
    String? categoryId,
    bool clearType = false,
    bool clearAccount = false,
    bool clearCategory = false,
  }) async {
    if (!ref.mounted) return;
    await applyFilters(
      state.filters.copyWith(
        type: type,
        accountId: accountId,
        categoryId: categoryId,
        clearType: clearType,
        clearAccount: clearAccount,
        clearCategory: clearCategory,
      ),
    );
  }

  /// 清空全部筛选和搜索条件。
  ///
  /// 统计口径不是普通筛选：清空后仍保留统计模式及其收入/支出类型。
  Future<void> clearFilters() async {
    if (!ref.mounted) return;
    final current = state.filters;
    if (!current.statistics) {
      await applyFilters(const TransactionFilters());
      return;
    }
    await applyFilters(
      TransactionFilters(
        statistics: true,
        type: current.type == TransactionType.income
            ? TransactionType.income
            : TransactionType.expense,
      ),
    );
  }

  /// 统计口径要求收入/支出类型且排除系统流水；互斥条件按服务端规则收敛。
  TransactionFilters _normalize(TransactionFilters filters) {
    var next = filters;
    if (next.unassignedMember && next.memberId != null) {
      next = next.copyWith(clearMember: true);
    }
    if (next.uncategorized && next.categoryId != null) {
      next = next.copyWith(clearCategory: true);
    }
    if (!next.statistics) {
      return next;
    }
    final type = next.type == TransactionType.income
        ? TransactionType.income
        : TransactionType.expense;
    return next.copyWith(type: type, includeSystem: false);
  }

  /// 删除交易并刷新列表。
  Future<void> deleteTransaction(String id) async {
    final lifecycle = ref;
    await _repository.delete(id);
    if (lifecycle.mounted) await refresh();
  }

  /// 批量删除交易并刷新列表。
  Future<void> deleteTransactions(List<String> ids) async {
    if (ids.isEmpty) {
      return;
    }
    final lifecycle = ref;
    await _repository.batchDelete(ids);
    if (lifecycle.mounted) await refresh();
  }

  /// 按页加载交易数据。
  Future<void> _loadPage({
    required int page,
    required int generation,
    bool append = false,
    bool refresh = false,
  }) async {
    if (append) {
      state = state.copyWith(isLoadingMore: true, clearError: true);
    } else if (refresh) {
      state = state.copyWith(
        isLoading: false,
        isRefreshing: true,
        isLoadingMore: false,
        clearError: true,
      );
    } else {
      state = state.copyWith(
        isLoading: true,
        isRefreshing: false,
        isLoadingMore: false,
        clearError: true,
      );
    }

    final lifecycle = ref;
    final filters = state.filters;
    try {
      final result = await _repository.list(
        TransactionListQuery(
          page: page,
          pageSize: state.pageSize,
          keyword: filters.keyword,
          type: filters.type,
          accountId: filters.accountId,
          categoryId: filters.categoryId,
          memberId: filters.memberId,
          tagName: filters.tagName,
          startDate: filters.startDate,
          endDate: filters.endDate,
          minAmount: filters.minAmount,
          maxAmount: filters.maxAmount,
          statistics: filters.statistics,
          unassignedMember: filters.unassignedMember,
          uncategorized: filters.uncategorized,
          includeSystem: filters.includeSystem,
          withSummary: filters.withSummary,
        ),
      );
      if (!lifecycle.mounted || generation != _queryGeneration) return;
      _hasCurrentPage = true;
      state = state.copyWith(
        items: List.unmodifiable([if (append) ...state.items, ...result.list]),
        page: result.page,
        pageSize: result.pageSize,
        total: result.total,
        isLoading: false,
        isRefreshing: false,
        isLoadingMore: false,
        clearError: true,
        summary: result.summary,
        clearSummary: !append && result.summary == null,
      );
    } catch (error) {
      if (!lifecycle.mounted || generation != _queryGeneration) return;
      state = state.copyWith(
        isLoading: false,
        isRefreshing: false,
        isLoadingMore: false,
        errorMessage: '交易加载失败',
      );
    }
  }
}
