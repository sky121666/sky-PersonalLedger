import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../application/debt_controller.dart';
import '../data/debt_models.dart';
import '../data/debt_money.dart';

/// 手机端分期/负债管理主入口。原有还款提醒仍由提醒页面独立承载。
class DebtPage extends ConsumerStatefulWidget {
  const DebtPage({super.key});

  @override
  ConsumerState<DebtPage> createState() => _DebtPageState();
}

class _DebtPageState extends ConsumerState<DebtPage> {
  bool _detailOpen = false;
  late final Object _origin;
  bool get _sameWorkspace => identical(_origin, _controller.workspaceKey);

  DebtWorkspaceController get _controller =>
      ref.read(debtWorkspaceProvider.notifier);

  @override
  void initState() {
    super.initState();
    _origin = _controller.workspaceKey;
    Future.microtask(() {
      if (!mounted || !_sameWorkspace) return;
      _controller.start();
    });
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(debtWorkspaceProvider);
    if (!_sameWorkspace) {
      return Scaffold(
        appBar: AppBar(title: const Text('分期管理')),
        body: const Center(child: Text('账本已切换，请重新打开分期管理。')),
      );
    }
    return Scaffold(
      appBar: AppBar(
        title: const Text('分期管理'),
        actions: [
          IconButton(
            key: const ValueKey('debt-refresh'),
            tooltip: '刷新分期数据',
            onPressed: state.loading
                ? null
                : () => _controller.load(
                    accountId: state.accountId,
                    planId: state.planId,
                    standaloneOnly: state.standaloneOnly,
                  ),
            icon: const Icon(Icons.refresh),
          ),
          if (state.canWrite)
            IconButton(
              key: const ValueKey('debt-add-plan'),
              tooltip: '新建分期计划',
              onPressed: () => _openPlanForm(state),
              icon: const Icon(Icons.add),
            ),
        ],
      ),
      body: _buildBody(state),
    );
  }

