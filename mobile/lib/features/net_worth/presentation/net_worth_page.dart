import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/adaptive_page_container.dart';
import '../../../app/widgets/app_state_views.dart';
import '../../../app/widgets/finance_dashboard_widgets.dart';
import '../../../app/widgets/premium_surface.dart';
import '../../../core/formatters/money_formatter.dart';
import '../data/net_worth_models.dart';
import '../data/net_worth_repository.dart';
import 'asset_trend_card.dart';
import 'net_worth_review_sheet.dart';

/// 扩展净值页面：账户净值、确认后净值、待确认应收应付与账户资产趋势。
///
/// 确认后净值来自服务端当前快照；有待核对来源时只展示已确认小计，
/// 不把未知来源按零补齐。
class NetWorthPage extends ConsumerStatefulWidget {
  const NetWorthPage({super.key});

  @override
  ConsumerState<NetWorthPage> createState() => _NetWorthPageState();
}

class _NetWorthPageState extends ConsumerState<NetWorthPage> {
  ({NetWorthRepository owner, NetWorthSnapshot snapshot})? _latest;
  bool _reviewOpen = false;

  Future<void> _refresh() async {
    setState(() => _latest = null);
    try {
      ref.invalidate(netWorthSnapshotProvider);
      await ref.read(netWorthSnapshotProvider.future);
    } catch (_) {
      // 错误由 provider 状态呈现，这里不吞掉也不伪造数据。
    }
  }

  Future<void> _openReview(NetWorthSnapshot snapshot) async {
    if (_reviewOpen) return;
    final owner = ref.read(netWorthRepositoryProvider);
    _reviewOpen = true;
    try {
      await showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        constraints: const BoxConstraints(maxWidth: 640),
        builder: (context) => NetWorthReviewSheet(
          initialSnapshot: snapshot,
          onSnapshot: (value) {
            if (mounted &&
                identical(ref.read(netWorthRepositoryProvider), owner)) {
              setState(() => _latest = (owner: owner, snapshot: value));
            }
          },
        ),
      );
    } finally {
      _reviewOpen = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final owner = ref.watch(netWorthRepositoryProvider);
    // 换账本后不展示旧会话的核对结果，也不使用异步加载保留的上一份快照。
    final state = ref.watch(netWorthSnapshotProvider).unwrapPrevious();
    final snapshot = identical(_latest?.owner, owner)
        ? _latest!.snapshot
        : state.value;
    return Scaffold(
      appBar: AppBar(
        title: const Text('净值'),
        actions: [
          IconButton(
            key: const ValueKey('net-worth-refresh'),
            tooltip: '刷新净值',
            onPressed: state.isLoading ? null : _refresh,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: snapshot == null
          ? state.when(
              loading: () => const AppLoadingView(message: '净值加载中'),
              error: (error, _) => AppErrorView(
                title: '净值暂不可用',
                message: error is FormatException
                    ? error.message
                    : '扩展净值加载失败，请稍后重试。',
                onRetry: _refresh,
              ),
              data: (value) => _NetWorthBody(
                snapshot: value,
                refreshing: false,
                refreshError: null,
                onRefresh: _refresh,
                onReview: () => _openReview(value),
              ),
            )
          : _NetWorthBody(
              snapshot: snapshot,
              refreshing: state.isLoading,
              refreshError: state.hasError
                  ? (state.error is FormatException
                        ? (state.error! as FormatException).message
                        : '本次刷新失败，仍显示上次核对结果。')
                  : null,
              onRefresh: _refresh,
              onReview: () => _openReview(snapshot),
            ),
    );
  }
}

class _NetWorthBody extends StatelessWidget {
  const _NetWorthBody({
    required this.snapshot,
    required this.refreshing,
    required this.refreshError,
    required this.onRefresh,
    required this.onReview,
  });

  final NetWorthSnapshot snapshot;
  final bool refreshing;
  final String? refreshError;
  final Future<void> Function() onRefresh;
  final VoidCallback onReview;

  @override
  Widget build(BuildContext context) {
    return AdaptivePageContainer(
      child: RefreshIndicator(
        onRefresh: onRefresh,
        child: ListView(
          key: const ValueKey('net-worth-list'),
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.only(bottom: 24),
          children: [
            _NetWorthHero(snapshot: snapshot),
            if (refreshError != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  refreshError!,
                  key: const ValueKey('net-worth-refresh-error'),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: Theme.of(context).colorScheme.error,
                    height: 1.5,
                  ),
                ),
              ),
            const SizedBox(height: 12),
            FilledButton.tonalIcon(
              key: const ValueKey('net-worth-review-open'),
              onPressed: refreshing ? null : onReview,
              icon: const Icon(Icons.fact_check_outlined),
              label: Text(
                snapshot.pendingCount > 0
                    ? '核对来源 · ${snapshot.pendingCount}'
                    : '核对来源',
              ),
            ),
            const SizedBox(height: 16),
            if (snapshot.pendingCount > 0) ...[
              _PendingSourcesCard(snapshot: snapshot),
              const SizedBox(height: 16),
            ],
            const AssetTrendCard(showBalances: false),
            const SizedBox(height: 12),
            const _ScopeNote(),
          ],
        ),
      ),
    );
  }
}

class _NetWorthHero extends StatelessWidget {
  const _NetWorthHero({required this.snapshot});

