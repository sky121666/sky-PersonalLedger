import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/finance_dashboard_widgets.dart';
import '../../../core/formatters/money_formatter.dart';
import '../../../core/network/api_exception.dart';
import '../data/net_worth_commands.dart';
import '../data/net_worth_decision_journal.dart';
import '../data/net_worth_models.dart';
import '../data/net_worth_repository.dart';

/// 净值来源核对面板。独立嵌入时自带数据读取，确认结果通过 [onSnapshot]
/// 交回宿主页面；关闭或重新加载不会丢弃未确定结果的确认记录。
class NetWorthReviewSheet extends ConsumerStatefulWidget {
  const NetWorthReviewSheet({
    required this.initialSnapshot,
    this.onSnapshot,
    super.key,
  });

  final NetWorthSnapshot initialSnapshot;
  final ValueChanged<NetWorthSnapshot>? onSnapshot;

  @override
  ConsumerState<NetWorthReviewSheet> createState() =>
      _NetWorthReviewSheetState();
}

class _NetWorthReviewSheetState extends ConsumerState<NetWorthReviewSheet> {
  late final NetWorthRepository _repository;
  NetWorthDecisionJournal? _journal;
  PendingNetWorthDecision? _pending;
  bool get _sameSession =>
      mounted && identical(_repository, ref.read(netWorthRepositoryProvider));
  String? _journalError;
  String? _actionError;
  String? _refreshError;
  bool _busy = false;
  bool _refreshing = false;
  bool _stale = false;
  String? _selectedKey;
  NetWorthDecisionKind? _choice;
  String? _targetKey;
  bool _acknowledged = false;
  bool _reconcileAcknowledged = false;

  @override
  void initState() {
    super.initState();
    _repository = ref.read(netWorthRepositoryProvider);
    _readPending();
  }

  Future<void> _readPending() async {
    if (!_sameSession) return;
    if (_journalError != null) ref.invalidate(netWorthDecisionJournalProvider);
    try {
      final journal = await ref.read(netWorthDecisionJournalProvider.future);
      if (!_sameSession) return;
      final next = await journal.read();
      if (!_sameSession) return;
      setState(() {
        _journal = journal;
        if (_pending?.nonce != next?.nonce ||
            _pending?.attempt != next?.attempt) {
          _reconcileAcknowledged = false;
        }
        _pending = next;
        _journalError = null;
      });
    } catch (error) {
      if (!_sameSession) return;
      setState(() {
        _journal = null;
        _journalError = error is NetWorthJournalException
            ? error.message
            : '无法核实账号，请重新读取。';
      });
    }
  }

  NetWorthCandidate? _selectedIn(NetWorthSnapshot snapshot) {
    for (final item in snapshot.candidates) {
      if (item.key == _selectedKey) return item;
    }
    return null;
  }

  List<NetWorthTarget> _targetsFor(
    NetWorthSnapshot snapshot,
    NetWorthCandidate? selected,
  ) {
    final side = selected?.side.knownSide;
    if (selected == null || side == null) return const [];
    return snapshot.representationTargets
        .where((item) => item.side == side && item.key != selected.key)
        .toList(growable: false);
  }

  NetWorthTarget? _targetIn(List<NetWorthTarget> targets) {
    for (final item in targets) {
      if (item.key == _targetKey) return item;
    }
    return null;
  }

  void _selectCandidate(NetWorthCandidate item) {
    setState(() {
      _selectedKey = item.key;
      _choice = null;
      _targetKey = null;
      _acknowledged = false;
      _actionError = null;
    });
  }

  void _choose(NetWorthDecisionKind? choice) {
    setState(() {
      _choice = choice;
      _targetKey = null;
      _acknowledged = false;
    });
  }