  Widget _buildBody(DebtState state) {
    if (!state.loaded && state.loading) {
      return const _DebtLoadingView(message: '正在加载分期');
    }
    if (!state.loaded && state.error != null) {
      return _DebtErrorView(
        message: state.error!,
        title: '分期数据加载失败',
        onRetry: () => _controller.load(),
      );
    }
    if (state.loaded && !state.supported) {
      return _PageContainer(
        child: ListView(
          children: [
            _DebtSurface(
              accentColor: Theme.of(context).colorScheme.primary,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      _IconBadge(
                        icon: Icons.layers_clear_outlined,
                        color: Theme.of(context).colorScheme.primary,
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(
                          '当前后端尚未开放多分期管理',
                          style: TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Text(
                    '现有账户与旧模式还款继续使用。更新后端后再启用多分期计划。',
                    style: TextStyle(
                      height: 1.5,
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
                  ),
                  const SizedBox(height: 12),
                  Text(
                    '能力版本：${state.capabilities?.contractVersion ?? '未知'}',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: () => _controller.load(
        accountId: state.accountId,
        planId: state.planId,
        standaloneOnly: state.standaloneOnly,
      ),
      child: _PageContainer(
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.only(bottom: 28),
          children: [
            if (state.error != null) _LoadErrorBanner(state: state),
            if (state.storageBlocked) _StorageBlockBanner(state: state),
            if (state.pending != null && !state.storageBlocked)
              _PendingBanner(state: state),
            if (state.writeError != null &&
                state.pending == null &&
                !state.storageBlocked)
              _WriteErrorBanner(
                message: state.writeError!,
                onDismiss: _controller.clearWriteError,
              ),
            const SizedBox(height: 4),
            _ScopeSection(state: state),
            const SizedBox(height: 12),
            if (state.scopedAccount != null) ...[
              _AccountWarnings(account: state.scopedAccount!),
              const SizedBox(height: 12),
            ],
            _BalanceSection(state: state, onPay: () => _openPaymentForm(state)),
            const SizedBox(height: 16),
            _PlanSection(
              state: state,
              onDetails: (plan) => _openPlanDetails(plan, state),
              onPay: (plan) => _openPaymentForm(state, plan: plan),
              onInterest: (plan) => _openInterestForm(plan),
            ),
            const SizedBox(height: 16),
            _OperationSection(
              state: state,
              onOpen: _openOperation,
              onLoadMore: _controller.loadMore,
              onPlanFilter: (planId) => _controller.load(
                accountId: state.accountId,
                planId: planId,
                standaloneOnly: state.standaloneOnly,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _openPlanForm(DebtState state) async {
    if (!state.canWrite) return;
    final command = await showDialog<DebtPlanCommand>(
      context: context,
      builder: (context) => _PlanFormDialog(
        accounts: state.managedAccounts,
        initialAccountId: state.scopedAccount?.canWrite == true
            ? state.scopedAccount!.id
            : null,
      ),
    );
    if (command == null || !mounted) return;
    await _confirmAndSend(
      state,
      command,
      title: '确认新建计划',
      message:
          '计划「${command.name.trim()}」将开始追踪本金 '
          '${formatCents(command.openingCents)}，已入账利息 '
          '${formatCents(command.bookedCents)}。',
      confirmText: '确认创建',
    );
  }

  Future<void> _openPaymentForm(DebtState state, {DebtPlan? plan}) async {
    if (!state.canWrite) return;
    final scoped = state.scopedAccount;
    final standalone = plan?.isStandalone == true ? plan : null;
    if (standalone == null && (scoped == null || !scoped.canWrite)) {
      _showMessage('当前账户不可付款，请先重新加载并核对账户');
      return;
    }
    final plans = standalone != null
        ? [standalone]
        : state.plans
              .where(
                (item) =>
                    item.accountId == scoped?.id &&
                    !item.isCancelled &&
                    !item.isCleared,
              )
              .toList();
    if (plans.isEmpty) {
      _showMessage('当前账户还没有可分期的计划');
      return;
    }
    final sourceAccounts = state.accounts
        .where((account) => !account.isArchived && account.id != scoped?.id)
        .toList();
    final command = await showDialog<DebtPaymentCommand>(
      context: context,
      builder: (context) => _PaymentFormDialog(
        account: standalone == null ? scoped : null,
        standalonePlan: standalone,
        plans: plans,
        sourceAccounts: sourceAccounts,
        externalCashInterest: state.capabilities?.externalCashInterest == true,
      ),
    );
    if (command == null || !mounted) return;
    await _confirmAndSend(
      state,
      command,
      title: '确认登记付款',
      message:
          '付款 ${formatCents(command.amountCents)}，'
          '${command.sourceKind == 'account' ? '从真实账户扣款' : '记为外部来源'}。'
          '提交后账户余额与分期计划会同步刷新。',
      confirmText: '确认付款',
    );
  }

  Future<void> _openInterestForm(DebtPlan plan) async {
    final state = ref.read(debtWorkspaceProvider);
    if (!state.canWrite || plan.isCancelled) return;
    final command = await showDialog<DebtInterestCommand>(
      context: context,
      builder: (context) => _InterestFormDialog(plan: plan),
    );
    if (command == null || !mounted) return;
    await _confirmAndSend(
      state,
      command,
      title: '确认利息入账',
      message:
          '为「${plan.name}」登记已入账利息 '
          '${formatCents(command.amountCents)}。预计未来利息不计入欠款。',
      confirmText: '确认入账',
    );
  }

  Future<void> _confirmAndSend(
    DebtState state,
    DebtCommand command, {
    required String title,
    required String message,
    required String confirmText,
  }) async {
    if (!state.canWrite) {
      _showMessage('当前状态不允许新的财务操作');
      return;
    }
    final confirmed = await _confirmDebt(
      context: context,
      title: title,
      message: message,
      confirmText: confirmText,
      cancelText: '返回核对',
    );
    if (!confirmed || !mounted || !_sameWorkspace) return;
    final success = await _controller.execute(command);
    if (!mounted) return;
    if (success) {
      _showMessage('操作已确认');
    } else {
      final error = ref.read(debtWorkspaceProvider).writeError;
      _showMessage(error ?? '操作结果尚未确认，请重试');
    }
  }

  Future<void> _openPlanDetails(DebtPlan plan, DebtState state) async {
    final action = await showModalBottomSheet<_PlanAction>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (context) => _PlanDetailsSheet(plan: plan, state: state),
    );
    if (!mounted || action == null) return;
    switch (action) {
      case _PlanAction.pay:
        await _openPaymentForm(ref.read(debtWorkspaceProvider), plan: plan);
      case _PlanAction.interest:
        await _openInterestForm(plan);
      case _PlanAction.history:
        await _controller.load(
          accountId: state.accountId,
          planId: plan.id,
          standaloneOnly: state.standaloneOnly,
        );
    }
  }

  Future<void> _openOperation(DebtOperation operation) async {
    if (_detailOpen) return;
    _detailOpen = true;
    try {
      final details = await _controller.details(operation.id);
      if (!mounted) return;
      final action = await showModalBottomSheet<_OperationAction>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        showDragHandle: true,
        builder: (context) => _OperationDetailsSheet(details: details),
      );
      if (!mounted || action == null) return;
      if (action.isReversal) {
        await _reverseOperation(details);
      } else {
        await _openAllocation(
          details.operation.id,
          replaceId: action.replaceId,
        );
      }
    } catch (error) {
      if (mounted) {
        _showMessage(_readError(error, fallback: '操作凭证加载失败，请重试'));
      }
    } finally {
      _detailOpen = false;
    }
  }

  Future<void> _openAllocation(String operationId, {String? replaceId}) async {
    final state = ref.read(debtWorkspaceProvider);
    if (!state.canWrite) return;
    final controller = _controller;
    DebtOperationDetails latest;
    DebtOperationDetails? previous;
    try {
      latest = await controller.details(operationId);
      if (!mounted || !_sameWorkspace) return;
      if (replaceId != null) previous = await controller.details(replaceId);
    } catch (error) {
      if (mounted) _showMessage(_readError(error, fallback: '付款额度加载失败'));
      return;
    }
    if (!mounted || !_sameWorkspace) return;
    if (latest.operation.id != operationId ||
        !latest.operation.isPayment ||
        latest.operation.isReversed) {
      _showMessage('该付款已变更，请重新打开凭证');
      return;
    }
    if (!latest.allocationReady) {
      _showMessage('后端尚未提供完整付款额度，请更新后端后再分配');
      return;
    }
    if (previous != null) {
      final target = previous.operation;
      final booked = previous.allocations.fold<int>(
        debtCentsOf(target.unplannedPayment),
        (sum, part) =>
            sum +
            debtCentsOf(part.principalPaidDelta) +
            debtCentsOf(part.interestPaidDelta),
      );
      if (target.id != replaceId ||
          target.paymentId != operationId ||
          target.kind != 'allocation' ||
          target.isReversed ||
          target.accountId != latest.operation.accountId ||
          !latest.activeAllocations!.any(
            (child) =>
                child.id == target.id &&
                !child.isReversed &&
                debtCentsOf(child.amount) == booked,
          ) ||
          booked <= 0 ||
          booked != debtCentsOf(target.amount)) {
        _showMessage('原分配已变化，请刷新凭证');
        return;
      }
    }
    final originalPlans =
        previous?.allocations.map((row) => row.planId).toSet() ??
        const <String>{};
    final accountPlans = state.plans
        .where(
          (plan) =>
              plan.accountId == latest.operation.accountId &&
              !plan.isCancelled &&
              (!plan.isCleared || originalPlans.contains(plan.id)),
        )
        .toList();
    if (!accountPlans.map((p) => p.id).toSet().containsAll(originalPlans)) {
      _showMessage('原计划已变化，请刷新凭证');
      return;
    }
    if (accountPlans.isEmpty && previous == null) {
      _showMessage('没有可分配的分期计划');
      return;
    }
    final availableCents =
        debtCentsOf(latest.unallocatedAmount!) +
        debtCentsOf(previous?.operation.amount ?? 0);
    final command = await showDialog<DebtAllocationCommand>(
      context: context,
      builder: (context) => _AllocationFormDialog(
        details: latest,
        previous: previous,
        plans: accountPlans,
        availableCents: availableCents,
      ),
    );
    if (command == null || !mounted || !_sameWorkspace) {
      return;
    }
    final total = command.allocations.fold<int>(
      command.unplannedCents,
      (sum, part) => sum + part.totalCents,
    );
    await _confirmAndSend(
      ref.read(debtWorkspaceProvider),
      command,
      title: previous == null ? '确认分配付款' : '确认重新分配',
      message: previous == null
          ? '分配 ${formatCents(total)}，不会再次扣款。'
          : '将原分配 ${formatDebtAmount(previous.operation.amount)} 替换为 ${formatCents(total)}，不会再次扣款。',
      confirmText: '确认分配',
    );
  }

  Future<void> _reverseOperation(DebtOperationDetails details) async {
    final state = ref.read(debtWorkspaceProvider);
    if (!state.canWrite) return;
    final operation = details.operation;
    final confirmed = await _confirmDebt(
      context: context,
      title: '确认撤销操作',
      message:
          '将撤销「${operation.kindLabel}」${formatCents(debtCentsOf(operation.amount))}，'
          '并生成一笔反向操作。原凭证保留在历史中。',
      confirmText: '确认撤销',
      cancelText: '返回核对',
      isDanger: true,
    );
    if (!confirmed || !mounted || !_sameWorkspace) return;
    final success = await _controller.execute(
      DebtReversalCommand(operation.id),
    );
    if (!mounted) return;
    _showMessage(
      success
          ? '撤销已确认'
          : ref.read(debtWorkspaceProvider).writeError ?? '撤销结果尚未确认，请重试',
    );
  }

  void _showMessage(String message) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(message)));
  }
}

String _readError(Object error, {required String fallback}) {
  if (error is DebtValidationException) return error.message;
  final text = error.toString();
  return text.isEmpty || text == 'Exception' ? fallback : text;
}

String _formatDate(DateTime? value) {
  if (value == null) return '时间未知';
  final local = value.toLocal();
  String two(int number) => number.toString().padLeft(2, '0');
  return '${local.year}-${two(local.month)}-${two(local.day)} '
      '${two(local.hour)}:${two(local.minute)}';
}

class _ScopeSection extends StatelessWidget {
  const _ScopeSection({required this.state});

  final DebtState state;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final value = state.accountId.isNotEmpty
        ? state.accountId
        : state.standaloneOnly
        ? 'standalone'
        : 'all';
    final known = <String>{
      'all',
      'standalone',
      for (final account in state.managedAccounts) account.id,
    };
    final items = <DropdownMenuItem<String>>[
      const DropdownMenuItem(value: 'all', child: Text('全部计划')),
      for (final account in state.managedAccounts)
        DropdownMenuItem(
          value: account.id,
          child: Text(
            '${account.name}${account.isArchived ? '（已归档）' : ''}',
            overflow: TextOverflow.ellipsis,
          ),
        ),
      const DropdownMenuItem(value: 'standalone', child: Text('独立计划')),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: DropdownButtonFormField<String>(
                key: ValueKey('debt-scope-$value'),
                initialValue: known.contains(value) ? value : 'all',
                isExpanded: true,
                decoration: const InputDecoration(
                  labelText: '查看范围',
                  prefixIcon: Icon(Icons.filter_alt_outlined),
                ),
                items: items,
                onChanged: state.saving
                    ? null
                    : (next) {
                        if (next == null) return;
                        final controller = ProviderScope.containerOf(
                          context,
                          listen: false,
                        ).read(debtWorkspaceProvider.notifier);
                        controller.load(
                          accountId: next == 'all' || next == 'standalone'
                              ? ''
                              : next,
                          planId: '',
                          standaloneOnly: next == 'standalone',
                        );
                      },
              ),
            ),
          ],
        ),
        if (state.managedAccounts.isEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(
              '新建负债账户时可开启多分期。',
              style: TextStyle(
                color: colorScheme.onSurfaceVariant,
                height: 1.4,
              ),
            ),
          ),
      ],
    );
  }
}

class _AccountWarnings extends StatelessWidget {
  const _AccountWarnings({required this.account});

  final DebtAccount account;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final warnings = <String>[
      if (!account.isManaged) '此账户保持旧模式，已有还款与提醒不受影响，不自动转换。',
      if (account.isArchived) '此账户已归档，恢复账户后才能登记新的付款。',
      if (account.needsReview)
        '有 ${formatDebtAmount(account.debtUnclassified)} 待核对差量，新的付款与分配已停用。',
    ];
    if (warnings.isEmpty) return const SizedBox.shrink();
    return _DebtSurface(
      accentColor: _warningColor(context),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final warning in warnings)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    Icons.info_outline,
                    size: 18,
                    color: colorScheme.onSurfaceVariant,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(warning, style: const TextStyle(height: 1.4)),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _BalanceSection extends StatelessWidget {
  const _BalanceSection({required this.state, required this.onPay});

  final DebtState state;
  final VoidCallback onPay;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final breakdown = state.balanceBreakdown;
    final warning = _warningColor(context);
    final colors = {
      'principal': colorScheme.primary,
      'interest': warning,
      'unplanned': colorScheme.error,
    };
    return _DebtSurface(
      accentColor: colorScheme.primary,
      semanticLabel: '账户欠款与余额构成',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              _IconBadge(
                icon: Icons.account_balance_outlined,
                color: colorScheme.primary,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      breakdown == null ? '待还合计' : '账户欠款',
                      style: Theme.of(context).textTheme.bodySmall
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                    Text(
                      formatCents(
                        breakdown?.balanceCents ??
                            state.principalCents + state.interestCents,
                      ),
                      style: Theme.of(context).textTheme.headlineSmall
                          ?.copyWith(
                            fontWeight: FontWeight.w900,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                    ),
                  ],
                ),
              ),
              if (breakdown != null)
                FilledButton.tonalIcon(
                  key: const ValueKey('debt-pay'),
                  onPressed:
                      state.canWrite && state.scopedAccount?.canWrite == true
                      ? onPay
                      : null,
                  icon: const Icon(Icons.north_east, size: 18),
                  label: const Text('付款'),
                ),
            ],
          ),
          const SizedBox(height: 12),
          if (breakdown != null) ...[
            Text(
              '累计已付 ${formatCents(state.paidCents)}（历史，不计入欠款）',
              style: Theme.of(context).textTheme.bodySmall
                  ?.copyWith(color: colorScheme.onSurfaceVariant),
            ),
            const SizedBox(height: 10),
            if (breakdown.segmentable && breakdown.grossCents > 0) ...[
              _SegmentBar(breakdown: breakdown, colors: colors),
              const SizedBox(height: 10),
              Wrap(
                spacing: 16,
                runSpacing: 6,
                children: [
                  for (final segment in breakdown.segments)
                    _LegendItem(segment: segment, color: colors[segment.key]!),
                ],
              ),
            ] else ...[
              _RawBalanceList(breakdown: breakdown),
              if (breakdown.differenceCents != 0 ||
                  breakdown.anomalies.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    [
                      ...breakdown.anomalies.where(
                        (message) => message != '构成合计与账户欠款不一致',
                      ),
                      if (breakdown.differenceCents != 0)
                        '构成合计与账户欠款相差 ${formatCents(breakdown.differenceCents.abs())}',
                      '已按账户原口径展示。',
                    ].join('，'),
                    style: TextStyle(color: warning, height: 1.4),
                  ),
                ),
            ],
            const SizedBox(height: 8),
            Theme(
              data: Theme.of(context)
                  .copyWith(dividerColor: Colors.transparent),
              child: ExpansionTile(
                tilePadding: EdgeInsets.zero,
                childrenPadding: const EdgeInsets.only(bottom: 8),
                leading: const Icon(Icons.info_outline, size: 20),
                title: const Text('余额说明', style: TextStyle(fontSize: 14)),
                children: [
                  Text(
                    '计划本金与已入账未付利息，加上未归计划欠款，再减去未分配付款，'
                    '构成账户当前欠款。建立计划只划分已有欠款；预计利息与累计已付'
                    '均不计入当前欠款。还清当前余额不代表银行已出具结清证明。',
                    style: TextStyle(
                      height: 1.5,
                      color: colorScheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
            ),
          ] else ...[
            _UnscopedTotals(state: state),
          ],
        ],
      ),
    );
  }
}

class _SegmentBar extends StatelessWidget {
  const _SegmentBar({required this.breakdown, required this.colors});

  final DebtBalanceBreakdown breakdown;
  final Map<String, Color> colors;

  @override
  Widget build(BuildContext context) {
    final visible = breakdown.segments
        .where((segment) => segment.cents > 0)
        .toList();
    return Semantics(
      label:
          '余额构成：${visible.map((segment) => '${segment.label} '
              '${formatCents(segment.cents)}').join('，')}',
      child: ClipRRect(
        borderRadius: BorderRadius.circular(8),
        child: SizedBox(
          height: 12,
          child: Row(
            children: [
              for (final segment in visible)
                Expanded(
                  flex: segment.cents,
                  child: ColoredBox(color: colors[segment.key]!),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _LegendItem extends StatelessWidget {
  const _LegendItem({required this.segment, required this.color});

  final DebtBalanceSegment segment;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 9,
          height: 9,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
        const SizedBox(width: 5),
        Flexible(
          child: Text(
            '${segment.label} ${formatCents(segment.cents)}',
            style: Theme.of(context).textTheme.bodySmall
                ?.copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
          ),
        ),
      ],
    );
  }
}

class _RawBalanceList extends StatelessWidget {
  const _RawBalanceList({required this.breakdown});

  final DebtBalanceBreakdown breakdown;

  @override
  Widget build(BuildContext context) {
    final rows = <(String, int)>[
      ('待还本金', breakdown.principalCents),
      ('已入账未付利息', breakdown.interestCents),
      ('未归计划欠款', breakdown.unplannedCents),
      if (breakdown.unappliedCents != 0)
        (
          breakdown.unappliedCents > 0 ? '未分配付款（扣减）' : '未分配付款',
          breakdown.unappliedCents,
        ),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final row in rows)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 2),
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              spacing: 8,
              children: [
                Text(row.$1),
                Text(
                  formatCents(row.$2),
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    fontFeatures: [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

class _UnscopedTotals extends StatelessWidget {
  const _UnscopedTotals({required this.state});

  final DebtState state;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 20,
      runSpacing: 10,
      children: [
        _Metric(label: '待还本金', value: formatCents(state.principalCents)),
        _Metric(label: '已入账未付利息', value: formatCents(state.interestCents)),
        _Metric(label: '累计已付', value: formatCents(state.paidCents)),
      ],
    );
  }
}

class _Metric extends StatelessWidget {
  const _Metric({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: Theme.of(context).textTheme.bodySmall
              ?.copyWith(color: Theme.of(context).colorScheme.onSurfaceVariant),
        ),
        const SizedBox(height: 2),
        Text(
          value,
          style: const TextStyle(
            fontWeight: FontWeight.w800,
            fontFeatures: [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}

class _PlanSection extends StatelessWidget {
  const _PlanSection({
    required this.state,
    required this.onDetails,
    required this.onPay,
    required this.onInterest,
  });

  final DebtState state;
  final ValueChanged<DebtPlan> onDetails;
  final ValueChanged<DebtPlan> onPay;
  final ValueChanged<DebtPlan> onInterest;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final plans = state.visiblePlans;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const Expanded(
              child: Text(
                '分期计划',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
              ),
            ),
            Text(
              '${plans.length} 笔',
              style: TextStyle(color: colorScheme.onSurfaceVariant),
            ),
          ],
        ),
        const SizedBox(height: 8),
        if (plans.isEmpty)
          _DebtSurface(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 16),
              child: Text(
                '暂无分期计划。可把未归计划欠款拆成多笔计划，或建立独立计划。',
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: colorScheme.onSurfaceVariant,
                  height: 1.5,
                ),
              ),
            ),
          )
        else
          for (final plan in plans)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: _PlanCard(
                plan: plan,
                state: state,
                onTap: () => onDetails(plan),
                onPay: () => onPay(plan),
                onInterest: () => onInterest(plan),
              ),
            ),
      ],
    );
  }
}

class _PrincipalProgress extends StatelessWidget {
  const _PrincipalProgress(this.plan);
  final DebtPlan plan;

  @override
  Widget build(BuildContext context) {
    final values = [
      plan.originalPrincipal,
      plan.openingPrincipal,
      plan.principalPaid,
      plan.principalBalance,
    ];
    if (plan.isCancelled || values.any((v) => !v.isFinite)) {
      return const SizedBox.shrink();
    }
    final [original, opening, paid, remaining] = values
        .map(debtCentsOf)
        .toList();
    if (opening > original ||
        paid < 0 ||
        remaining < 0 ||
        paid + remaining != opening) {
      return Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(
          paid > opening && opening >= 0
              ? '已付本金超过追踪起点，请核对付款记录'
              : '本金构成不一致，请核对计划与付款记录',
          style: TextStyle(color: _warningColor(context)),
        ),
      );
    }
    if (opening == 0) return const SizedBox.shrink();
    final colors = Theme.of(context).colorScheme;
    final ratio = paid / opening;
    final percent = ratio * 100;
    final label = percent > 0 && percent < 0.1
        ? '<0.1%'
        : percent > 99.9 && remaining > 0
        ? '>99.9%'
        : '${percent.toStringAsFixed(1).replaceFirst(RegExp(r'\.0$'), '')}%';
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            '追踪以来已还本金 $label',
            style: Theme.of(context).textTheme.bodySmall
                ?.copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
          ),
          const SizedBox(height: 5),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: SizedBox(
              height: 4,
              child: ColoredBox(
                color: colors.surfaceContainerHighest,
                child: FractionallySizedBox(
                  alignment: Alignment.centerLeft,
                  widthFactor: ratio,
                  child: ColoredBox(color: colors.primary),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _PlanCard extends StatelessWidget {
  const _PlanCard({
    required this.plan,
    required this.state,
    required this.onTap,
    required this.onPay,
    required this.onInterest,
  });

  final DebtPlan plan;
  final DebtState state;
  final VoidCallback onTap;
  final VoidCallback onPay;
  final VoidCallback onInterest;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final warning = _warningColor(context);
    final account = state.accounts
        .where((item) => item.id == plan.accountId)
        .firstOrNull;
    final canWrite =
        state.canWrite &&
        !plan.isCancelled &&
        !plan.isCleared &&
        (plan.accountId == null || account?.canWrite == true);
    return _DebtSurface(
      key: ValueKey('debt-plan-${plan.id}'),
      onTap: onTap,
      accentColor: plan.isCancelled ? colorScheme.outline : colorScheme.primary,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      plan.name,
                      style: const TextStyle(fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      plan.isStandalone ? '独立计划' : account?.name ?? '关联账户',
                      style: TextStyle(
                        fontSize: 12,
                        color: colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: plan.isCancelled
                      ? colorScheme.surfaceContainerHighest
                      : colorScheme.primaryContainer,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  plan.statusLabel,
                  style: TextStyle(
                    fontSize: 11,
                    color: plan.isCancelled
                        ? colorScheme.onSurfaceVariant
                        : colorScheme.onPrimaryContainer,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 22,
            runSpacing: 8,
            children: [
              _Metric(
                label: '待还本金',
                value: formatDebtAmount(plan.principalBalance),
              ),
              _Metric(
                label: '已入账未付利息',
                value: formatDebtAmount(plan.interestBalance),
              ),
            ],
          ),
          _PrincipalProgress(plan),
          const SizedBox(height: 8),
          Text(
            '已付本金 ${formatDebtAmount(plan.principalPaid)} · '
            '已付利息 ${formatDebtAmount(plan.interestPaid)}',
            style: TextStyle(
              fontSize: 12,
              color: colorScheme.onSurfaceVariant,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
          if (plan.estimatedInterest != null)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                '预计未来利息 ${formatDebtAmount(plan.estimatedInterest!)}（不计入欠款）',
                style: TextStyle(fontSize: 12, color: warning),
              ),
            ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            children: [
              if (plan.isStandalone)
                TextButton.icon(
                  key: ValueKey('debt-plan-pay-${plan.id}'),
                  onPressed: canWrite && state.capabilities?.supported == true
                      ? onPay
                      : null,
                  icon: const Icon(Icons.north_east, size: 17),
                  label: const Text('登记付款'),
                ),
              TextButton.icon(
                key: ValueKey('debt-plan-interest-${plan.id}'),
                onPressed: canWrite ? onInterest : null,
                icon: const Icon(Icons.percent, size: 17),
                label: const Text('利息入账'),
              ),
              if (state.capabilities?.operationHistory == true)
                TextButton(
                  key: ValueKey('debt-plan-history-${plan.id}'),
                  onPressed: () {
                    // 计划详情中也能进入凭证，这里直接复用详情面板入口。
                    onTap();
                  },
                  child: const Text('计划详情'),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _OperationSection extends StatelessWidget {
  const _OperationSection({
    required this.state,
    required this.onOpen,
    required this.onLoadMore,
    required this.onPlanFilter,
  });

  final DebtState state;
  final ValueChanged<DebtOperation> onOpen;
  final Future<void> Function() onLoadMore;
  final ValueChanged<String> onPlanFilter;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final operations = state.visibleOperations;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const Expanded(
              child: Text(
                '操作记录',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
              ),
            ),
            Text(
              state.capabilities?.operationHistory == true
                  ? '已加载 ${operations.length} 条'
                  : '最近 ${operations.length} 条',
              style: TextStyle(color: colorScheme.onSurfaceVariant),
            ),
          ],
        ),
        if (state.capabilities?.operationHistory == true) ...[
          const SizedBox(height: 8),
          DropdownButtonFormField<String>(
            key: ValueKey('debt-plan-filter-${state.planId}'),
            initialValue: state.planId,
            isExpanded: true,
            decoration: const InputDecoration(
              labelText: '凭证范围',
              prefixIcon: Icon(Icons.receipt_long_outlined),
            ),
            items: [
              const DropdownMenuItem(value: '', child: Text('当前范围全部凭证')),
              for (final plan in state.visiblePlans)
                DropdownMenuItem(
                  value: plan.id,
                  child: Text(plan.name, overflow: TextOverflow.ellipsis),
                ),
            ],
            onChanged: state.saving
                ? null
                : (value) => onPlanFilter(value ?? ''),
          ),
        ] else
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              '当前后端仅返回最近 100 条凭证，更新后可按计划加载更早记录。',
              style: TextStyle(
                fontSize: 12,
                color: colorScheme.onSurfaceVariant,
                height: 1.4,
              ),
            ),
          ),
        const SizedBox(height: 8),
        if (state.historyError != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text(
              state.historyError!,
              style: TextStyle(color: colorScheme.error),
            ),
          ),
        if (operations.isEmpty)
          _DebtSurface(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 16),
              child: Text(
                '还没有分期操作凭证',
                textAlign: TextAlign.center,
                style: TextStyle(color: colorScheme.onSurfaceVariant),
              ),
            ),
          )
        else
          _DebtSurface(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Column(
              children: [
                for (final operation in operations)
                  _OperationTile(
                    operation: operation,
                    onTap: () => onOpen(operation),
                  ),
              ],
            ),
          ),
        if (state.hasMore || state.historyLoading)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Center(
              child: state.historyLoading
                  ? const Padding(
                      padding: EdgeInsets.all(8),
                      child: SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(strokeWidth: 2.4),
                      ),
                    )
                  : TextButton.icon(
                      key: const ValueKey('debt-load-more'),
                      onPressed: onLoadMore,
                      icon: const Icon(Icons.expand_more),
                      label: const Text('加载更早凭证'),
                    ),
            ),
          ),
      ],
    );
  }
}

class _OperationTile extends StatelessWidget {
  const _OperationTile({required this.operation, required this.onTap});