  final NetWorthSnapshot snapshot;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final assetColor = financeColors.asset;
    final liabilityColor = financeColors.expense;
    final pendingColor = financeColors.warning;
    final extended = snapshot.extendedNetWorth;
    return PremiumSurface(
      semanticLabel: snapshot.isComplete
          ? '账户净值 ${formatMoney(snapshot.accountNetAssets)}，确认后净值 ${formatMoney(extended ?? snapshot.confirmedNetWorth)}'
          : '账户净值 ${formatMoney(snapshot.accountNetAssets)}，确认后净值待核对，已确认小计 ${formatMoney(snapshot.confirmedNetWorth)}',
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              IconBadge(
                icon: Icons.account_balance_wallet_outlined,
                color: assetColor,
                size: 34,
                iconSize: 18,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '账户净值',
                  style: Theme.of(context).textTheme.titleSmall
                      ?.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              Text(
                '仅账户余额',
                style: Theme.of(context).textTheme.labelSmall
                    ?.copyWith(color: colorScheme.onSurfaceVariant),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            formatMoney(snapshot.accountNetAssets),
            key: const ValueKey('net-worth-account-value'),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.headlineMedium?.copyWith(
              fontWeight: FontWeight.w800,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: _HeroMetric(
                  label: '账户资产',
                  amount: snapshot.accountAssets,
                  color: assetColor,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: _HeroMetric(
                  label: '账户负债',
                  amount: snapshot.accountLiabilities,
                  color: liabilityColor,
                ),
              ),
            ],
          ),
          const Divider(height: 22),
          Row(
            children: [
              Icon(
                snapshot.isComplete
                    ? Icons.verified_outlined
                    : Icons.pending_actions_outlined,
                size: 18,
                color: snapshot.isComplete ? colorScheme.primary : pendingColor,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '确认后净值',
                  style: Theme.of(context).textTheme.titleSmall
                      ?.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              _StatusChip(
                label: snapshot.isComplete ? '已完整' : '待核对',
                color: snapshot.isComplete ? colorScheme.primary : pendingColor,
              ),
            ],
          ),
          const SizedBox(height: 4),
          if (snapshot.isComplete)
            Text(
              formatMoney(extended ?? snapshot.confirmedNetWorth),
              key: const ValueKey('net-worth-confirmed-value'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                fontWeight: FontWeight.w800,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            )
          else ...[
            Text(
              '待核对',
              key: const ValueKey('net-worth-confirmed-value'),
              style: Theme.of(context).textTheme.headlineSmall
                  ?.copyWith(fontWeight: FontWeight.w800, color: pendingColor),
            ),
            const SizedBox(height: 2),
            Text(
              '已确认小计 ${formatMoney(snapshot.confirmedNetWorth)}',
              key: const ValueKey('net-worth-confirmed-subtotal'),
              style: Theme.of(context).textTheme.labelMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
            const SizedBox(height: 4),
            Text(
              snapshot.coverageSummary,
              key: const ValueKey('net-worth-pending-warning'),
              style: Theme.of(context).textTheme.labelSmall
                  ?.copyWith(color: pendingColor, height: 1.5),
            ),
          ],
          const SizedBox(height: 6),
          Text(
            '账户净值 + 已确认应收 ${formatMoney(snapshot.confirmedReceivable)} '
            '− 已确认应付 ${formatMoney(snapshot.confirmedPayable)}',
            style: Theme.of(context).textTheme.labelSmall
                ?.copyWith(color: colorScheme.onSurfaceVariant, height: 1.5),
          ),
        ],
      ),
    );
  }
}

class _HeroMetric extends StatelessWidget {
  const _HeroMetric({
    required this.label,
    required this.amount,
    required this.color,
  });

