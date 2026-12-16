import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/adaptive_page_container.dart';
import '../../../app/widgets/app_state_views.dart';
import '../../../app/widgets/finance_dashboard_widgets.dart';
import '../../../app/widgets/premium_surface.dart';
import '../../../core/formatters/money_formatter.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../../main/presentation/main_shell_page.dart';
import '../application/ledger_refresh.dart';
import '../application/transaction_list_controller.dart';
import '../data/batch_update_repository.dart';
import '../data/transaction_filter_store.dart';
import '../data/transaction_filters.dart';
import '../data/transaction_models.dart';
import '../data/transaction_repository.dart';
import 'batch_update_dialog.dart';
import 'offline_review_page.dart';
import 'quick_transaction_identity.dart';
import 'quick_transaction_sheet.dart';
import 'transaction_spending_text.dart';
import 'widgets/transaction_category_badge.dart';
import 'widgets/transaction_day_header.dart';
import 'widgets/transaction_filter_sheet.dart';

enum _TransactionListAction { toggle, edit, delete }

class TransactionDetailsPage extends ConsumerStatefulWidget {
  const TransactionDetailsPage({
    super.key,
    this.initialFilters,
    this.sourceLabel,
    this.filterLabel,
  });

  final TransactionFilters? initialFilters;
  final String? sourceLabel;
  final String? filterLabel;

  @override
  ConsumerState<TransactionDetailsPage> createState() =>
      _TransactionDetailsPageState();
}