  final DebtOperation operation;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final reversed = operation.isReversed;
    return ListTile(
      key: ValueKey('debt-operation-${operation.id}'),
      onTap: onTap,
      contentPadding: const EdgeInsets.symmetric(horizontal: 8),
      leading: _IconBadge(
        icon: _operationIcon(operation.kind),
        color: reversed ? colorScheme.outline : colorScheme.primary,
        size: 36,
        iconSize: 18,
      ),
      title: Row(
        children: [
          Expanded(child: Text(operation.kindLabel)),
          Text(
            formatDebtAmount(operation.amount),
            style: const TextStyle(
              fontWeight: FontWeight.w700,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
      subtitle: Text(
        '${_formatDate(operation.createdAt)}'
        '${reversed ? ' · 已撤销' : ''}'
        '${operation.unappliedAmount != 0 ? ' · 未分配 ${formatDebtAmount(operation.unappliedAmount)}' : ''}',
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
      ),
      trailing: const Icon(Icons.chevron_right, size: 20),
    );
  }
}

IconData _operationIcon(String kind) => switch (kind) {
  'payment' || 'transfer_payment' => Icons.north_east,
  'allocation' => Icons.call_split,
  'interest_charge' => Icons.percent,
  'reversal' => Icons.undo,
  'plan_open' || 'account_open' => Icons.flag_outlined,
  _ => Icons.receipt_long_outlined,
};

class _LoadErrorBanner extends StatelessWidget {
  const _LoadErrorBanner({required this.state});

  final DebtState state;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      key: const ValueKey('debt-load-error'),
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: colorScheme.errorContainer,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            state.error!,
            style: TextStyle(color: colorScheme.onErrorContainer, height: 1.4),
          ),
          const SizedBox(height: 4),
          Text(
            '已加载内容仍保留，新的财务操作暂已停用。',
            style: TextStyle(fontSize: 12, color: colorScheme.onErrorContainer),
          ),
          TextButton(
            onPressed: () => ProviderScope.containerOf(context, listen: false)
                .read(debtWorkspaceProvider.notifier)
                .load(
                  accountId: state.accountId,
                  planId: state.planId,
                  standaloneOnly: state.standaloneOnly,
                ),
            child: const Text('重新加载'),
          ),
        ],
      ),
    );
  }
}