  Future<void> _send(NetWorthDecisionRequest? payload) async {
    final journal = _journal;
    if (!_sameSession || journal == null || _busy) return;
    setState(() {
      _busy = true;
      _actionError = null;
    });
    try {
      final result = await executeNetWorthConfirmation(
        repository: _repository,
        journal: journal,
        payload: payload,
      );
      if (!mounted || !_sameSession) return;
      widget.onSnapshot?.call(result);
      Navigator.of(context).pop();
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _stale =
            error is ApiException &&
            (error.statusCode == 409 || error.code == 40900);
        _actionError = netWorthDecisionErrorMessage(error);
      });
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        await _readPending();
      }
    }
  }

  Future<void> _save(NetWorthSnapshot snapshot) async {
    if (_pending != null) return;
    final selected = _selectedIn(snapshot);
    final choice = _choice;
    if (selected == null || choice == null || !_acknowledged) return;
    final targets = _targetsFor(snapshot, selected);
    final target = _targetIn(targets);
    if (choice == NetWorthDecisionKind.include && !selected.canInclude) return;
    if (choice == NetWorthDecisionKind.represented && target == null) return;
    await _send(
      NetWorthDecisionRequest(
        sourceType: selected.sourceType,
        sourceId: selected.sourceId,
        sourceRevision: selected.sourceRevision,
        expectedRevision: selected.decisionRevision,
        decision: choice,
        representedByType: choice == NetWorthDecisionKind.represented
            ? target?.sourceType
            : null,
        representedById: choice == NetWorthDecisionKind.represented
            ? target?.sourceId
            : null,
        representedByRevision: choice == NetWorthDecisionKind.represented
            ? target?.revision
            : null,
      ),
    );
  }

  Future<void> _retry() async {
    if (_pending == null) return;
    await _send(null);
  }

  Future<void> _refresh() async {
    setState(() {
      _refreshing = true;
      _refreshError = null;
    });
    try {
      final snapshot = await ref.refresh(netWorthSnapshotProvider.future);
      if (!mounted || !_sameSession) return;
      widget.onSnapshot?.call(snapshot);
      setState(() {
        _stale = false;
        _actionError = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _refreshError = error is FormatException
            ? error.message
            : '本次来源读取失败，请稍后重试。';
      });
    } finally {
      if (mounted) {
        setState(() => _refreshing = false);
        await _readPending();
      }
    }
  }

  Future<void> _reconcile(
    NetWorthSnapshot snapshot,
    PendingNetWorthDecision record,
  ) async {
    final journal = _journal;
    if (!_sameSession || journal == null || _busy) return;
    setState(() {
      _busy = true;
      _actionError = null;
    });
    try {
      final current = await reconcileNetWorthConfirmation(
        repository: _repository,
        journal: journal,
        reviewed: snapshot,
        reviewedRecord: record,
      );
      if (!mounted || !_sameSession) return;
      widget.onSnapshot?.call(current);
      Navigator.of(context).pop();
    } catch (error) {
      if (!mounted) return;
      setState(() => _actionError = netWorthDecisionErrorMessage(error));
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        await _readPending();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final media = MediaQuery.of(context);
    if (!identical(ref.watch(netWorthRepositoryProvider), _repository)) {
      return const SafeArea(child: ListTile(title: Text('账本已切换，请重新打开净值页面。')));
    }
    final providerState = ref.watch(netWorthSnapshotProvider);
    final snapshot = providerState.value ?? widget.initialSnapshot;
    final selected = _selectedIn(snapshot);
    final targets = _targetsFor(snapshot, selected);
    final target = _targetIn(targets);
    final obsoleteReason = _pending == null
        ? ''
        : netWorthObsoleteReason(_pending!.payload, snapshot);
    final locked =
        _journal == null ||
        _busy ||
        _refreshing ||
        _stale ||
        _pending != null ||
        _journalError != null;
    final canSave =
        !locked &&
        selected != null &&
        _choice != null &&
        _acknowledged &&
        (_choice != NetWorthDecisionKind.include || selected.canInclude) &&
        (_choice != NetWorthDecisionKind.represented || target != null);
    final canRetry =
        !_busy && !_refreshing && _pending != null && _journalError == null;
    final canReconcile =
        !_busy &&
        !_refreshing &&
        _pending != null &&
        _journalError == null &&
        obsoleteReason.isNotEmpty &&
        _reconcileAcknowledged;

    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(bottom: media.viewInsets.bottom),
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: media.size.height * 0.92),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
                child: Row(
                  children: [
                    IconBadge(
                      icon: Icons.fact_check_outlined,
                      color: colorScheme.primary,
                      size: 38,
                      iconSize: 20,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '核对净值来源',
                            style: Theme.of(context).textTheme.titleMedium
                                ?.copyWith(fontWeight: FontWeight.w800),
                          ),
                          Text(
                            '只计入你明确确认的应收应付',
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(color: colorScheme.onSurfaceVariant),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      key: const ValueKey('net-worth-review-close'),
                      tooltip: '关闭',
                      onPressed: _busy
                          ? null
                          : () => Navigator.of(context).pop(),
                      icon: const Icon(Icons.close),
                    ),
                  ],
                ),
              ),
              const Divider(height: 1),
              Expanded(
                child: ListView(
                  key: const ValueKey('net-worth-review-list'),
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
                  children: [
                    if (_journalError != null) ...[
                      _Banner(
                        icon: Icons.error_outline,
                        color: colorScheme.error,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              _journalError!,
                              key: const ValueKey('net-worth-journal-error'),
                            ),
                            const SizedBox(height: 8),
                            OutlinedButton(
                              key: const ValueKey('net-worth-journal-reload'),
                              onPressed: _busy ? null : _readPending,
                              child: const Text('重新读取确认记录'),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 12),
                    ],
                    if (_pending != null) ...[
                      _PendingBanner(
                        error: _actionError,
                        obsoleteReason: obsoleteReason,
                        canRetry: canRetry,
                        busy: _busy,
                        reconcileAcknowledged: _reconcileAcknowledged,
                        canReconcile: canReconcile,
                        onRetry: _retry,
                        onReconcileAcknowledged: (value) =>
                            setState(() => _reconcileAcknowledged = value),
                        onReconcile: () => _reconcile(snapshot, _pending!),
                      ),
                      const SizedBox(height: 12),
                    ],
                    Text(
                      '纳入只依据你的明确确认。账户内计划与提醒只作余额分解；'
                      '收付款账户不代表应收应付已经计入。',
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        height: 1.6,
                      ),
                    ),
                    if (_refreshError != null) ...[
                      const SizedBox(height: 8),
                      Text(
                        _refreshError!,
                        key: const ValueKey('net-worth-refresh-error'),
                        style: Theme.of(context).textTheme.bodySmall
                            ?.copyWith(color: colorScheme.error, height: 1.5),
                      ),
                    ],
                    if (_stale) ...[
                      const SizedBox(height: 8),
                      Text(
                        '来源已变化，请重新加载并核对。',
                        key: const ValueKey('net-worth-stale-note'),
                        style: Theme.of(context).textTheme.bodySmall
                            ?.copyWith(color: colorScheme.error, height: 1.5),
                      ),
                    ],
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            '可核对来源',
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                        ),
                        Text(
                          '${snapshot.candidates.length} 项',
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(color: colorScheme.onSurfaceVariant),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    if (snapshot.candidates.isEmpty)
                      Text(
                        '当前没有独立来源。账户内 ${snapshot.accountComponentCount} 项计划与提醒只作余额分解。',
                        key: const ValueKey('net-worth-no-candidates'),
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: colorScheme.onSurfaceVariant,
                          height: 1.6,
                        ),
                      )
                    else
                      for (final item in snapshot.candidates)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: _CandidateTile(
                            item: item,
                            selected: item.key == _selectedKey,
                            enabled: !locked,
                            onTap: () => _selectCandidate(item),
                          ),
                        ),
                    if (selected != null &&
                        _pending == null &&
                        _journalError == null) ...[
                      const SizedBox(height: 6),
                      _DecisionForm(
                        snapshot: snapshot,
                        selected: selected,
                        targets: targets,
                        target: target,
                        choice: _choice,
                        targetKey: _targetKey,
                        acknowledged: _acknowledged,
                        locked: locked,
                        busy: _busy,
                        refreshing: _refreshing,
                        canSave: canSave,
                        error: _actionError,
                        onChoose: _choose,
                        onTarget: (value) => setState(() => _targetKey = value),
                        onAcknowledged: (value) =>
                            setState(() => _acknowledged = value),
                        onSave: () => _save(snapshot),
                        onRefresh: _refresh,
                      ),
                    ] else
                      Padding(
                        padding: const EdgeInsets.only(top: 8),
                        child: OutlinedButton.icon(
                          key: const ValueKey('net-worth-review-refresh'),
                          onPressed: _refreshing ? null : _refresh,
                          icon: const Icon(Icons.refresh, size: 18),
                          label: Text(_refreshing ? '正在重新加载…' : '重新加载并核对'),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({required this.icon, required this.color, required this.child});

  final IconData icon;
  final Color color;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Color.alphaBlend(
          color.withValues(alpha: 0.08),
          Theme.of(context).colorScheme.surface,
        ),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.28)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 18, color: color),
          const SizedBox(width: 8),
          Expanded(child: child),
        ],
      ),
    );
  }
}