  final String label;
  final double amount;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(color: color, shape: BoxShape.circle),
            ),
            const SizedBox(width: 5),
            Text(
              label,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
        const SizedBox(height: 2),
        Text(
          formatMoney(amount),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context).textTheme.titleSmall?.copyWith(
            fontWeight: FontWeight.w700,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall
            ?.copyWith(color: color, fontWeight: FontWeight.w700),
      ),
    );
  }
}

class _PendingSourcesCard extends StatelessWidget {
  const _PendingSourcesCard({required this.snapshot});

  final NetWorthSnapshot snapshot;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final pendingColor = AppTheme.financeColors(context).warning;
    final pending = snapshot.pendingCandidates;
    return PremiumSurface(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(
                Icons.pending_actions_outlined,
                size: 18,
                color: pending.isEmpty
                    ? colorScheme.onSurfaceVariant
                    : pendingColor,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '待确认应收应付',
                  style: Theme.of(context).textTheme.titleSmall
                      ?.copyWith(fontWeight: FontWeight.w700),
                ),
              ),
              if (pending.isNotEmpty)
                Text(
                  '${pending.length} 项',
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: pendingColor,
                    fontWeight: FontWeight.w700,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 4),
          if (pending.isEmpty)
            Text(
              snapshot.isComplete ? '没有待核对来源，确认后净值已完整。' : '当前没有待确认来源。',
              key: const ValueKey('net-worth-pending-empty'),
              style: Theme.of(context).textTheme.bodySmall
                  ?.copyWith(color: colorScheme.onSurfaceVariant, height: 1.5),
            )
          else
            for (final (index, item) in pending.indexed)
              _PendingSourceRow(
                item: item,
                isLast: index == pending.length - 1,
              ),
        ],
      ),
    );
  }
}

class _PendingSourceRow extends StatelessWidget {
  const _PendingSourceRow({required this.item, required this.isLast});

  final NetWorthCandidate item;
  final bool isLast;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final assetColor = financeColors.income;
    final liabilityColor = financeColors.expense;
    final amount = item.amount;
    final sideLabel = netWorthSideLabel(item.side);
    return Column(
      children: [
        Padding(
          key: ValueKey('net-worth-pending-${item.key}'),
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Row(
            children: [
              Icon(
                item.side == NetWorthCandidateSide.liability
                    ? Icons.call_made
                    : Icons.call_received,
                size: 17,
                color: item.side == NetWorthCandidateSide.liability
                    ? liabilityColor
                    : assetColor,
              ),
              const SizedBox(width: 9),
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
                      '$sideLabel · ${netWorthSourceLabel(item.sourceType)}'
                      '${item.deleted ? ' · 已删除遗留' : ''}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelSmall
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                    Text(
                      netWorthPendingReasonLabel(item.pendingReason),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        height: 1.4,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Text(
                amount == null
                    ? '余额未知'
                    : '${item.side == NetWorthCandidateSide.liability ? '−' : ''}${formatMoney(amount)}',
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
        if (!isLast) const Divider(height: 1),
      ],
    );
  }
}

class _ScopeNote extends StatelessWidget {
  const _ScopeNote();

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Theme(
      data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
      child: ExpansionTile(
        key: const ValueKey('net-worth-scope-note'),
        tilePadding: EdgeInsets.zero,
        childrenPadding: const EdgeInsets.only(bottom: 8),
        leading: Icon(
          Icons.info_outline,
          size: 18,
          color: colorScheme.onSurfaceVariant,
        ),
        title: Text(
          '口径说明',
          style: Theme.of(context).textTheme.labelMedium?.copyWith(
            color: colorScheme.onSurfaceVariant,
            fontWeight: FontWeight.w600,
          ),
        ),
        children: [
          Align(
            alignment: Alignment.centerLeft,
            child: Text(
              '确认后净值只含账户余额与你显式确认的独立应收应付；'
              '账户内计划与提醒只作分解，不含物品估值和未来预计利息。'
              '余额或代表关系变化后，原确认会失效并需重新核对。',
              style: Theme.of(context).textTheme.labelSmall
                  ?.copyWith(color: colorScheme.onSurfaceVariant, height: 1.7),
            ),
          ),
        ],
      ),
    );
  }
}