class _StorageBlockBanner extends StatelessWidget {
  const _StorageBlockBanner({required this.state});

  final DebtState state;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      key: const ValueKey('debt-storage-blocked'),
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: colorScheme.errorContainer,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '待确认记录未核对',
            style: TextStyle(
              fontWeight: FontWeight.w800,
              color: colorScheme.onErrorContainer,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            '新的财务操作已暂停，避免重复扣款。只读内容仍可查看。',
            style: TextStyle(height: 1.4, color: colorScheme.onErrorContainer),
          ),
          const SizedBox(height: 4),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              key: const ValueKey('debt-reread'),
              onPressed: state.saving
                  ? null
                  : () => ProviderScope.containerOf(
                      context,
                      listen: false,
                    ).read(debtWorkspaceProvider.notifier).restorePending(),
              child: const Text('重新读取'),
            ),
          ),
        ],
      ),
    );
  }
}

class _PendingBanner extends StatelessWidget {
  const _PendingBanner({required this.state});

  final DebtState state;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final pending = state.pending!;
    final amount = pending.amountCents;
    final title = pending.confirmed
        ? '操作已确认，待清理本地记录'
        : pending.restored
        ? '已恢复待确认操作'
        : '上次操作结果尚未确认';
    final command = pending.command;
    final plan = state.plans.where((p) => p.id == command.target).firstOrNull;
    final account = state.accounts
        .where((a) => a.id == command.target)
        .firstOrNull;
    final operation = state.operations
        .where((o) => o.id == command.target)
        .firstOrNull;
    final target = switch (command) {
      DebtPlanCommand(:final name) => name,
      DebtPaymentCommand(:final standalonePlanId) =>
        standalonePlanId == null ? account?.name : plan?.name,
      DebtInterestCommand() => plan?.name,
      DebtAllocationCommand() || DebtReversalCommand() =>
        operation == null
            ? null
            : '${operation.kindLabel} ${formatCents(debtCentsOf(operation.amount))}',
    };
    final detail = [
      if (target != null && target.isNotEmpty) target,
      pending.label,
      if (amount != null) formatCents(amount),
    ].join(' · ');
    return Container(
      key: const ValueKey('debt-pending'),
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 10),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerLow,
        border: Border.all(color: colorScheme.outlineVariant),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(
                pending.confirmed
                    ? Icons.check_circle_outline
                    : Icons.schedule_outlined,
                color: colorScheme.primary,
                size: 20,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  title,
                  style: Theme.of(context).textTheme.titleSmall
                      ?.copyWith(fontWeight: FontWeight.w700),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(detail, style: Theme.of(context).textTheme.bodyMedium),
          const SizedBox(height: 8),
          Align(
            alignment: Alignment.centerRight,
            child: FilledButton.tonalIcon(
              key: const ValueKey('debt-retry'),
              onPressed: state.saving || state.loading
                  ? null
                  : () => _retry(context, state),
              icon: const Icon(Icons.refresh_rounded, size: 18),
              label: Text(
                state.saving
                    ? '正在确认…'
                    : pending.confirmed
                    ? '再次核对'
                    : '重试原操作',
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _retry(BuildContext context, DebtState state) async {
    final controller = ProviderScope.containerOf(
      context,
      listen: false,
    ).read(debtWorkspaceProvider.notifier);
    final success = await controller.retryPending();
    if (!context.mounted) return;
    final latest = ProviderScope.containerOf(
      context,
      listen: false,
    ).read(debtWorkspaceProvider);
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(
            success ? '操作已确认' : latest.writeError ?? '操作结果尚未确认，请重试',
          ),
        ),
      );
  }
}

class _WriteErrorBanner extends StatelessWidget {
  const _WriteErrorBanner({required this.message, required this.onDismiss});

  final String message;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      key: const ValueKey('debt-write-error'),
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: colorScheme.errorContainer,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              message,
              style: TextStyle(
                color: colorScheme.onErrorContainer,
                height: 1.4,
              ),
            ),
          ),
          IconButton(
            tooltip: '关闭提示',
            onPressed: onDismiss,
            icon: Icon(Icons.close, color: colorScheme.onErrorContainer),
          ),
        ],
      ),
    );
  }
}