class _PendingBanner extends StatelessWidget {
  const _PendingBanner({
    required this.error,
    required this.obsoleteReason,
    required this.canRetry,
    required this.busy,
    required this.reconcileAcknowledged,
    required this.canReconcile,
    required this.onRetry,
    required this.onReconcileAcknowledged,
    required this.onReconcile,
  });

  final String? error;
  final String obsoleteReason;
  final bool canRetry;
  final bool busy;
  final bool reconcileAcknowledged;
  final bool canReconcile;
  final VoidCallback onRetry;
  final ValueChanged<bool> onReconcileAcknowledged;
  final VoidCallback onReconcile;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return _Banner(
      icon: Icons.pending_actions_outlined,
      color: colorScheme.tertiary,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '上次确认结果尚未核对，已保留原来源、版本及确认内容。',
            style: Theme.of(context).textTheme.bodySmall?.copyWith(height: 1.5),
          ),
          const SizedBox(height: 4),
          Text(
            '关闭、刷新或重新加载不会清除原请求；结果确认前不能生成新的确认。',
            style: Theme.of(context).textTheme.labelSmall
                ?.copyWith(color: colorScheme.onSurfaceVariant, height: 1.5),
          ),
          if (error != null) ...[
            const SizedBox(height: 6),
            Text(
              error!,
              style: Theme.of(context).textTheme.labelSmall
                  ?.copyWith(color: colorScheme.error, height: 1.5),
            ),
          ],
          const SizedBox(height: 8),
          FilledButton.tonalIcon(
            key: const ValueKey('net-worth-retry-confirm'),
            onPressed: canRetry ? onRetry : null,
            icon: const Icon(Icons.replay, size: 18),
            label: Text(busy ? '正在核对…' : '重试同一确认'),
          ),
          if (obsoleteReason.isNotEmpty) ...[
            const SizedBox(height: 10),
            Text(
              '$obsoleteReason，原版本已无法继续提交。上次请求的历史结果仍未知，'
              '可以保留原记录后，按当前来源重新核对。',
              key: const ValueKey('net-worth-obsolete-note'),
              style: Theme.of(context).textTheme.bodySmall
                  ?.copyWith(height: 1.5),
            ),
            CheckboxListTile(
              key: const ValueKey('net-worth-reconcile-acknowledge'),
              value: reconcileAcknowledged,
              onChanged: busy
                  ? null
                  : (value) => onReconcileAcknowledged(value ?? false),
              controlAffinity: ListTileControlAffinity.leading,
              contentPadding: EdgeInsets.zero,
              dense: true,
              title: Text(
                '我已核对当前来源，理解上次请求的历史结果仍未知。',
                style: Theme.of(context).textTheme.labelSmall
                    ?.copyWith(height: 1.5),
              ),
            ),
            OutlinedButton(
              key: const ValueKey('net-worth-reconcile'),
              onPressed: canReconcile ? onReconcile : null,
              child: const Text('保留旧记录，结束本次待确认'),
            ),
          ],
        ],
      ),
    );
  }
}