class _TransactionDetailsPageState
    extends ConsumerState<TransactionDetailsPage> {
  final _scrollController = ScrollController();
  final _searchController = TextEditingController();
  final Set<String> _selectedIds = {};
  bool _deleteBusy = false;
  NotifierProvider<TransactionListController, TransactionListState>
  get _listProvider => widget.initialFilters == null
      ? transactionListControllerProvider
      : scopedTransactionListControllerProvider(widget.initialFilters!);

  /// 初始化列表滚动监听。
  @override
  void initState() {
    super.initState();
    _searchController.text = ref.read(_listProvider).keyword;
    _scrollController.addListener(_handleScroll);
  }

  /// 释放列表页面资源。
  @override
  void dispose() {
    _scrollController
      ..removeListener(_handleScroll)
      ..dispose();
    _searchController.dispose();
    super.dispose();
  }

  /// 构建交易明细列表页。
  @override
  Widget build(BuildContext context) {
    final state = ref.watch(_listProvider);
    ref.listen(
      ledgerSessionRevisionProvider,
      (_, _) => setState(_selectedIds.clear),
    );
    ref.listen(
      ledgerDataRevisionProvider,
      (_, _) => setState(_selectedIds.clear),
    );
    final controller = ref.watch(_listProvider.notifier);
    if (widget.initialFilters != null) {
      ref.listen(
        transactionDrilldownRevisionProvider,
        (_, _) => controller.refresh(),
      );
    }
    ref.listen(_listProvider.select((s) => s.keyword), (_, text) {
      if (_searchController.text != text) _searchController.text = text;
    });

    final hasShellAdd =
        widget.initialFilters == null &&
        widget.sourceLabel == null &&
        context.findAncestorWidgetOfExactType<MainShellPage>() != null;
    final headerIcons = IconThemeData(
      color: Theme.of(context).colorScheme.onSurfaceVariant,
      size: 21,
    );
    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 56,
        titleSpacing: 16,
        centerTitle: false,
        iconTheme: headerIcons,
        actionsIconTheme: headerIcons,
        actionsPadding: const EdgeInsets.only(right: 8),
        leading: _selectedIds.isEmpty
            ? widget.sourceLabel == null
                  ? null
                  : IconButton(
                      tooltip: '返回${widget.sourceLabel}',
                      icon: const Icon(Icons.arrow_back_rounded),
                      onPressed: () => Navigator.of(context).maybePop(),
                    )
            : IconButton(
                key: const ValueKey('transaction-clear-selection'),
                onPressed: _clearSelection,
                icon: const Icon(Icons.close),
                tooltip: '取消选择',
              ),
        title: Text(
          _selectedIds.isEmpty ? '明细' : '已选择 ${_selectedIds.length} 笔',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context).textTheme.titleLarge
              ?.copyWith(fontWeight: FontWeight.w700),
        ),
        actions: _selectedIds.isEmpty
            ? [
                if (widget.initialFilters == null && widget.sourceLabel == null)
                  IconButton(
                    tooltip: '离线查账',
                    icon: const Icon(Icons.offline_pin_outlined),
                    onPressed: () =>
                        openOfflineReview(context, ref, state.items),
                  ),
                if (widget.initialFilters == null)
                  IconButton(
                    key: const ValueKey('transaction-saved-filters'),
                    tooltip: '保存筛选 / 上次筛选',
                    icon: const Icon(Icons.bookmark_border_rounded),
                    onPressed: () => _openBookmark(state.filters, controller),
                  ),
                if (!hasShellAdd)
                  IconButton(
                    key: const ValueKey('transaction-add'),
                    onPressed: () => showQuickTransactionSheet(context),
                    tooltip: '新增交易',
                    icon: const Icon(Icons.add),
                  ),
              ]
            : [
                IconButton(
                  key: const ValueKey('transaction-select-all-current-page'),
                  onPressed: state.items.isEmpty
                      ? null
                      : () => _selectCurrentPage(state.items),
                  icon: const Icon(Icons.select_all),
                  tooltip: '全选当前页',
                ),
                IconButton(
                  key: const ValueKey('transaction-batch-update'),
                  onPressed: _deleteBusy ? null : () => _batchUpdate(state),
                  icon: const Icon(Icons.edit_note_rounded),
                  tooltip: '批量修改',
                ),
                IconButton(
                  key: const ValueKey('transaction-batch-delete'),
                  onPressed: _deleteBusy ? null : _confirmBatchDelete,
                  icon: const Icon(Icons.delete_outline),
                  tooltip: '删除选中交易',
                ),
              ],
      ),
      body: AdaptivePageContainer(
        bottomSafeArea: false,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: _buildContent(state: state, controller: controller),
      ),
    );
  }

  Future<void> _openBookmark(
    TransactionFilters current,
    TransactionListController controller,
  ) async {
    FocusScope.of(context).unfocus();
    final store = ref.read(transactionFilterStoreProvider);
    final choice = await showSavedTransactionFilters(context, store, current);
    bool active() =>
        mounted &&
        widget.initialFilters == null &&
        store.isCurrent &&
        identical(ref.read(transactionFilterStoreProvider), store) &&
        identical(ref.read(_listProvider.notifier), controller);
    if (choice == null || !active()) return;
    String message;
    try {
      switch (choice.action) {
        case SavedFilterAction.save:
          await store.save(current);
          message = '已保存筛选';
        case SavedFilterAction.delete:
          await store.delete();
          message = '已删除上次筛选';
        case SavedFilterAction.restore:
          final saved = await store.read();
          if (!active()) return;
          if (saved != null && saved == choice.preview) {
            _clearSelection();
            await controller.applyFilters(saved);
            return;
          }
          message = '上次筛选已变更，请重新核对';
      }
    } catch (_) {
      message = '操作失败，请稍后重试';
    }
    if (mounted && active()) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(message)));
    }
  }

  Widget _buildContent({
    required TransactionListState state,
    required TransactionListController controller,
  }) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted ||
          !_scrollController.hasClients ||
          state.isLoadingMore ||
          !state.hasMore) {
        return;
      }
      if (_scrollController.position.maxScrollExtent <= 420) {
        controller.loadMore();
      }
    });

    final days = groupTransactionDays(state.items, state.filters.statistics);
    return RefreshIndicator(
      onRefresh: controller.refresh,
      child: ListView.builder(
        controller: _scrollController,
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.only(
          bottom: MediaQuery.paddingOf(context).bottom + 18,
        ),
        itemCount: state.items.length + 2,
        itemBuilder: (context, index) {
          if (index == 0) return _filterHeader(state, controller);
          if (state.items.isEmpty) {
            if (state.isLoading) {
              return const Padding(
                padding: EdgeInsets.only(top: 40),
                child: Center(child: CircularProgressIndicator()),
              );
            }
            if (state.errorMessage != null) {
              return AppErrorView(
                message: state.errorMessage!,
                onRetry: controller.refresh,
              );
            }
            return _TransactionEmptyState(
              title: state.hasActiveFilter ? '没有匹配结果' : '还没有明细',
              message: state.hasActiveFilter
                  ? state.filters.statistics
                        ? '调整筛选条件'
                        : '清空筛选后查看全部'
                  : '添加明细',
            );
          }
          if (index == state.items.length + 1) {
            return _LoadMoreIndicator(state: state);
          }
          final itemIndex = index - 1;
          final item = state.items[itemIndex];
          final day = days[itemIndex];
          final tile = _TransactionListTile(
            key: ValueKey(item.id),
            item: item,
            statistics: state.filters.statistics,
            isFirst: day != null,
            isLast:
                itemIndex == state.items.length - 1 ||
                days.containsKey(itemIndex + 1),
            selectionMode: _selectedIds.isNotEmpty,
            selected: _selectedIds.contains(item.id),
            onTap: () => showQuickTransactionSheet(
              context,
              transaction: item,
              heroScope: 'transactions',
            ),
            onSelectionToggle: () => _toggleSelection(item.id),
            onDelete: () => _confirmDelete(item),
          );
          if (day == null) return tile;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TransactionDayHeader(
                day: day,
                partial:
                    state.hasMore &&
                    DateUtils.isSameDay(
                      day.date,
                      state.items.last.transactionDate,
                    ),
              ),
              tile,
            ],
          );
        },
      ),
    );
  }

  Widget _filterHeader(
    TransactionListState state,
    TransactionListController controller,
  ) {
    return _TransactionFilterWorkbench(
      state: state,
      controller: _searchController,
      label:
          widget.initialFilters?.categoryId == state.filters.categoryId &&
              widget.initialFilters?.memberId == state.filters.memberId
          ? widget.filterLabel
          : null,
      onChanged: (text) {
        _clearSelection();
        controller.updateKeyword(text);
      },
      onClear: () {
        _searchController.clear();
        _clearSelection();
        controller.clearFilters();
      },
      onFilterChanged: (next) {
        _clearSelection();
        controller.applyFilters(next);
      },
    );
  }

  Future<void> _confirmDelete(TransactionItem item) async {
    if (_deleteBusy) return;
    setState(() => _deleteBusy = true);
    try {
      final snapshot = await _readDeleteConfirmation(item.id);
      if (!mounted) return;
      final confirmed = await _showDeleteConfirmation([snapshot], batch: false);
      if (!confirmed || !mounted) return;
      await ref
          .read(transactionRepositoryProvider)
          .delete(snapshot.id, expectedRevision: snapshot.editVersion);
      if (!mounted) return;
      ref.invalidateLedgerMutationViews();
      setState(() => _selectedIds.remove(snapshot.id));
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('交易已删除')));
    } catch (error) {
      _showDeleteFailure(error);
    } finally {
      if (mounted) setState(() => _deleteBusy = false);
    }
  }

  Future<void> _batchUpdate(TransactionListState state) async {
    if (_deleteBusy || _selectedIds.isEmpty) return;
    final ids = _selectedIds.toList();
    if (ids.length > 100 ||
        state.items.any(
          (row) => _selectedIds.contains(row.id) && !batchEditable(row),
        )) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            ids.length > 100 ? '每次最多修改 100 笔' : '仅可修改普通收入和支出，请取消选择转账或专属流水',
          ),
        ),
      );
      return;
    }
    final client = ref.read(ledgerApiClientProvider);
    final refresh = ref.read(ledgerMutationRefreshProvider);
    bool active() =>
        mounted && identical(client, ref.read(ledgerApiClientProvider));
    setState(() => _deleteBusy = true);
    try {
      final count = await showDialog<int>(
        context: context,
        barrierDismissible: false,
        builder: (_) => BatchUpdateDialog(
          ids: ids,
          owner: client,
          onMutation: () {
            if (!active()) {
              refresh();
              return;
            }
            invalidateLedgerMutationProviders((provider) {
              if (provider != transactionListControllerProvider) {
                ref.invalidate(provider);
              }
            });
            ref.read(transactionListControllerProvider.notifier).refresh();
          },
        ),
      );
      if (!mounted || !active() || count == null) return;
      setState(() => _selectedIds.removeAll(ids));
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('已修改 $count 笔')));
    } finally {
      if (mounted) setState(() => _deleteBusy = false);
    }
  }

  Future<void> _confirmBatchDelete() async {
    final ids = _selectedIds.toList();
    if (ids.isEmpty || _deleteBusy) return;
    setState(() => _deleteBusy = true);
    try {
      final snapshots = await Future.wait(ids.map(_readDeleteConfirmation));
      if (!mounted) return;
      final confirmed = await _showDeleteConfirmation(snapshots, batch: true);
      if (!confirmed || !mounted) return;
      await ref
          .read(transactionRepositoryProvider)
          .batchDelete(
            ids,
            expectedRevisions: {
              for (final item in snapshots) item.id: item.editVersion,
            },
          );
      if (!mounted) return;
      ref.invalidateLedgerMutationViews();
      setState(() => _selectedIds.removeAll(ids));
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('已删 ${ids.length} 笔')));
    } catch (error) {
      _showDeleteFailure(error);
    } finally {
      if (mounted) setState(() => _deleteBusy = false);
    }
  }

  Future<TransactionItem> _readDeleteConfirmation(String id) async {
    final item = await ref.read(transactionRepositoryProvider).getById(id);
    if (item.id != id || item.editVersion.trim().isEmpty) {
      throw const ApiException(
        message: '缺少删除确认版本，请重新读取交易；旧客户端或服务端请先升级',
        code: 42801,
      );
    }
    return item;
  }

  Future<bool> _showDeleteConfirmation(
    List<TransactionItem> snapshots, {
    required bool batch,
  }) async {
    final message = StringBuffer(
      batch
          ? '删除 ${snapshots.length} 笔交易？'
          : '删除「${snapshots.single.displayTitle}」？',
    );
    for (final item in snapshots) {
      final account = item.type == TransactionType.transfer
          ? '${item.account?.name ?? '转出账户'} → ${item.toAccount?.name ?? '转入账户'}'
          : item.account?.name ?? '账户';
      message.write(
        '\n${item.displayTitle} · ${item.typeLabel} ${formatMoney(item.amount)}'
        '\n${_formatDateTime(item.transactionDate)} · $account',
      );
      if (item.remark.trim().isNotEmpty) message.write('\n${item.remark}');
    }
    message.write('\n\n请核对金额和账户；删除后无法恢复。');
    if (batch) message.write('任一交易变化时，整批都不会删除。');
    return await showDialog<bool>(
          context: context,
          builder: (dialogContext) => AlertDialog(
            scrollable: true,
            title: Text(batch ? '删除选中交易' : '删除交易'),
            content: Text(message.toString()),
            actions: [
              OutlinedButton(
                onPressed: () => Navigator.of(dialogContext).pop(false),
                child: const Text('取消'),
              ),
              FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: Theme.of(context).colorScheme.error,
                  foregroundColor: Theme.of(context).colorScheme.onError,
                ),
                onPressed: () => Navigator.of(dialogContext).pop(true),
                child: const Text('删除'),
              ),
            ],
          ),
        ) ??
        false;
  }

  void _showDeleteFailure(Object error) {
    if (!mounted) return;
    final apiError = error is ApiException ? error : null;
    final review =
        apiError?.code == 40914 ||
        apiError?.code == 42801 ||
        apiError?.statusCode == 404;
    final message = apiError?.message ?? '交易删除失败，请稍后重试。';
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(review ? '$message。请刷新核对后重新确认，当前选择已保留。' : message),
        action: review
            ? SnackBarAction(
                label: '刷新核对',
                onPressed: () {
                  if (mounted) {
                    ref.read(_listProvider.notifier).refresh();
                  }
                },
              )
            : null,
      ),
    );
  }

  void _toggleSelection(String id) {
    if (_deleteBusy) return;
    setState(() {
      if (!_selectedIds.add(id)) {
        _selectedIds.remove(id);
      }
    });
  }

  void _selectCurrentPage(List<TransactionItem> items) {
    if (_deleteBusy) return;
    setState(() {
      _selectedIds.addAll(
        items.where((item) => !item.isSystemSeed).map((item) => item.id),
      );
    });
  }

  void _clearSelection() {
    if (_deleteBusy) return;
    setState(_selectedIds.clear);
  }

  void _handleScroll() {
    if (!_scrollController.hasClients) {
      return;
    }
    final position = _scrollController.position;
    if (position.pixels >= position.maxScrollExtent - 420) {
      ref.read(_listProvider.notifier).loadMore();
    }
  }
}