enum _PlanAction { pay, interest, history }

class _OperationAction {
  const _OperationAction([this.replaceId]) : isReversal = false;
  const _OperationAction._reverse() : isReversal = true, replaceId = null;
  final String? replaceId;
  final bool isReversal;
  static const allocate = _OperationAction();
  static const reverse = _OperationAction._reverse();
}

class _PlanDetailsSheet extends StatelessWidget {
  const _PlanDetailsSheet({required this.plan, required this.state});

  final DebtPlan plan;
  final DebtState state;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final planAccount = state.accounts
        .where((account) => account.id == plan.accountId)
        .firstOrNull;
    final canWritePlan =
        state.canWrite &&
        !plan.isCancelled &&
        !plan.isCleared &&
        (plan.accountId == null || planAccount?.canWrite == true);
    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * 0.85,
      ),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              plan.name,
              style: Theme.of(context).textTheme.titleLarge
                  ?.copyWith(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 4),
            Text(
              '${plan.isStandalone ? '独立计划' : '关联账户'} · ${plan.statusLabel} · '
              '版本 ${plan.version}',
              style: TextStyle(color: colorScheme.onSurfaceVariant),
            ),
            const Divider(height: 24),
            _DetailRow(
              label: '原始本金',
              value: formatDebtAmount(plan.originalPrincipal),
            ),
            _DetailRow(
              label: '开始追踪时本金',
              value: formatDebtAmount(plan.openingPrincipal),
            ),
            _DetailRow(
              label: '待还本金',
              value: formatDebtAmount(plan.principalBalance),
            ),
            _DetailRow(
              label: '已入账未付利息',
              value: formatDebtAmount(plan.interestBalance),
            ),
            _DetailRow(
              label: '预计未来利息',
              value: plan.estimatedInterest == null
                  ? '未填写'
                  : '${formatDebtAmount(plan.estimatedInterest!)}（不计入欠款）',
            ),
            _DetailRow(
              label: '累计已付',
              value:
                  '本金 ${formatDebtAmount(plan.principalPaid)} · '
                  '利息 ${formatDebtAmount(plan.interestPaid)}',
            ),
            _DetailRow(label: '建立时间', value: _formatDate(plan.createdAt)),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                if (plan.isStandalone)
                  FilledButton.tonal(
                    onPressed: canWritePlan
                        ? () => Navigator.of(context).pop(_PlanAction.pay)
                        : null,
                    child: const Text('登记付款'),
                  ),
                OutlinedButton(
                  onPressed: canWritePlan
                      ? () => Navigator.of(context).pop(_PlanAction.interest)
                      : null,
                  child: const Text('利息入账'),
                ),
                TextButton(
                  onPressed: () =>
                      Navigator.of(context).pop(_PlanAction.history),
                  child: const Text('只查看此计划凭证'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _OperationDetailsSheet extends StatelessWidget {
  const _OperationDetailsSheet({required this.details});

  final DebtOperationDetails details;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final warning = _warningColor(context);
    final operation = details.operation;
    final state = ProviderScope.containerOf(context)
        .read(debtWorkspaceProvider);
    final canAllocate =
        state.canWrite &&
        operation.isPayment &&
        !operation.isReversed &&
        details.allocationReady &&
        debtCentsOf(details.unallocatedAmount ?? 0) > 0;
    final canReverse = state.canWrite && operation.canReverse;
    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * 0.9,
      ),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                _IconBadge(
                  icon: _operationIcon(operation.kind),
                  color: colorScheme.primary,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        operation.kindLabel,
                        style: Theme.of(context).textTheme.titleLarge
                            ?.copyWith(fontWeight: FontWeight.w800),
                      ),
                      Text(
                        _formatDate(operation.createdAt),
                        style: TextStyle(color: colorScheme.onSurfaceVariant),
                      ),
                    ],
                  ),
                ),
                Text(
                  formatDebtAmount(operation.amount),
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 18,
                    fontFeatures: [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
            if (operation.isReversed)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  '此操作已撤销，原凭证保留在历史中。',
                  style: TextStyle(color: warning),
                ),
              ),
            if (operation.reversalOf != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  '这是一笔纠错撤销操作。',
                  style: TextStyle(color: colorScheme.onSurfaceVariant),
                ),
              ),
            const Divider(height: 24),
            if (details.allocations.isNotEmpty) ...[
              const Text('付款分配', style: TextStyle(fontWeight: FontWeight.w800)),
              const SizedBox(height: 6),
              for (final allocation in details.allocations)
                _DetailRow(
                  label: _planName(context, allocation.planId),
                  value:
                      '本金 ${formatDebtAmount(allocation.principalPaidDelta)} · '
                      '利息 ${formatDebtAmount(allocation.interestPaidDelta)}'
                      '${allocation.cashInterest != 0 ? ' · 当次利息 ${formatDebtAmount(allocation.cashInterest)}' : ''}',
                ),
            ],
            if (details.unallocatedAmount != null)
              _DetailRow(
                label: '仍可分配',
                value: formatDebtAmount(details.unallocatedAmount!),
              ),
            if (operation.unplannedPayment != 0)
              _DetailRow(
                label: '未归计划付款',
                value: formatDebtAmount(operation.unplannedPayment),
              ),
            if (operation.unappliedAmount != 0)
              _DetailRow(
                label: '暂不分配',
                value: formatDebtAmount(operation.unappliedAmount),
              ),
            if (operation.isPayment &&
                !operation.isReversed &&
                details.allocationReady)
              for (final child in details.activeAllocations!)
                if (!child.isReversed &&
                    child.kind == 'allocation' &&
                    child.paymentId == operation.id)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text('已分配 ${formatDebtAmount(child.amount)}'),
                    trailing: TextButton(
                      key: ValueKey('debt-replace-${child.id}'),
                      onPressed: state.canWrite
                          ? () =>
                                Navigator.of(context)
                                    .pop(_OperationAction(child.id))
                          : null,
                      child: const Text('重新分配'),
                    ),
                  ),
            if (details.accountEffects.isNotEmpty) ...[
              const SizedBox(height: 10),
              const Text('账户影响', style: TextStyle(fontWeight: FontWeight.w800)),
              const SizedBox(height: 4),
              for (final effect in details.accountEffects)
                _DetailRow(
                  label: '${effect.type} · ${effect.accountId}',
                  value:
                      '${formatDebtAmount(effect.balanceBefore)} → '
                      '${formatDebtAmount(effect.balanceAfter)}',
                ),
            ],
            if (details.transactions.isNotEmpty) ...[
              const SizedBox(height: 10),
              const Text('关联流水', style: TextStyle(fontWeight: FontWeight.w800)),
              const SizedBox(height: 4),
              for (final transaction in details.transactions)
                _DetailRow(
                  label:
                      '${transaction.type} · ${_formatDate(transaction.transactionDate)}',
                  value: formatDebtAmount(transaction.amount),
                ),
            ],
            const SizedBox(height: 16),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                if (operation.isPayment)
                  FilledButton.tonal(
                    key: const ValueKey('debt-operation-allocate'),
                    onPressed: canAllocate
                        ? () =>
                              Navigator.of(context)
                                  .pop(_OperationAction.allocate)
                        : null,
                    child: const Text('分配付款'),
                  ),
                OutlinedButton(
                  key: const ValueKey('debt-operation-reverse'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: colorScheme.error,
                  ),
                  onPressed: canReverse
                      ? () =>
                            Navigator.of(context).pop(_OperationAction.reverse)
                      : null,
                  child: const Text('撤销此操作'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  String _planName(BuildContext context, String id) {
    final state = ProviderScope.containerOf(
      context,
      listen: false,
    ).read(debtWorkspaceProvider);
    for (final plan in state.plans) {
      if (plan.id == id) return plan.name;
    }
    return '分期计划';
  }
}

class _DetailRow extends StatelessWidget {
  const _DetailRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            flex: 3,
            child: Text(
              label,
              style: TextStyle(
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            flex: 4,
            child: Text(
              value,
              textAlign: TextAlign.end,
              style: const TextStyle(
                fontWeight: FontWeight.w600,
                fontFeatures: [FontFeature.tabularFigures()],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _PlanFormDialog extends StatefulWidget {
  const _PlanFormDialog({required this.accounts, this.initialAccountId});

  final List<DebtAccount> accounts;
  final String? initialAccountId;

  @override
  State<_PlanFormDialog> createState() => _PlanFormDialogState();
}

class _PlanFormDialogState extends State<_PlanFormDialog> {
  final _name = TextEditingController();
  final _original = TextEditingController();
  final _opening = TextEditingController();
  final _booked = TextEditingController();
  final _estimated = TextEditingController();
  late String _target;
  String? _error;

  @override
  void initState() {
    super.initState();
    final usable = widget.accounts
        .where((account) => account.canWrite)
        .map((account) => account.id)
        .toSet();
    _target =
        widget.initialAccountId != null &&
            usable.contains(widget.initialAccountId)
        ? widget.initialAccountId!
        : usable.isEmpty
        ? 'standalone'
        : widget.initialAccountId ?? 'standalone';
  }

  @override
  void dispose() {
    _name.dispose();
    _original.dispose();
    _opening.dispose();
    _booked.dispose();
    _estimated.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final account = widget.accounts
        .where((item) => item.id == _target)
        .firstOrNull;
    return _DebtFormDialog(
      title: '新建分期计划',
      error: _error,
      submitLabel: '下一步',
      onSubmit: _submit,
      children: [
        TextField(
          key: const ValueKey('debt-plan-name'),
          controller: _name,
          maxLength: 100,
          decoration: const InputDecoration(
            labelText: '计划名称',
            hintText: '例如：招商信用卡 12 期',
            prefixIcon: Icon(Icons.label_outline),
          ),
        ),
        DropdownButtonFormField<String>(
          key: const ValueKey('debt-plan-target'),
          initialValue: _target,
          isExpanded: true,
          decoration: const InputDecoration(
            labelText: '计划范围',
            prefixIcon: Icon(Icons.account_balance_wallet_outlined),
          ),
          items: [
            for (final item in widget.accounts.where((item) => item.canWrite))
              DropdownMenuItem(
                value: item.id,
                child: Text(
                  '${item.name} · 未归 ${formatDebtAmount(item.unplannedDebt)}',
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            const DropdownMenuItem(value: 'standalone', child: Text('独立计划')),
          ],
          onChanged: (value) => setState(() {
            _target = value ?? 'standalone';
            _error = null;
          }),
        ),
        if (account != null && account.needsReview)
          Text(
            '此账户有待核对差量，暂不能建立计划。',
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
        TextField(
          key: const ValueKey('debt-plan-original'),
          controller: _original,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [_decimalFormatter],
          decoration: const InputDecoration(
            labelText: '原始本金',
            hintText: '0.00',
            prefixText: '¥ ',
          ),
        ),
        TextField(
          key: const ValueKey('debt-plan-opening'),
          controller: _opening,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [_decimalFormatter],
          decoration: const InputDecoration(
            labelText: '开始追踪时本金',
            hintText: '0.00',
            suffixText: '不超过原始本金',
            prefixText: '¥ ',
          ),
        ),
        TextField(
          key: const ValueKey('debt-plan-booked'),
          controller: _booked,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [_decimalFormatter],
          decoration: const InputDecoration(
            labelText: '已入账利息',
            hintText: '0.00',
            prefixText: '¥ ',
          ),
        ),
        TextField(
          key: const ValueKey('debt-plan-estimated'),
          controller: _estimated,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [_decimalFormatter],
          decoration: const InputDecoration(
            labelText: '预计未来利息（可选）',
            hintText: '不计入欠款',
            prefixText: '¥ ',
          ),
        ),
      ],
    );
  }

  void _submit() {
    try {
      final original = parseDebtCentsInput(_original.text, label: '原始本金');
      final opening = parseDebtCentsInput(_opening.text, label: '开始追踪时本金');
      final booked = parseDebtCentsInput(_booked.text, label: '已入账利息');
      final estimated = _estimated.text.trim().isEmpty
          ? null
          : parseDebtCentsInput(_estimated.text, label: '预计利息');
      final account = widget.accounts
          .where((item) => item.id == _target)
          .firstOrNull;
      if (_target != 'standalone' && (account == null || !account.canWrite)) {
        throw const DebtValidationException('请选择可使用的多分期账户');
      }
      if (account != null &&
          opening + booked > debtCentsOf(account.unplannedDebt)) {
        throw const DebtValidationException('计划本金与已入账利息不能超过未归计划欠款');
      }
      final command = DebtPlanCommand(
        name: _name.text,
        scope: account == null ? 'standalone' : 'account',
        accountId: account?.id,
        originalCents: original,
        openingCents: opening,
        bookedCents: booked,
        estimatedCents: estimated,
      );
      Navigator.of(context).pop(command);
    } catch (error) {
      setState(() => _error = _readError(error, fallback: '请检查计划信息'));
    }
  }
}

class _PaymentFormDialog extends StatefulWidget {
  const _PaymentFormDialog({
    required this.account,
    required this.standalonePlan,
    required this.plans,
    required this.sourceAccounts,
    required this.externalCashInterest,
  });

  final DebtAccount? account;
  final DebtPlan? standalonePlan;
  final List<DebtPlan> plans;
  final List<DebtAccount> sourceAccounts;
  final bool externalCashInterest;

  @override
  State<_PaymentFormDialog> createState() => _PaymentFormDialogState();
}

class _PaymentFormDialogState extends State<_PaymentFormDialog> {
  final _amount = TextEditingController();
  final _unplanned = TextEditingController();
  final _unapplied = TextEditingController();
  final _occurred = TextEditingController();
  late final Map<String, TextEditingController> _principal;
  late final Map<String, TextEditingController> _interest;
  late final Map<String, TextEditingController> _cash;
  String _sourceKind = 'account';
  String? _sourceAccountId;
  String? _error;

  @override
  void initState() {
    super.initState();
    _principal = {
      for (final plan in widget.plans) plan.id: TextEditingController(),
    };
    _interest = {
      for (final plan in widget.plans) plan.id: TextEditingController(),
    };
    _cash = {for (final plan in widget.plans) plan.id: TextEditingController()};
    _sourceAccountId = widget.sourceAccounts.firstOrNull?.id;
  }

  @override
  void dispose() {
    _amount.dispose();
    _unplanned.dispose();
    _unapplied.dispose();
    _occurred.dispose();
    for (final controller in _principal.values) {
      controller.dispose();
    }
    for (final controller in _interest.values) {
      controller.dispose();
    }
    for (final controller in _cash.values) {
      controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final standalone = widget.standalonePlan;
    return _DebtFormDialog(
      title: standalone == null ? '登记付款' : '为独立计划付款',
      error: _error,
      submitLabel: '下一步',
      onSubmit: _submit,
      children: [
        if (widget.plans.length == 1)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text(
              '目标：${widget.plans.single.name}',
              style: TextStyle(
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
          ),
        TextField(
          key: const ValueKey('debt-payment-amount'),
          controller: _amount,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [_decimalFormatter],
          decoration: const InputDecoration(
            labelText: '付款金额',
            hintText: '0.00',
            prefixText: '¥ ',
          ),
        ),
        if (standalone == null) ...[
          DropdownButtonFormField<String>(
            key: const ValueKey('debt-payment-source-kind'),
            initialValue: _sourceKind,
            decoration: const InputDecoration(
              labelText: '付款来源',
              prefixIcon: Icon(Icons.account_balance_outlined),
            ),
            items: const [
              DropdownMenuItem(value: 'account', child: Text('真实账户扣款')),
              DropdownMenuItem(value: 'external', child: Text('外部来源')),
            ],
            onChanged: (value) => setState(() {
              _sourceKind = value ?? 'account';
              _error = null;
            }),
          ),
          if (_sourceKind == 'account')
            DropdownButtonFormField<String>(
              key: const ValueKey('debt-payment-source-account'),
              initialValue: _sourceAccountId,
              isExpanded: true,
              decoration: const InputDecoration(
                labelText: '付款账户',
                prefixIcon: Icon(Icons.wallet_outlined),
              ),
              items: [
                for (final account in widget.sourceAccounts)
                  DropdownMenuItem(
                    value: account.id,
                    child: Text(account.name, overflow: TextOverflow.ellipsis),
                  ),
              ],
              onChanged: (value) => setState(() {
                _sourceAccountId = value;
                _error = null;
              }),
            ),
        ] else
          DropdownButtonFormField<String>(
            key: const ValueKey('debt-payment-source-account'),
            initialValue: _sourceAccountId,
            isExpanded: true,
            decoration: const InputDecoration(
              labelText: '付款账户',
              prefixIcon: Icon(Icons.wallet_outlined),
            ),
            items: [
              for (final account in widget.sourceAccounts)
                DropdownMenuItem(
                  value: account.id,
                  child: Text(account.name, overflow: TextOverflow.ellipsis),
                ),
            ],
            onChanged: (value) => setState(() {
              _sourceAccountId = value;
              _error = null;
            }),
          ),
        const SizedBox(height: 8),
        Text(
          '分配明细',
          style: TextStyle(
            fontWeight: FontWeight.w700,
            color: Theme.of(context).colorScheme.onSurfaceVariant,
          ),
        ),
        for (final plan in widget.plans)
          _PartEditor(
            plan: plan,
            principal: _principal[plan.id]!,
            interest: _interest[plan.id]!,
            cash: widget.externalCashInterest ? _cash[plan.id]! : null,
          ),
        TextField(
          key: const ValueKey('debt-payment-unplanned'),
          controller: _unplanned,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [_decimalFormatter],
          decoration: const InputDecoration(
            labelText: '未归计划欠款（可选）',
            prefixText: '¥ ',
          ),
        ),
        TextField(
          key: const ValueKey('debt-payment-unapplied'),
          controller: _unapplied,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [_decimalFormatter],
          decoration: const InputDecoration(
            labelText: '暂不分配（可选）',
            prefixText: '¥ ',
          ),
        ),
        TextField(
          key: const ValueKey('debt-payment-occurred'),
          controller: _occurred,
          keyboardType: TextInputType.datetime,
          decoration: const InputDecoration(
            labelText: '发生时间（可选）',
            hintText: 'YYYY-MM-DD HH:mm',
            prefixIcon: Icon(Icons.schedule_outlined),
          ),
        ),
      ],
    );
  }

  void _submit() {
    try {
      final parts = <DebtPaymentPartInput>[];
      for (final plan in widget.plans) {
        final principal = parseDebtCentsInput(
          _principal[plan.id]!.text,
          label: '${plan.name} 本金',
        );
        final interest = parseDebtCentsInput(
          _interest[plan.id]!.text,
          label: '${plan.name} 已入账利息',
        );
        final cash = widget.externalCashInterest
            ? parseDebtCentsInput(
                _cash[plan.id]!.text,
                label: '${plan.name} 当次利息',
              )
            : 0;
        if (principal + interest + cash > 0) {
          parts.add(
            DebtPaymentPartInput(
              planId: plan.id,
              principalCents: principal,
              bookedInterestCents: interest,
              cashInterestCents: cash,
            ),
          );
        }
      }
      final command = DebtPaymentCommand(
        accountId: widget.standalonePlan == null ? widget.account?.id : null,
        standalonePlanId: widget.standalonePlan?.id,
        amountCents: parseDebtCentsInput(_amount.text, label: '付款金额'),
        sourceKind: widget.standalonePlan == null ? _sourceKind : 'account',
        sourceAccountId:
            (widget.standalonePlan != null || _sourceKind == 'account')
            ? _sourceAccountId
            : null,
        allocations: parts,
        unplannedCents: parseDebtCentsInput(_unplanned.text, label: '未归计划欠款'),
        unappliedCents: parseDebtCentsInput(_unapplied.text, label: '暂不分配'),
        occurredAt: _parseOccurred(_occurred.text),
        externalCashInterest: widget.externalCashInterest,
      );
      Navigator.of(context).pop(command);
    } catch (error) {
      setState(() => _error = _readError(error, fallback: '请检查付款信息'));
    }
  }

  DateTime? _parseOccurred(String raw) {
    final value = raw.trim();
    if (value.isEmpty) return null;
    final parsed = DateTime.tryParse(value);
    if (parsed == null) {
      throw const DebtValidationException('发生时间格式不正确');
    }
    return parsed;
  }
}

class _PartEditor extends StatelessWidget {
  const _PartEditor({
    required this.plan,
    required this.principal,
    required this.interest,
    required this.cash,
  });

  final DebtPlan plan;
  final TextEditingController principal;
  final TextEditingController interest;
  final TextEditingController? cash;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      margin: const EdgeInsets.symmetric(vertical: 4),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerLow,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: colorScheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(plan.name, style: const TextStyle(fontWeight: FontWeight.w700)),
          Text(
            '待还本金 ${formatDebtAmount(plan.principalBalance)} · '
            '已入账利息 ${formatDebtAmount(plan.interestBalance)}',
            style: TextStyle(fontSize: 12, color: colorScheme.onSurfaceVariant),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              _moneyField(
                key: ValueKey('debt-part-principal-${plan.id}'),
                controller: principal,
                label: '本金',
              ),
              _moneyField(
                key: ValueKey('debt-part-interest-${plan.id}'),
                controller: interest,
                label: '已入账利息',
              ),
              if (cash != null)
                _moneyField(
                  key: ValueKey('debt-part-cash-${plan.id}'),
                  controller: cash!,
                  label: '当次利息',
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _moneyField({
    required Key key,
    required TextEditingController controller,
    required String label,
  }) {
    return SizedBox(
      width: 128,
      child: TextField(
        key: key,
        controller: controller,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        inputFormatters: [_decimalFormatter],
        decoration: InputDecoration(
          labelText: label,
          hintText: '0.00',
          isDense: true,
        ),
      ),
    );
  }
}

class _InterestFormDialog extends StatefulWidget {
  const _InterestFormDialog({required this.plan});

  final DebtPlan plan;

  @override
  State<_InterestFormDialog> createState() => _InterestFormDialogState();
}

class _InterestFormDialogState extends State<_InterestFormDialog> {
  final _amount = TextEditingController();
  final _occurred = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _amount.dispose();
    _occurred.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return _DebtFormDialog(
      title: '利息入账',
      error: _error,
      submitLabel: '下一步',
      onSubmit: _submit,
      children: [
        Text(
          widget.plan.name,
          style: const TextStyle(fontWeight: FontWeight.w700),
        ),
        Text(
          '仅登记已入账利息；预计未来利息只作参考，不计入当前欠款。',
          style: TextStyle(
            color: Theme.of(context).colorScheme.onSurfaceVariant,
            height: 1.4,
          ),
        ),
        TextField(
          key: const ValueKey('debt-interest-amount'),
          controller: _amount,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [_decimalFormatter],
          decoration: const InputDecoration(
            labelText: '入账利息',
            hintText: '0.00',
            prefixText: '¥ ',
          ),
        ),
        TextField(
          key: const ValueKey('debt-interest-occurred'),
          controller: _occurred,
          keyboardType: TextInputType.datetime,
          decoration: const InputDecoration(
            labelText: '发生时间（可选）',
            hintText: 'YYYY-MM-DD HH:mm',
            prefixIcon: Icon(Icons.schedule_outlined),
          ),
        ),
      ],
    );
  }

  void _submit() {
    try {
      final raw = _occurred.text.trim();
      final occurred = raw.isEmpty ? null : DateTime.tryParse(raw);
      if (raw.isNotEmpty && occurred == null) {
        throw const DebtValidationException('发生时间格式不正确');
      }
      Navigator.of(context).pop(
        DebtInterestCommand(
          planId: widget.plan.id,
          amountCents: parseDebtCentsInput(_amount.text, label: '入账利息'),
          occurredAt: occurred,
        ),
      );
    } catch (error) {
      setState(() => _error = _readError(error, fallback: '请检查利息信息'));
    }
  }
}

class _AllocationFormDialog extends StatefulWidget {
  const _AllocationFormDialog({
    required this.details,
    required this.plans,
    required this.availableCents,
    required this.previous,
  });

  final DebtOperationDetails? previous;
  final DebtOperationDetails details;
  final List<DebtPlan> plans;
  final int availableCents;

  @override
  State<_AllocationFormDialog> createState() => _AllocationFormDialogState();
}

class _AllocationFormDialogState extends State<_AllocationFormDialog> {
  late final Map<String, TextEditingController> _principal;
  late final Map<String, TextEditingController> _interest;
  final _unplanned = TextEditingController();
  String? _error;

  @override
  void initState() {
    super.initState();
    _principal = {
      for (final plan in widget.plans) plan.id: TextEditingController(),
    };
    _interest = {
      for (final plan in widget.plans) plan.id: TextEditingController(),
    };
    final prior = widget.previous;
    if (prior != null) {
      String text(double value) => value == 0 ? '' : value.toStringAsFixed(2);
      for (final row in prior.allocations) {
        _principal[row.planId]!.text = text(row.principalPaidDelta);
        _interest[row.planId]!.text = text(row.interestPaidDelta);
      }
      _unplanned.text = text(prior.operation.unplannedPayment);
    }
  }

  @override
  void dispose() {
    _unplanned.dispose();
    for (final controller in _principal.values) {
      controller.dispose();
    }
    for (final controller in _interest.values) {
      controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return _DebtFormDialog(
      title: widget.previous == null ? '分配付款' : '重新分配',
      error: _error,
      submitLabel: '下一步',
      onSubmit: _submit,
      children: [
        Text(
          '可分配额度 ${formatCents(widget.availableCents)}',
          style: const TextStyle(fontWeight: FontWeight.w700),
        ),
        for (final plan in widget.plans)
          _PartEditor(
            plan: plan,
            principal: _principal[plan.id]!,
            interest: _interest[plan.id]!,
            cash: null,
          ),
        TextField(
          key: const ValueKey('debt-allocation-unplanned'),
          controller: _unplanned,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [_decimalFormatter],
          decoration: const InputDecoration(
            labelText: '未归计划欠款（可选）',
            prefixText: '¥ ',
          ),
        ),
      ],
    );
  }

  void _submit() {
    try {
      final parts = <DebtPaymentPartInput>[];
      for (final plan in widget.plans) {
        final principal = parseDebtCentsInput(
          _principal[plan.id]!.text,
          label: '${plan.name} 本金',
        );
        final interest = parseDebtCentsInput(
          _interest[plan.id]!.text,
          label: '${plan.name} 已入账利息',
        );
        if (principal + interest > 0) {
          parts.add(
            DebtPaymentPartInput(
              planId: plan.id,
              principalCents: principal,
              bookedInterestCents: interest,
            ),
          );
        }
      }
      final unplanned = parseDebtCentsInput(_unplanned.text, label: '未归计划欠款');
      final total =
          parts.fold<int>(0, (sum, part) => sum + part.totalCents) + unplanned;
      if (total <= 0) {
        throw const DebtValidationException('分配合计须大于零');
      }
      if (total > widget.availableCents) {
        throw const DebtValidationException('分配合计不能超过该付款的可分配额度');
      }
      Navigator.of(context).pop(
        DebtAllocationCommand(
          operationId: widget.details.operation.id,
          replaceOperationId: widget.previous?.operation.id,
          allocations: parts,
          unplannedCents: unplanned,
        ),
      );
    } catch (error) {
      setState(() => _error = _readError(error, fallback: '请检查分配信息'));
    }
  }
}

class _DebtFormDialog extends StatelessWidget {
  const _DebtFormDialog({
    required this.title,
    required this.children,
    required this.submitLabel,
    required this.onSubmit,
    this.error,
  });

  final String title;
  final List<Widget> children;
  final String submitLabel;
  final VoidCallback onSubmit;
  final String? error;

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    return Dialog(
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: 520,
          maxHeight: size.height * 0.88,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(18, 18, 18, 14),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                title,
                style: Theme.of(context).textTheme.titleLarge
                    ?.copyWith(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 12),
              for (final child in children)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: child,
                ),
              if (error != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text(
                    error!,
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.error,
                    ),
                  ),
                ),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () => Navigator.of(context).pop(),
                      child: const Text('取消'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: FilledButton(
                      key: const ValueKey('debt-form-submit'),
                      onPressed: onSubmit,
                      child: Text(submitLabel),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

final _decimalFormatter = FilteringTextInputFormatter.allow(
  RegExp(r'\d*\.?\d{0,2}'),
);

Color _warningColor(BuildContext context) =>
    Theme.of(context).colorScheme.tertiary;

Future<bool> _confirmDebt({
  required BuildContext context,
  required String title,
  required String message,
  String cancelText = '取消',
  String confirmText = '确认',
  bool isDanger = false,
}) async {
  final result = await showDialog<bool>(
    context: context,
    builder: (context) {
      final colorScheme = Theme.of(context).colorScheme;
      return AlertDialog(
        title: Text(title),
        content: SingleChildScrollView(
          child: Text(message, style: const TextStyle(height: 1.5)),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(cancelText),
          ),
          FilledButton(
            style: isDanger
                ? FilledButton.styleFrom(
                    backgroundColor: colorScheme.error,
                    foregroundColor: colorScheme.onError,
                  )
                : null,
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(confirmText),
          ),
        ],
      );
    },
  );
  return result ?? false;
}

class _PageContainer extends StatelessWidget {
  const _PageContainer({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 960),
          child: Padding(padding: const EdgeInsets.all(16), child: child),
        ),
      ),
    );
  }
}

class _DebtSurface extends StatelessWidget {
  const _DebtSurface({
    required this.child,
    this.onTap,
    this.padding = const EdgeInsets.all(16),
    this.accentColor,
    this.semanticLabel,
    super.key,
  });

  final Widget child;
  final VoidCallback? onTap;
  final EdgeInsetsGeometry padding;
  final Color? accentColor;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final accent = accentColor ?? colorScheme.primary;
    final content = Material(
      color: isDark ? colorScheme.surfaceContainerLow : colorScheme.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: accent.withValues(alpha: isDark ? 0.35 : 0.22)),
      ),
      clipBehavior: Clip.antiAlias,
      child: onTap == null
          ? Padding(padding: padding, child: child)
          : InkWell(
              onTap: onTap,
              child: Padding(padding: padding, child: child),
            ),
    );
    final label = semanticLabel?.trim();
    if (label == null || label.isEmpty) {
      return content;
    }
    return Semantics(container: true, label: label, child: content);
  }
}

class _IconBadge extends StatelessWidget {
  const _IconBadge({
    required this.icon,
    required this.color,
    this.size = 42,
    this.iconSize = 22,
  });

  final IconData icon;
  final Color color;
  final double size;
  final double iconSize;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surfaceContainerHigh,
        borderRadius: BorderRadius.circular(size <= 34 ? 9 : 10),
      ),
      child: Icon(icon, size: iconSize, color: color),
    );
  }
}

class _DebtLoadingView extends StatelessWidget {
  const _DebtLoadingView({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const CircularProgressIndicator(),
          const SizedBox(height: 14),
          Text(message, textAlign: TextAlign.center),
        ],
      ),
    );
  }
}

class _DebtErrorView extends StatelessWidget {
  const _DebtErrorView({
    required this.message,
    required this.title,
    required this.onRetry,
  });

  final String message;
  final String title;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: _DebtSurface(
            accentColor: colorScheme.error,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                _IconBadge(
                  icon: Icons.error_outline,
                  color: colorScheme.error,
                  size: 52,
                  iconSize: 26,
                ),
                const SizedBox(height: 12),
                Text(
                  title,
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 6),
                Text(
                  message,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    color: colorScheme.onSurfaceVariant,
                    height: 1.45,
                  ),
                ),
                const SizedBox(height: 12),
                FilledButton.icon(
                  onPressed: onRetry,
                  icon: const Icon(Icons.refresh),
                  label: const Text('重试'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