class _CandidateTile extends StatelessWidget {
  const _CandidateTile({
    required this.item,
    required this.selected,
    required this.enabled,
    required this.onTap,
  });

  final NetWorthCandidate item;
  final bool selected;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final assetColor = financeColors.income;
    final liabilityColor = financeColors.expense;
    final amount = item.amount;
    final amountLabel = amount == null
        ? '余额未知'
        : '${item.side == NetWorthCandidateSide.liability ? '−' : '+'}${formatMoney(amount)}';
    final subtitle =
        '${netWorthSourceLabel(item.sourceType)} · ${netWorthDecisionLabel(item.decision)}'
        '${item.deleted ? ' · 已删除遗留' : ''}';
    return Material(
      color: selected
          ? Color.alphaBlend(
              colorScheme.primary.withValues(alpha: 0.10),
              colorScheme.surface,
            )
          : colorScheme.surfaceContainerLow,
      borderRadius: BorderRadius.circular(12),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        key: ValueKey('net-worth-candidate-${item.key}'),
        onTap: enabled ? onTap : null,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: selected
                  ? colorScheme.primary.withValues(alpha: 0.55)
                  : colorScheme.outlineVariant.withValues(alpha: 0.5),
            ),
          ),
          child: Row(
            children: [
              Icon(
                item.side == NetWorthCandidateSide.liability
                    ? Icons.call_made
                    : item.side == NetWorthCandidateSide.asset
                    ? Icons.call_received
                    : Icons.help_outline,
                size: 18,
                color: item.side == NetWorthCandidateSide.liability
                    ? liabilityColor
                    : assetColor,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.title.trim().isEmpty ? '未命名来源' : item.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium
                          ?.copyWith(fontWeight: FontWeight.w600),
                    ),
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelSmall
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Text(
                amountLabel,
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  fontWeight: FontWeight.w700,
                  color: amount == null
                      ? colorScheme.onSurfaceVariant
                      : colorScheme.onSurface,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _DecisionForm extends StatelessWidget {
  const _DecisionForm({
    required this.snapshot,
    required this.selected,
    required this.targets,
    required this.target,
    required this.choice,
    required this.targetKey,
    required this.acknowledged,
    required this.locked,
    required this.busy,
    required this.refreshing,
    required this.canSave,
    required this.error,
    required this.onChoose,
    required this.onTarget,
    required this.onAcknowledged,
    required this.onSave,
    required this.onRefresh,
  });

  final NetWorthSnapshot snapshot;
  final NetWorthCandidate selected;
  final List<NetWorthTarget> targets;
  final NetWorthTarget? target;
  final NetWorthDecisionKind? choice;
  final String? targetKey;
  final bool acknowledged;
  final bool locked;
  final bool busy;
  final bool refreshing;
  final bool canSave;
  final String? error;
  final ValueChanged<NetWorthDecisionKind?> onChoose;
  final ValueChanged<String?> onTarget;
  final ValueChanged<bool> onAcknowledged;
  final VoidCallback onSave;
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Column(
      key: const ValueKey('net-worth-decision-form'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          selected.title.trim().isEmpty ? '未命名来源' : selected.title,
          style: Theme.of(context).textTheme.titleSmall
              ?.copyWith(fontWeight: FontWeight.w700),
        ),
        if (selected.decision == NetWorthDecisionKind.pending) ...[
          const SizedBox(height: 4),
          Text(
            netWorthPendingReasonLabel(selected.pendingReason),
            key: const ValueKey('net-worth-pending-reason'),
            style: Theme.of(context).textTheme.labelSmall
                ?.copyWith(color: colorScheme.onSurfaceVariant, height: 1.5),
          ),
        ],
        const SizedBox(height: 8),
        Text(
          '此来源如何计入当前净值',
          style: Theme.of(context).textTheme.labelMedium
              ?.copyWith(fontWeight: FontWeight.w600),
        ),
        RadioGroup<NetWorthDecisionKind>(
          groupValue: choice,
          onChanged: onChoose,
          child: Column(
            children: [
              RadioListTile<NetWorthDecisionKind>(
                key: const ValueKey('net-worth-choice-include'),
                value: NetWorthDecisionKind.include,
                enabled: !locked && selected.canInclude,
                dense: true,
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                title: const Text('独立纳入'),
                subtitle: selected.canInclude
                    ? null
                    : Text(
                        '余额或方向不明确，不能独立纳入',
                        style: Theme.of(context).textTheme.labelSmall
                            ?.copyWith(color: colorScheme.onSurfaceVariant),
                      ),
              ),
              RadioListTile<NetWorthDecisionKind>(
                key: const ValueKey('net-worth-choice-represented'),
                value: NetWorthDecisionKind.represented,
                enabled: !locked && targets.isNotEmpty,
                dense: true,
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                title: const Text('已由其他记录表达'),
                subtitle: targets.isEmpty
                    ? Text(
                        '没有同方向的账户或已纳入项可选',
                        style: Theme.of(context).textTheme.labelSmall
                            ?.copyWith(color: colorScheme.onSurfaceVariant),
                      )
                    : null,
              ),
              if (selected.decision != NetWorthDecisionKind.pending)
                RadioListTile<NetWorthDecisionKind>(
                  key: const ValueKey('net-worth-choice-pending'),
                  value: NetWorthDecisionKind.pending,
                  enabled: !locked,
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  title: const Text('恢复待核对'),
                ),
            ],
          ),
        ),
        if (choice == NetWorthDecisionKind.represented) ...[
          const SizedBox(height: 6),
          Text(
            '由哪条记录表达',
            style: Theme.of(context).textTheme.labelMedium
                ?.copyWith(fontWeight: FontWeight.w600),
          ),
          RadioGroup<String>(
            groupValue: targetKey,
            onChanged: onTarget,
            child: Column(
              children: [
                for (final item in targets)
                  RadioListTile<String>(
                    key: ValueKey('net-worth-target-${item.key}'),
                    value: item.key,
                    enabled: !locked,
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    title: Text(
                      '${netWorthTargetLabel(item.sourceType)} · ${item.title}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    subtitle: Text(
                      formatMoney(item.amount),
                      style: Theme.of(context).textTheme.labelSmall
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                  ),
              ],
            ),
          ),
        ],
        if (choice != null) ...[
          const SizedBox(height: 4),
          CheckboxListTile(
            key: const ValueKey('net-worth-acknowledge'),
            value: acknowledged,
            onChanged: locked
                ? null
                : (value) => onAcknowledged(value ?? false),
            dense: true,
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            title: Text(
              switch (choice) {
                NetWorthDecisionKind.include =>
                  '我确认这是实际存在、未由账户或其他记录重复表达的独立债权或债务。',
                NetWorthDecisionKind.represented => '我确认此来源与所选代表记录表达同一笔债权或债务。',
                _ => '我确认撤回此来源的纳入判断，恢复待核对。',
              },
              style: Theme.of(context).textTheme.labelSmall
                  ?.copyWith(height: 1.5),
            ),
          ),
        ],
        if (error != null) ...[
          const SizedBox(height: 6),
          Text(
            error!,
            key: const ValueKey('net-worth-action-error'),
            style: Theme.of(context).textTheme.bodySmall
                ?.copyWith(color: colorScheme.error, height: 1.5),
          ),
        ],
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(
              child: OutlinedButton(
                key: const ValueKey('net-worth-review-refresh'),
                onPressed: busy || refreshing ? null : onRefresh,
                child: Text(refreshing ? '正在加载…' : '重新加载并核对'),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: FilledButton(
                key: const ValueKey('net-worth-save'),
                onPressed: canSave ? onSave : null,
                child: Text(busy ? '正在保存…' : '保存确认'),
              ),
            ),
          ],
        ),
        if (snapshot.accountComponentCount > 0) ...[
          const SizedBox(height: 6),
          Text(
            '账户内 ${snapshot.accountComponentCount} 项计划与提醒只作余额分解，不重复计入。',
            style: Theme.of(context).textTheme.labelSmall
                ?.copyWith(color: colorScheme.onSurfaceVariant, height: 1.5),
          ),
        ],
      ],
    );
  }
}