class _TransactionFilterWorkbench extends StatelessWidget {
  const _TransactionFilterWorkbench({
    required this.state,
    required this.controller,
    required this.onChanged,
    required this.onClear,
    required this.onFilterChanged,
    this.label,
  });

  final TransactionListState state;
  final TextEditingController controller;
  final String? label;
  final ValueChanged<String> onChanged;
  final VoidCallback onClear;
  final ValueChanged<TransactionFilters> onFilterChanged;

  @override
  Widget build(BuildContext context) {
    final count = state.filters.count;
    final colors = Theme.of(context).colorScheme;
    final summary = state.summaryAmount;
    final hasSummary = state.filters.statistics && summary != null;
    return Padding(
      key: const ValueKey('transaction-filter-workbench'),
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: TextField(
                  key: const ValueKey('transaction-search'),
                  controller: controller,
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(
                    filled: true,
                    fillColor: colors.surfaceContainerHigh,
                    hintText: count > 0 && !hasSummary
                        ? '搜索明细 · 共 ${state.total} 笔'
                        : '搜索明细',
                    prefixIcon: const Icon(Icons.search, size: 20),
                    suffixIcon: state.keyword.isNotEmpty
                        ? IconButton(
                            key: const ValueKey('transaction-filter-clear'),
                            onPressed: () {
                              controller.clear();
                              onChanged('');
                            },
                            icon: const Icon(Icons.close),
                            tooltip: '清空搜索',
                          )
                        : null,
                  ),
                  onChanged: onChanged,
                ),
              ),
              const SizedBox(width: 8),
              _TransactionFilterBadgeButton(
                activeCount: count,
                onPressed: () async {
                  FocusScope.of(context).unfocus();
                  final result = await showTransactionFilterSheet(
                    context,
                    initial: state.filters,
                  );
                  if (result != null && context.mounted) {
                    onFilterChanged(result);
                  }
                },
              ),
            ],
          ),
          if (state.hasActiveFilter)
            _TransactionActiveFiltersSummary(
              state: state,
              onClear: onClear,
              label: label,
            ),
          if (hasSummary)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                spacing: 10,
                children: [
                  Text(
                    '${state.summaryCount} 笔 · ${state.type == TransactionType.income ? '统计收入' : '计入消费'}',
                    style: Theme.of(context).textTheme.labelLarge,
                  ),
                  Text(
                    formatMoney(summary),
                    key: const ValueKey('transaction-statistics-total'),
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _TransactionEmptyState extends StatelessWidget {
  const _TransactionEmptyState({required this.title, required this.message});

  final String title;
  final String message;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 12, 4, 0),
      child: PremiumSurface(
        padding: EdgeInsets.zero,
        radius: 14,
        accentColor: colorScheme.primary,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 14, 0, 14),
              child: IconBadge(
                icon: Icons.receipt_long_outlined,
                color: colorScheme.primary,
                size: 32,
                iconSize: 17,
              ),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 12, 14, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      title,
                      style: Theme.of(context).textTheme.titleSmall
                          ?.copyWith(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      message,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        height: 1.35,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _TransactionFilterBadgeButton extends StatelessWidget {
  const _TransactionFilterBadgeButton({
    required this.activeCount,
    required this.onPressed,
  });

  final int activeCount;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Stack(
      clipBehavior: Clip.none,
      children: [
        SizedBox.square(
          dimension: 48,
          child: IconButton(
            key: const ValueKey('transaction-filter-toggle'),
            onPressed: onPressed,
            tooltip: '筛选明细',
            style: IconButton.styleFrom(
              backgroundColor: colorScheme.surfaceContainerHigh,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
              ),
            ),
            icon: Icon(
              activeCount == 0 ? Icons.filter_alt_outlined : Icons.filter_alt,
            ),
            color: activeCount == 0
                ? colorScheme.onSurfaceVariant
                : colorScheme.primary,
          ),
        ),
        if (activeCount > 0)
          Positioned(
            right: -2,
            top: -2,
            child: Container(
              constraints: const BoxConstraints(minWidth: 18, minHeight: 18),
              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
              decoration: BoxDecoration(
                color: colorScheme.primary,
                shape: BoxShape.circle,
              ),
              alignment: Alignment.center,
              child: Text(
                '$activeCount',
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: colorScheme.onPrimary,
                  fontWeight: FontWeight.w700,
                  fontSize: 10,
                  height: 1,
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _TransactionActiveFiltersSummary extends StatelessWidget {
  const _TransactionActiveFiltersSummary({
    required this.state,
    required this.onClear,
    this.label,
  });

  final TransactionListState state;
  final String? label;
  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    final f = state.filters;
    final first = state.items.firstOrNull;
    final now = DateTime.now();
    String day(DateTime d) => d.year == now.year
        ? '${d.month}/${d.day}'
        : '${d.year}/${d.month}/${d.day}';
    String range(String? a, String? b) => a == b
        ? a!
        : a == null
        ? '至 $b'
        : b == null
        ? '$a 起'
        : '$a–$b';
    final tags = [
      if (f.keyword.trim().isNotEmpty) '“${_ellipsize(f.keyword.trim(), 10)}”',
      if (f.statistics) '统计口径',
      if (f.type != null) f.type!.label,
      if (f.accountId != null)
        first?.account?.id == f.accountId ? first!.account!.name : '指定账户',
      if (f.categoryId != null)
        (f.memberId == null ? label : null) ?? first?.category?.name ?? '指定分类',
      if (f.uncategorized) '未分类',
      if (f.memberId != null) label ?? '指定成员',
      if (f.unassignedMember) '未归属',
      if (f.tagName != null) '#${f.tagName}',
      if (f.startDate != null || f.endDate != null)
        range(
          f.startDate == null ? null : day(f.startDate!),
          f.endDate == null ? null : day(f.endDate!),
        ),
      if (f.minAmount != null || f.maxAmount != null)
        range(
          f.minAmount == null ? null : _shortMoney(f.minAmount!),
          f.maxAmount == null ? null : _shortMoney(f.maxAmount!),
        ),
      if (f.includeSystem) '含系统流水',
    ];
    if (tags.isEmpty) {
      return const SizedBox.shrink();
    }

    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: LayoutBuilder(
        builder: (context, constraints) => Wrap(
          spacing: 6,
          runSpacing: 6,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            for (final tag in tags)
              ConstrainedBox(
                constraints: BoxConstraints(maxWidth: constraints.maxWidth),
                child: _TransactionActiveFilterChip(label: tag),
              ),
            _TransactionClearFiltersAction(onClear: onClear),
          ],
        ),
      ),
    );
  }
}

class _TransactionClearFiltersAction extends StatelessWidget {
  const _TransactionClearFiltersAction({required this.onClear});

  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return TextButton.icon(
      key: const ValueKey('transaction-filter-summary-clear'),
      onPressed: onClear,
      icon: const Icon(Icons.close, size: 16),
      label: const Text('清空'),
      style: TextButton.styleFrom(
        foregroundColor: colorScheme.onSurfaceVariant,
        minimumSize: const Size(0, 36),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        visualDensity: VisualDensity.compact,
        tapTargetSize: MaterialTapTargetSize.padded,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(999),
          side: BorderSide(
            color: colorScheme.outlineVariant.withValues(alpha: 0.6),
          ),
        ),
      ),
    );
  }
}

class _TransactionActiveFilterChip extends StatelessWidget {
  const _TransactionActiveFilterChip({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: colorScheme.primary.withValues(alpha: 0.09),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: colorScheme.primary.withValues(alpha: 0.12)),
      ),
      child: Text(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: Theme.of(context).textTheme.labelSmall
            ?.copyWith(color: colorScheme.primary, fontWeight: FontWeight.w700),
      ),
    );
  }
}

class _TransactionListTile extends ConsumerStatefulWidget {
  const _TransactionListTile({
    super.key,
    required this.statistics,
    required this.item,
    required this.isFirst,
    required this.isLast,
    required this.selectionMode,
    required this.selected,
    required this.onTap,
    required this.onSelectionToggle,
    required this.onDelete,
  });

  final TransactionItem item;
  final bool statistics;
  final bool isFirst;
  final bool isLast;
  final bool selectionMode;
  final bool selected;
  final VoidCallback onTap;
  final VoidCallback onSelectionToggle;
  final VoidCallback onDelete;

  @override
  ConsumerState<_TransactionListTile> createState() =>
      _TransactionListTileState();
}

class _TransactionListTileState extends ConsumerState<_TransactionListTile> {
  bool _expanded = false;

  PopupMenuItem<_TransactionListAction> _menuItem({
    required _TransactionListAction action,
    required String keySuffix,
    required String title,
    required IconData icon,
    bool enabled = true,
  }) {
    return PopupMenuItem<_TransactionListAction>(
      value: action,
      enabled: enabled,
      key: ValueKey('transaction-action-$keySuffix-${widget.item.id}'),
      child: ListTile(
        leading: Icon(icon, size: 18),
        title: Text(title),
        contentPadding: EdgeInsets.zero,
        minLeadingWidth: 0,
        dense: true,
      ),
    );
  }

  void _onMenuSelected(_TransactionListAction action) {
    switch (action) {
      case _TransactionListAction.toggle:
        _toggleExpanded();
        return;
      case _TransactionListAction.edit:
        if (!widget.item.isManagedTransaction) {
          widget.onTap();
        }
        return;
      case _TransactionListAction.delete:
        widget.onDelete();
        return;
    }
  }

  void _toggleExpanded() {
    setState(() {
      _expanded = !_expanded;
    });
  }

  void _handlePrimaryTap() {
    if (widget.item.isManagedTransaction || widget.item.isSystemSeed) {
      _toggleExpanded();
      return;
    }
    widget.onTap();
  }

  /// 构建单条交易列表项。
  @override
  Widget build(BuildContext context) {
    final item = widget.item;
    final selectionMode = widget.selectionMode;
    final selected = widget.selected;
    final onSelectionToggle = item.isSystemSeed
        ? null
        : widget.onSelectionToggle;
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final isLending = item.isLendingLinked;
    final amountColor = isLending
        ? colorScheme.tertiary
        : switch (item.type) {
            TransactionType.income => financeColors.income,
            TransactionType.expense => financeColors.expense,
            TransactionType.transfer => colorScheme.secondary,
          };
    final prefix = switch (item.type) {
      TransactionType.income => '+',
      TransactionType.expense => '-',
      TransactionType.transfer => '',
    };
    final accountLabel = item.type == TransactionType.transfer
        ? '${item.account?.name ?? '转出账户'} → ${item.toAccount?.name ?? '转入账户'}'
        : item.account?.name ?? '账户';
    final title = isLending ? '借贷往来' : item.displayTitle;
    // 转账标题已经包含两个账户，副标题不再重复账户，只留时分。
    final subtitle = item.type == TransactionType.transfer
        ? _formatTime(item.transactionDate)
        : '$accountLabel · ${_formatTime(item.transactionDate)}';
    final remark = cleanTransactionDisplayRemark(item.remark);
    // 备注是区分同分类交易的主要线索，收起时按宽度截断后露出。
    final visibleRemark = remark.isEmpty || remark == title ? '' : remark;
    final semanticTitle = isLending
        ? (remark.isNotEmpty ? remark : accountLabel)
        : title;
    final semanticRemark =
        visibleRemark.isNotEmpty && visibleRemark != semanticTitle
        ? '，$visibleRemark'
        : '';
    final groupedRadius = Radius.circular(AppTheme.surfaceRadius);
    final groupedBorderRadius = BorderRadius.vertical(
      top: widget.isFirst ? groupedRadius : Radius.zero,
      bottom: widget.isLast ? groupedRadius : Radius.zero,
    );
    final amount = transactionDisplayAmount(item, widget.statistics);
    final displayedAmount = amount == null
        ? '待确认'
        : '$prefix${formatMoney(amount)}';
    final spendingText = widget.statistics && item.hasSpendingPolicy
        ? '实际付款 ${formatMoney(item.amount)}'
        : transactionSpendingText(item);
    final transactionIcon = TransactionCategoryBadge(
      item: item,
      color: amountColor,
      size: 32,
      iconSize: 17,
      includeSemantics: false,
    );

    return Semantics(
      label:
          '${isLending ? '借贷往来' : item.typeLabel}，$semanticTitle$semanticRemark，金额$displayedAmount，$subtitle${spendingText.isEmpty ? '' : '，$spendingText'}',
      selected: selected,
      child: Padding(
        key: ValueKey('transaction-item-${item.id}'),
        padding: EdgeInsets.zero,
        child: ClipRRect(
          key: ValueKey('transaction-group-clip-${item.id}'),
          borderRadius: groupedBorderRadius,
          child: PremiumSurface(
            accentColor: selected ? colorScheme.primary : amountColor,
            padding: EdgeInsets.zero,
            radius: 0,
            child: Column(
              children: [
                Material(
                  type: MaterialType.transparency,
                  child: InkWell(
                    borderRadius: groupedBorderRadius,
                    onTap: selectionMode
                        ? onSelectionToggle
                        : _handlePrimaryTap,
                    onLongPress: onSelectionToggle,
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(11, 8, 4, 8),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.center,
                        children: [
                          if (selectionMode && !item.isSystemSeed)
                            Padding(
                              padding: const EdgeInsets.only(top: 3),
                              child: Semantics(
                                key: ValueKey(
                                  'transaction-select-semantics-${item.id}',
                                ),
                                label: '选择交易 $title',
                                checked: selected,
                                enabled: true,
                                child: Checkbox(
                                  key: ValueKey(
                                    'transaction-select-${item.id}',
                                  ),
                                  value: selected,
                                  onChanged: (_) => widget.onSelectionToggle(),
                                ),
                              ),
                            )
                          else
                            item.isManagedTransaction
                                ? transactionIcon
                                : Hero(
                                    tag: quickTransactionHeroTag(
                                      item.id,
                                      scope: 'transactions',
                                    ),
                                    child: transactionIcon,
                                  ),
                          const SizedBox(width: 9),
                          Expanded(
                            child: ExcludeSemantics(
                              child: LayoutBuilder(
                                builder: (context, column) {
                                  final titleStyle = Theme.of(context)
                                      .textTheme
                                      .titleSmall
                                      ?.copyWith(fontWeight: FontWeight.w600);
                                  final amountStyle = Theme.of(context)
                                      .textTheme
                                      .titleSmall
                                      ?.copyWith(
                                        color: amountColor,
                                        fontWeight: FontWeight.w600,
                                        fontFeatures: const [
                                          FontFeature.tabularFigures(),
                                        ],
                                      );
                                  final remarkStyle = Theme.of(context)
                                      .textTheme
                                      .bodySmall
                                      ?.copyWith(
                                        color: colorScheme.onSurface,
                                        fontWeight: FontWeight.w500,
                                      );
                                  final metaStyle = Theme.of(context)
                                      .textTheme
                                      .bodySmall
                                      ?.copyWith(
                                        color: colorScheme.onSurfaceVariant,
                                        fontWeight: FontWeight.w400,
                                        fontFeatures: const [
                                          FontFeature.tabularFigures(),
                                        ],
                                      );
                                  // 金额优先完整露出，最多占六成宽；更长时等比缩小，
                                  // 标题主动让位而不是挤压或截断真实金额。
                                  final amountLimit = column.maxWidth * 0.62;
                                  final measuredAmount = _measureTextWidth(
                                    context,
                                    displayedAmount,
                                    amountStyle,
                                  );
                                  final amountWidth =
                                      measuredAmount < amountLimit
                                      ? measuredAmount
                                      : amountLimit;
                                  // 备注收起时按实际宽度截断，展开后只补足被截掉的部分。
                                  final remarkLimit = column.maxWidth * 0.62;
                                  final inlineRemark = visibleRemark.isEmpty
                                      ? ''
                                      : _truncateToWidth(
                                          context,
                                          visibleRemark,
                                          remarkStyle,
                                          remarkLimit,
                                        );
                                  final hasFullRemark =
                                      inlineRemark != visibleRemark;
                                  return Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          Expanded(
                                            child: Text(
                                              title,
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: titleStyle,
                                            ),
                                          ),
                                          const SizedBox(width: 8),
                                          SizedBox(
                                            width: amountWidth,
                                            child: FittedBox(
                                              fit: BoxFit.scaleDown,
                                              alignment: Alignment.centerRight,
                                              child: Text(
                                                displayedAmount,
                                                key: ValueKey(
                                                  'transaction-amount-${item.id}',
                                                ),
                                                style: amountStyle,
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                      const SizedBox(height: 3),
                                      SizedBox(
                                        width: column.maxWidth,
                                        child: Wrap(
                                          alignment: WrapAlignment.spaceBetween,
                                          spacing: 8,
                                          runSpacing: 2,
                                          crossAxisAlignment:
                                              WrapCrossAlignment.center,
                                          children: [
                                            if (inlineRemark.isNotEmpty)
                                              ConstrainedBox(
                                                constraints: BoxConstraints(
                                                  maxWidth: remarkLimit,
                                                ),
                                                child: Text(
                                                  inlineRemark,
                                                  key: ValueKey(
                                                    'transaction-remark-${item.id}',
                                                  ),
                                                  maxLines: 1,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: remarkStyle,
                                                ),
                                              ),
                                            ConstrainedBox(
                                              constraints: BoxConstraints(
                                                maxWidth: column.maxWidth,
                                              ),
                                              child: Text(
                                                subtitle,
                                                key: ValueKey(
                                                  'transaction-subtitle-${item.id}',
                                                ),
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: metaStyle,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                      if (spendingText.isNotEmpty) ...[
                                        const SizedBox(height: 4),
                                        Text(
                                          spendingText,
                                          key: ValueKey(
                                            'transaction-spending-${item.id}',
                                          ),
                                          style: Theme.of(context)
                                              .textTheme
                                              .bodySmall
                                              ?.copyWith(
                                                color: colorScheme
                                                    .onSurfaceVariant,
                                              ),
                                        ),
                                      ],
                                      if (_expanded && hasFullRemark) ...[
                                        const SizedBox(height: 6),
                                        Text(
                                          visibleRemark,
                                          key: ValueKey(
                                            'transaction-remark-full-${item.id}',
                                          ),
                                          maxLines: 3,
                                          overflow: TextOverflow.ellipsis,
                                          style: remarkStyle,
                                        ),
                                      ],
                                      if (_expanded &&
                                          item.tags.isNotEmpty) ...[
                                        const SizedBox(height: 6),
                                        Wrap(
                                          spacing: 6,
                                          runSpacing: 6,
                                          children: item.tags
                                              .map(
                                                (tag) => _TransactionTagChip(
                                                  label: tag,
                                                  color: amountColor,
                                                ),
                                              )
                                              .toList(),
                                        ),
                                      ],
                                    ],
                                  );
                                },
                              ),
                            ),
                          ),
                          if (!selectionMode)
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                PopupMenuButton<_TransactionListAction>(
                                  key: ValueKey(
                                    'transaction-more-menu-${item.id}',
                                  ),
                                  icon: const Icon(
                                    Icons.more_horiz,
                                    size: 20,
                                    semanticLabel: '交易操作',
                                  ),
                                  tooltip: '交易操作',
                                  onSelected: _onMenuSelected,
                                  itemBuilder: (context) => [
                                    _menuItem(
                                      action: _TransactionListAction.toggle,
                                      keySuffix: 'toggle',
                                      title: _expanded ? '收起' : '详情',
                                      icon: _expanded
                                          ? Icons.keyboard_arrow_up_rounded
                                          : Icons.keyboard_arrow_down_rounded,
                                    ),
                                    if (!item.isManagedTransaction &&
                                        !item.isSystemSeed)
                                      _menuItem(
                                        action: _TransactionListAction.edit,
                                        keySuffix: 'edit',
                                        title: '编辑',
                                        icon: Icons.edit_outlined,
                                      ),
                                    if (!item.isSystemSeed)
                                      _menuItem(
                                        action: _TransactionListAction.delete,
                                        keySuffix: 'delete',
                                        title: '删除',
                                        icon: Icons.delete_outline,
                                      ),
                                  ],
                                ),
                              ],
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
                if (!widget.isLast)
                  const Divider(height: 1, indent: 52, endIndent: 12),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _TransactionTagChip extends StatelessWidget {
  const _TransactionTagChip({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall
            ?.copyWith(color: color, fontWeight: FontWeight.w700),
      ),
    );
  }
}

class _LoadMoreIndicator extends StatelessWidget {
  const _LoadMoreIndicator({required this.state});

  final TransactionListState state;

  /// 构建分页加载状态提示。
  @override
  Widget build(BuildContext context) {
    if (state.isLoadingMore) {
      return const Padding(
        padding: EdgeInsets.all(16),
        child: Center(child: CircularProgressIndicator()),
      );
    }
    if (!state.hasMore) {
      return const SizedBox(height: 8);
    }
    return const SizedBox(height: 56);
  }
}

/// 量出单行文本的自然宽度，用于金额与备注的取舍。
double _measureTextWidth(BuildContext context, String text, TextStyle? style) {
  final painter = TextPainter(
    text: TextSpan(text: text, style: style),
    textDirection: Directionality.of(context),
    textScaler: MediaQuery.textScalerOf(context),
    maxLines: 1,
  )..layout();
  final width = painter.width;
  painter.dispose();
  return width;
}

/// 按可用宽度截断，返回带省略号的前缀；完整文案留给展开态补足。
String _truncateToWidth(
  BuildContext context,
  String text,
  TextStyle? style,
  double maxWidth,
) {
  if (maxWidth <= 0 || _measureTextWidth(context, text, style) <= maxWidth) {
    return text;
  }
  final runes = text.runes.toList();
  var low = 0;
  var high = runes.length;
  var fitted = 0;
  while (low <= high) {
    final mid = (low + high) ~/ 2;
    final candidate = mid == 0
        ? '…'
        : '${String.fromCharCodes(runes.take(mid))}…';
    if (_measureTextWidth(context, candidate, style) <= maxWidth) {
      fitted = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (fitted <= 0) return '…';
  return '${String.fromCharCodes(runes.take(fitted))}…';
}

/// 摘要标签用短金额：整元去掉小数，保留真实数值。
String _shortMoney(double value) {
  final formatted = formatMoney(value);
  return formatted.endsWith('.00')
      ? formatted.substring(0, formatted.length - 3)
      : formatted;
}

String _ellipsize(String value, int maxRunes) {
  final runes = value.runes;
  if (runes.length <= maxRunes) return value;
  return '${String.fromCharCodes(runes.take(maxRunes))}…';
}

String _formatDateTime(DateTime dateTime) {
  final month = dateTime.month.toString().padLeft(2, '0');
  final day = dateTime.day.toString().padLeft(2, '0');
  return '${dateTime.year}-$month-$day ${_formatTime(dateTime)}';
}

String _formatTime(DateTime dateTime) {
  final hour = dateTime.hour.toString().padLeft(2, '0');
  final minute = dateTime.minute.toString().padLeft(2, '0');
  return '$hour:$minute';
}
