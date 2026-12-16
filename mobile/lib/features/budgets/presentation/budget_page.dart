import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/formatters/money_formatter.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';

import 'package:go_router/go_router.dart';

import '../../../app/router/app_route_paths.dart';
import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/adaptive_page_container.dart';
import '../../../app/widgets/app_state_views.dart';
import '../../../app/widgets/finance_dashboard_widgets.dart';
import '../../../app/widgets/ledger_icon.dart';
import '../../../app/widgets/premium_surface.dart';
import '../../categories/data/category.dart';
import '../../family/data/family_repository.dart';
import '../../home/data/home_repository.dart';
import '../../transactions/presentation/transaction_drilldown.dart';
import '../application/budget_revision_amount.dart';
import '../application/budget_revision_controller.dart';
import '../data/budget_repository.dart';

class BudgetPage extends ConsumerStatefulWidget {
  const BudgetPage({super.key});

  @override
  ConsumerState<BudgetPage> createState() => _BudgetPageState();
}

class _BudgetPageState extends ConsumerState<BudgetPage> {
  String? _busyAction;
  String? _errorMessage;

  @override
  Widget build(BuildContext context) {
    final dashboardState = ref.watch(budgetDashboardProvider);
    final familyMembersState = ref.watch(familyMembersProvider);
    final pending = ref.watch(budgetRevisionControllerProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('预算')),
      body: Column(
        children: [
          if (_busyAction == 'review')
            const LinearProgressIndicator(semanticsLabel: '正在核对生效月额度'),
          if (pending != null)
            Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                children: [
                  Text(
                    '待确认：${pending.request.effectiveMonth} 起'
                    '${pending.request.isActive ? '生效' : '停用'}的预算变更',
                  ),
                  TextButton(
                    key: const ValueKey('budget-revision-retry'),
                    onPressed: pending.saving
                        ? null
                        : () => _runAction(
                            action: 'retry',
                            successMessage: '原预算变更已确认',
                            request: () => ref
                                .read(budgetRevisionControllerProvider.notifier)
                                .submit(),
                          ),
                    child: const Text('重试原变更'),
                  ),
                ],
              ),
            ),
          Expanded(
            child: dashboardState.when(
              loading: () => const AppLoadingView(message: '正在加载预算...'),
              error: (error, _) => _BudgetErrorView(
                message: '预算加载失败',
                onRetry: _refresh,
                onRefresh: () => ref.refresh(budgetDashboardProvider.future),
              ),
              data: (dashboard) => _BudgetContent(
                dashboard: dashboard,
                busyAction: _busyAction,
                errorMessage: _errorMessage,
                onRefresh: () => ref.refresh(budgetDashboardProvider.future),
                onEditTotal: () => _openTotalBudgetDialog(dashboard),
                onAddCategory: () => _openCategoryBudgetDialog(dashboard),
                onAddMember: () => _openMemberBudgetDialog(
                  dashboard,
                  familyMembersState.value ?? const [],
                ),
                onDeleteCategory: _deleteCategoryBudget,
                onDeleteMember: _deleteMemberBudget,
                familyMembers: familyMembersState.value ?? const [],
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _refresh() {
    setState(() => _errorMessage = null);
    ref.invalidate(budgetDashboardProvider);
  }

  Future<void> _openTotalBudgetDialog(BudgetDashboard dashboard) {
    final totalBudget = dashboard.budgetList.totalBudget;
    return _openScopeDialog(
      dashboard,
      title: totalBudget == null ? '设置总预算' : '修改总预算',
      amount: totalBudget?.amount,
      alertThreshold: totalBudget?.alertThreshold ?? 80,
    );
  }

  Future<void> _openCategoryBudgetDialog(BudgetDashboard dashboard) async {
    final categories = dashboard.availableExpenseCategories;
    if (categories.isEmpty) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('所有支出分类都已设置预算')));
      return;
    }
    final initialCategory = categories.firstWhere(
      (category) => dashboard.budgetList.scope(categoryId: category.id) == null,
      orElse: () => categories.first,
    );

    await _openScopeDialog(
      dashboard,
      title: '设置分类预算',
      categories: categories,
      selectedCategoryId: initialCategory.id,
      amount: dashboard.budgetList
          .scope(categoryId: initialCategory.id)
          ?.amount,
    );
  }

  Future<void> _openMemberBudgetDialog(
    BudgetDashboard dashboard,
    List<FamilyMember> members,
  ) async {
    final enabledMembers = members.where((member) => member.isEnabled).toList();
    if (enabledMembers.isEmpty) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('补充家庭成员')));
      return;
    }

    await _openScopeDialog(
      dashboard,
      title: '设置成员预算',
      categories: dashboard.expenseCategories,
      members: enabledMembers,
      selectedCategoryId: '',
      selectedMemberId: enabledMembers.first.id,
      allowTotalScope: true,
    );
  }

  bool _canStartRevision(BudgetListResponse list) {
    if (ref.read(budgetRevisionControllerProvider) != null) {
      setState(() => _errorMessage = '请先重试确认上次预算变更');
      return false;
    }
    if (list.metadata?.supportsRevisions != true) {
      setState(() => _errorMessage = '服务器暂不支持按月预算，请升级后再设置');
      return false;
    }
    return true;
  }

  Future<void> _openScopeDialog(
    BudgetDashboard dashboard, {
    required String title,
    double? amount,
    int alertThreshold = 80,
    List<Category> categories = const [],
    String? selectedCategoryId,
    List<FamilyMember> members = const [],
    String? selectedMemberId,
    bool allowTotalScope = false,
    bool stopping = false,
  }) async {
    final list = dashboard.budgetList;
    if (_busyAction != null || !_canStartRevision(list)) return;
    // Both the form and a month lookup can outlive the ledger that opened them.
    final repository = ref.read(budgetRepositoryProvider);
    final session = ref.read(ledgerSessionRevisionProvider);
    final controller = ref.read(budgetRevisionControllerProvider.notifier);
    bool isCurrent() =>
        mounted &&
        ref.read(budgetRepositoryProvider) == repository &&
        ref.read(ledgerSessionRevisionProvider) == session;
    final result = await _showBudgetFormDialog(
      context: context,
      title: title,
      metadata: list.metadata!,
      amount: amount,
      alertThreshold: alertThreshold,
      categories: categories,
      selectedCategoryId: selectedCategoryId,
      members: members,
      selectedMemberId: selectedMemberId,
      allowTotalScope: allowTotalScope,
      stopping: stopping,
    );
    if (result == null || !isCurrent()) return;
    final metadata = list.metadata!;
    final settingMember = !stopping && result.memberId?.isNotEmpty == true;
    var scopeList = list;
    if (settingMember && result.effectiveMonth != metadata.month) {
      setState(() {
        _busyAction = 'review';
        _errorMessage = null;
      });
      try {
        final target = await repository.getList(month: result.effectiveMonth);
        if (!mounted ||
            !isCurrent() ||
            ModalRoute.of(context)?.isCurrent == false) {
          return;
        }
        final month = target?.metadata;
        if (target == null ||
            month == null ||
            !month.supportsRevisions ||
            month.month != result.effectiveMonth ||
            (month.month != month.currentMonth &&
                month.month != month.nextMonth)) {
          throw const FormatException('预算月份不匹配');
        }
        scopeList = target;
      } catch (_) {
        if (isCurrent()) setState(() => _errorMessage = '目标月份预算读取失败，未提交，请重试');
        return;
      } finally {
        if (mounted) setState(() => _busyAction = null);
      }
    }

    final scope = scopeList.scope(
      categoryId: result.categoryId,
      memberId: result.memberId,
    );
    if (!mounted) return;
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: stopping ? '确认停用预算' : '确认预算生效',
      message: settingMember
          ? _memberRevisionMessage(
              result,
              scope,
              members,
              categories,
              scopeList.metadata!,
            )
          : '${result.effectiveMonth} 起${stopping ? '停用' : '生效'}，'
                '并沿用至后续变更。既往额度不回填。'
                '\n月份按账本时区 ${metadata.monthTimezone} 计算。',
      confirmText: stopping ? '确认停用' : '确认生效',
      isDanger: stopping,
    );
    if (!confirmed || !isCurrent()) return;
    final request = BudgetRevisionRequest(
      categoryId: result.categoryId,
      memberId: result.memberId,
      effectiveMonth: result.effectiveMonth,
      expectedRevision: scope?.latestRevision ?? 0,
      amount: result.amount,
      alertThreshold: result.alertThreshold,
      isActive: !stopping,
    );
    await _runAction(
      action: 'total',
      successMessage:
          '预算已确认从 ${result.effectiveMonth} 起${stopping ? '停用' : '生效'}',
      request: () => controller.submit(request),
    );
  }

  Future<void> _deleteCategoryBudget(BudgetItem budget) => _stopBudget(budget);

  Future<void> _deleteMemberBudget(BudgetItem budget) => _stopBudget(budget);

  Future<void> _stopBudget(BudgetItem budget) async {
    final dashboard = ref.read(budgetDashboardProvider).value;
    if (dashboard == null) return;
    await _openScopeDialog(
      dashboard,
      title:
          '停用${_budgetTargetName(budget.categoryName.isEmpty ? budget.memberName : budget.categoryName)}预算',
      selectedCategoryId: budget.categoryId,
      selectedMemberId: budget.memberId,
      alertThreshold: budget.alertThreshold,
      stopping: true,
    );
  }

  Future<void> _runAction({
    required String action,
    required String successMessage,
    required Future<void> Function() request,
  }) async {
    if (_busyAction != null) return;
    setState(() {
      _busyAction = action;
      _errorMessage = null;
    });

    try {
      await request();
      if (!mounted) {
        return;
      }
      ref.invalidate(budgetDashboardProvider);
      ref.invalidate(memberBudgetsProvider);
      ref.invalidate(homeSummaryByPeriodProvider);
      ref.invalidate(homeSummaryProvider);
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(successMessage)));
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(
        () => _errorMessage = error is ApiException || error is FormatException
            ? budgetWriteErrorMessage(error)
            : '预算保存失败',
      );
    } finally {
      if (mounted) {
        setState(() => _busyAction = null);
      }
    }
  }
}

String _budgetTargetName(String value) {
  final name = value.trim();
  return name.isEmpty ? '预算' : name;
}

String _memberRevisionMessage(
  _BudgetFormResult result,
  BudgetItem? scope,
  List<FamilyMember> members,
  List<Category> categories,
  BudgetMetadata metadata,
) {
  final member = members.where((m) => m.id == result.memberId).firstOrNull;
  final category = categories
      .where((c) => c.id == result.categoryId)
      .firstOrNull;
  final name = member?.name ?? scope?.memberName ?? result.memberId!;
  final label = result.categoryId?.isNotEmpty == true
      ? category?.name ?? scope?.categoryName ?? result.categoryId!
      : '成员总预算';
  return '修改对象：$name · $label'
      '\n已有额度：${_memberAllowance(scope)}'
      '\n新额度：${_formatMoney(result.amount)}'
      '\n生效月：${result.effectiveMonth} 起生效，沿用至后续变更。既往额度不回填。'
      '\n月份按账本时区 ${metadata.monthTimezone} 计算。取消不会写入。';
}

String _memberAllowance(BudgetItem? scope) {
  if (scope == null || scope.scopeBasis == 'unknown') return '未记录';
  if (scope.scopeBasis == 'inactive' || !scope.isActive) return '已停用';
  if (scope.scopeBasis == 'current_settings_trial') {
    return scope.amount == null ? '试算' : '试算 ${_formatMoney(scope.amount)}';
  }
  return scope.amount == null ? '未记录' : _formatMoney(scope.amount);
}

class _BudgetContent extends StatelessWidget {
  const _BudgetContent({
    required this.dashboard,
    required this.busyAction,
    required this.errorMessage,
    required this.onRefresh,
    required this.onEditTotal,
    required this.onAddCategory,
    required this.onAddMember,
    required this.onDeleteCategory,
    required this.onDeleteMember,
    required this.familyMembers,
  });

  final BudgetDashboard dashboard;
  final String? busyAction;
  final String? errorMessage;
  final Future<void> Function() onRefresh;
  final VoidCallback onEditTotal;
  final VoidCallback onAddCategory;
  final VoidCallback onAddMember;
  final ValueChanged<BudgetItem> onDeleteCategory;
  final ValueChanged<BudgetItem> onDeleteMember;
  final List<FamilyMember> familyMembers;

  @override
  Widget build(BuildContext context) {
    final budgetList = dashboard.budgetList;
    final enabledMemberCount = familyMembers
        .where((member) => member.isEnabled)
        .length;
    final rows = _buildBudgetRows(
      errorMessage: errorMessage,
      budgetList: budgetList,
      availableCategoryCount: dashboard.availableExpenseCategories.length,
      enabledMemberCount: enabledMemberCount,
    );
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: AdaptivePageContainer(
        child: ListView.builder(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.only(bottom: 96),
          itemCount: rows.length,
          itemBuilder: (context, index) {
            final row = rows[index];
            return _BudgetRowTile(
              row: row,
              month: _budgetDrilldownMonth(dashboard.budgetList.metadata),
              busyAction: busyAction,
              onEditTotal: onEditTotal,
              onAddCategory: onAddCategory,
              onAddMember: onAddMember,
              onDeleteCategory: onDeleteCategory,
              onDeleteMember: onDeleteMember,
            );
          },
        ),
      ),
    );
  }
}

final _budgetMonthPattern = RegExp(r'^[1-9]\d{3}-(0[1-9]|1[0-2])$');

/// 预算已用额度必须跟随服务端账本月份；无法确认月份时不提供明细入口。
String? _budgetDrilldownMonth(BudgetMetadata? metadata) {
  final month = metadata?.month.trim() ?? '';
  return _budgetMonthPattern.hasMatch(month) ? month : null;
}

List<_BudgetRow> _buildBudgetRows({
  required String? errorMessage,
  required BudgetListResponse budgetList,
  required int availableCategoryCount,
  required int enabledMemberCount,
}) {
  return [
    if (errorMessage != null) ...[
      _BudgetRow.message(errorMessage),
      const _BudgetRow.gap(12),
    ],
    _BudgetRow.summary(budgetList.totalBudget),
    const _BudgetRow.gap(12),
    _BudgetRow.categoryHeader(
      count: budgetList.categoryBudgets.length,
      availableCount: availableCategoryCount,
    ),
    if (budgetList.categoryBudgets.isEmpty) ...[
      const _BudgetRow.gap(8),
      _BudgetRow.emptyCategory(availableCount: availableCategoryCount),
    ] else
      for (final budget in budgetList.categoryBudgets)
        _BudgetRow.category(budget),
    const _BudgetRow.gap(12),
    _BudgetRow.memberPanel(
      budgets: budgetList.memberBudgets,
      count: budgetList.memberBudgets.length,
      availableCount: enabledMemberCount,
    ),
  ];
}

class _BudgetRowTile extends StatelessWidget {
  const _BudgetRowTile({
    required this.row,
    required this.month,
    required this.busyAction,
    required this.onEditTotal,
    required this.onAddCategory,
    required this.onAddMember,
    required this.onDeleteCategory,
    required this.onDeleteMember,
  });

  final _BudgetRow row;
  final String? month;
  final String? busyAction;
  final VoidCallback onEditTotal;
  final VoidCallback onAddCategory;
  final VoidCallback onAddMember;
  final ValueChanged<BudgetItem> onDeleteCategory;
  final ValueChanged<BudgetItem> onDeleteMember;

  @override
  Widget build(BuildContext context) {
    final child = switch (row.kind) {
      _BudgetRowKind.gap => SizedBox(height: row.height),
      _BudgetRowKind.message => _MessagePanel(
        message: row.message,
        isError: true,
      ),
      _BudgetRowKind.summary => _BudgetSummaryCard(
        budget: row.budget,
        month: month,
        busy: busyAction == 'total',
        onEdit: onEditTotal,
      ),
      _BudgetRowKind.categoryHeader => _CategoryBudgetHeader(
        count: row.count,
        availableCount: row.availableCount,
        onAdd: busyAction == null ? onAddCategory : null,
      ),
      _BudgetRowKind.emptyCategory => _EmptyCategoryBudgetCard(
        canAddCategoryBudget: row.availableCount > 0,
      ),
      _BudgetRowKind.category => _CategoryBudgetCard(
        budget: row.budget!,
        month: month,
        busy: busyAction == 'delete-${row.budget!.id}',
        onDelete: () => onDeleteCategory(row.budget!),
      ),
      _BudgetRowKind.memberPanel => _MemberBudgetPanel(
        budgets: row.budgets,
        month: month,
        count: row.count,
        availableMemberCount: row.availableCount,
        busyAction: busyAction,
        onAdd: busyAction == null ? onAddMember : null,
        onDelete: onDeleteMember,
      ),
    };

    return child;
  }
}

enum _BudgetRowKind {
  gap,
  message,
  summary,
  categoryHeader,
  emptyCategory,
  category,
  memberPanel,
}

class _BudgetRow {
  const _BudgetRow.gap(this.height)
    : kind = _BudgetRowKind.gap,
      message = '',
      budget = null,
      budgets = const [],
      count = 0,
      availableCount = 0;

  const _BudgetRow.message(this.message)
    : kind = _BudgetRowKind.message,
      height = 0,
      budget = null,
      budgets = const [],
      count = 0,
      availableCount = 0;

  const _BudgetRow.summary(this.budget)
    : kind = _BudgetRowKind.summary,
      height = 0,
      message = '',
      budgets = const [],
      count = 0,
      availableCount = 0;

  const _BudgetRow.categoryHeader({
    required this.count,
    required this.availableCount,
  }) : kind = _BudgetRowKind.categoryHeader,
       height = 0,
       message = '',
       budget = null,
       budgets = const [];

  const _BudgetRow.emptyCategory({required this.availableCount})
    : kind = _BudgetRowKind.emptyCategory,
      height = 0,
      message = '',
      budget = null,
      budgets = const [],
      count = 0;

  const _BudgetRow.category(this.budget)
    : kind = _BudgetRowKind.category,
      height = 0,
      message = '',
      budgets = const [],
      count = 0,
      availableCount = 0;

  const _BudgetRow.memberPanel({
    required this.budgets,
    required this.count,
    required this.availableCount,
  }) : kind = _BudgetRowKind.memberPanel,
       height = 0,
       message = '',
       budget = null;

  final _BudgetRowKind kind;
  final double height;
  final String message;
  final BudgetItem? budget;
  final List<BudgetItem> budgets;
  final int count;
  final int availableCount;
}

class _BudgetErrorView extends StatelessWidget {
  const _BudgetErrorView({
    required this.message,
    required this.onRetry,
    required this.onRefresh,
  });

  final String message;
  final VoidCallback onRetry;
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context) {
    final rows = [
      const _BudgetErrorRow(SizedBox(height: 48)),
      _BudgetErrorRow(AppErrorView(message: message, onRetry: onRetry), 0),
    ];
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: AdaptivePageContainer(
        child: ListView.builder(
          physics: const AlwaysScrollableScrollPhysics(),
          itemCount: rows.length,
          itemBuilder: (context, index) {
            final row = rows[index];
            return Padding(
              padding: EdgeInsets.only(
                bottom: index == rows.length - 1 ? 0 : row.bottomSpacing,
              ),
              child: row.child,
            );
          },
        ),
      ),
    );
  }
}

class _BudgetErrorRow {
  const _BudgetErrorRow(this.child, [this.bottomSpacing = 0]);

  final Widget child;
  final double bottomSpacing;
}

class _MessagePanel extends StatelessWidget {
  const _MessagePanel({required this.message, required this.isError});

  final String message;
  final bool isError;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: isError
            ? colorScheme.errorContainer
            : colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Row(
          children: [
            Icon(
              isError ? Icons.error_outline : Icons.info_outline,
              color: isError
                  ? colorScheme.onErrorContainer
                  : colorScheme.onSurfaceVariant,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                message,
                style: TextStyle(
                  color: isError
                      ? colorScheme.onErrorContainer
                      : colorScheme.onSurfaceVariant,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _BudgetSummaryCard extends StatelessWidget {
  const _BudgetSummaryCard({
    required this.budget,
    required this.month,
    required this.busy,
    required this.onEdit,
  });

  final BudgetItem? budget;
  final String? month;
  final bool busy;
  final VoidCallback onEdit;

  @override
  Widget build(BuildContext context) {
    final totalBudget = budget;
    final used = totalBudget?.spent ?? 0;
    final amount = totalBudget?.amount;
    final remaining = totalBudget?.remaining;
    final percentage = totalBudget?.percentage;
    final totalMonth = month;
    final usedDrilldown = totalBudget != null && totalMonth != null
        ? () => openTransactionDrilldown(
            context,
            source: 'budgets',
            month: totalMonth,
          )
        : null;
    final statusColor = totalBudget == null
        ? Theme.of(context).colorScheme.primary
        : _budgetStatusColor(context, percentage);

    return PremiumSurface(
      accentColor: statusColor,
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              IconBadge(
                icon: Icons.savings_outlined,
                color: statusColor,
                size: 40,
                iconSize: 20,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '本月预算',
                      style: Theme.of(context).textTheme.titleMedium
                          ?.copyWith(fontWeight: FontWeight.w900),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      totalBudget == null
                          ? '本月还没有总预算'
                          : _budgetStatusText(totalBudget),
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: Theme.of(context).colorScheme.onSurfaceVariant,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
              ),
              IconButton(
                key: const ValueKey('budget-total-edit'),
                onPressed: busy ? null : onEdit,
                icon: busy
                    ? const SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Icon(
                        totalBudget == null
                            ? Icons.add_rounded
                            : Icons.edit_outlined,
                      ),
                tooltip: totalBudget == null ? '设置本月总预算' : '编辑本月总预算',
              ),
            ],
          ),
          if (totalBudget != null) const SizedBox(height: 8),
          if (totalBudget != null && !totalBudget.hasKnownAllowance) ...[
            _BudgetMetricLine(
              key: const ValueKey('budget-total-spent-drilldown'),
              label: '已用',
              value: _formatMoney(used),
              onTap: usedDrilldown,
              semanticLabel: '查看总预算已用明细',
            ),
          ] else if (totalBudget != null) ...[
            Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: Text(
                    '剩余预算',
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                Text(
                  '${percentage!.toStringAsFixed(0)}%',
                  style: Theme.of(context).textTheme.labelLarge?.copyWith(
                    color: statusColor,
                    fontWeight: FontWeight.w900,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 4),
            FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                _formatMoney(remaining),
                style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                  fontWeight: FontWeight.w800,
                  color: remaining! >= 0
                      ? Theme.of(context).colorScheme.onSurface
                      : Theme.of(context).colorScheme.error,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
            const SizedBox(height: 10),
            _BudgetProgressBar(percentage: percentage),
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                spacing: 12,
                runSpacing: 6,
                children: [
                  _BudgetMetricLine(
                    key: const ValueKey('budget-total-spent-drilldown'),
                    label: '已用',
                    value: _formatMoney(used),
                    valueColor: statusColor,
                    onTap: usedDrilldown,
                    semanticLabel: '查看总预算已用明细',
                  ),
                  _BudgetMetricLine(
                    label: '总额',
                    value: _formatMoney(amount),
                    alignEnd: true,
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _CategoryBudgetHeader extends StatelessWidget {
  const _CategoryBudgetHeader({
    required this.count,
    required this.availableCount,
    required this.onAdd,
  });

  final int count;
  final int availableCount;
  final VoidCallback? onAdd;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: _SectionTitle(
            icon: Icons.pie_chart_outline,
            title: '分类',
            subtitle: '$count / ${count + availableCount}',
          ),
        ),
        if (availableCount > 0 && onAdd != null)
          IconButton(
            onPressed: onAdd,
            icon: const Icon(Icons.add),
            key: const ValueKey('budget-category-add'),
            tooltip: '添加分类预算',
          ),
      ],
    );
  }
}

class _EmptyCategoryBudgetCard extends StatelessWidget {
  const _EmptyCategoryBudgetCard({required this.canAddCategoryBudget});

  final bool canAddCategoryBudget;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.symmetric(vertical: 8),
      child: _CompactBudgetEmptyState(
        title: '还没有分类预算',
        message: canAddCategoryBudget ? '添加分类预算' : '补充支出分类',
        icon: Icons.track_changes_outlined,
        actions: canAddCategoryBudget
            ? const []
            : [
                _BudgetDependencyAction(
                  label: '分类',
                  icon: Icons.category_outlined,
                  onPressed: () => context.push(AppRoutePaths.categories),
                ),
              ],
      ),
    );
  }
}

class _CategoryBudgetCard extends StatelessWidget {
  const _CategoryBudgetCard({
    required this.budget,
    required this.month,
    required this.busy,
    required this.onDelete,
  });

  final BudgetItem budget;
  final String? month;
  final bool busy;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final categoryName = budget.categoryName.trim().isEmpty
        ? '未命名分类'
        : budget.categoryName.trim();
    final categoryId = budget.categoryId?.trim() ?? '';
    final drilldownMonth = month;
    final drilledCategory = drilldownMonth != null && categoryId.isNotEmpty
        ? () => openTransactionDrilldown(
            context,
            source: 'budgets',
            month: drilldownMonth,
            categoryId: categoryId,
            label: categoryName,
          )
        : null;

    return _BudgetDetail(
      budget: budget,
      title: categoryName,
      member: false,
      onSpent: drilledCategory,
      busy: busy,
      onDelete: onDelete,
    );
  }
}

class _EmptyMemberBudgetCard extends StatelessWidget {
  const _EmptyMemberBudgetCard({required this.canAddMemberBudget});

  final bool canAddMemberBudget;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.symmetric(vertical: 8),
      child: _CompactBudgetEmptyState(
        title: '还没有成员预算',
        message: canAddMemberBudget ? '添加成员预算' : '补充家庭成员',
        icon: Icons.family_restroom_outlined,
        actions: canAddMemberBudget
            ? const []
            : [
                _BudgetDependencyAction(
                  label: '家庭成员',
                  icon: Icons.group_outlined,
                  onPressed: () => context.push(AppRoutePaths.family),
                ),
              ],
      ),
    );
  }
}

class _CompactBudgetEmptyState extends StatelessWidget {
  const _CompactBudgetEmptyState({
    required this.title,
    required this.message,
    required this.icon,
    this.actions = const [],
  });

  final String title;
  final String message;
  final IconData icon;
  final List<_BudgetDependencyAction> actions;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: colorScheme.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: colorScheme.outlineVariant),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 12, 0, 12),
            child: IconBadge(
              icon: icon,
              color: colorScheme.primary,
              size: 34,
              iconSize: 18,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(0, 11, 14, 11),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    title,
                    style: Theme.of(context).textTheme.titleSmall
                        ?.copyWith(fontWeight: FontWeight.w900),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    message,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: colorScheme.onSurfaceVariant,
                      height: 1.35,
                    ),
                  ),
                  if (actions.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        for (final action in actions)
                          OutlinedButton.icon(
                            onPressed: action.onPressed,
                            icon: Icon(action.icon, size: 18),
                            label: Text(action.label),
                          ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _MemberBudgetPanel extends StatelessWidget {
  const _MemberBudgetPanel({
    required this.budgets,
    required this.month,
    required this.count,
    required this.availableMemberCount,
    required this.busyAction,
    required this.onAdd,
    required this.onDelete,
  });

  final List<BudgetItem> budgets;
  final String? month;
  final int count;
  final int availableMemberCount;
  final String? busyAction;
  final VoidCallback? onAdd;
  final ValueChanged<BudgetItem> onDelete;

  @override
  Widget build(BuildContext context) {
    final financeColors = AppTheme.financeColors(context);
    return PremiumSurface(
      key: const ValueKey('budget-member-panel'),
      accentColor: financeColors.asset,
      padding: EdgeInsets.zero,
      child: ExpansionTile(
        key: const ValueKey('budget-member-panel-toggle'),
        tilePadding: const EdgeInsets.fromLTRB(14, 4, 10, 4),
        childrenPadding: const EdgeInsets.fromLTRB(14, 0, 14, 12),
        title: Text(
          '成员',
          style: Theme.of(context).textTheme.titleMedium
              ?.copyWith(fontWeight: FontWeight.bold),
        ),
        subtitle: Text('$count / ${count + availableMemberCount}'),
        trailing: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (availableMemberCount > 0 && onAdd != null)
              IconButton(
                key: const ValueKey('budget-member-add'),
                onPressed: onAdd,
                icon: const Icon(Icons.add),
                tooltip: '添加成员预算',
              ),
          ],
        ),
        children: [
          if (budgets.isEmpty)
            _EmptyMemberBudgetCard(canAddMemberBudget: availableMemberCount > 0)
          else
            for (final budget in budgets)
              _MemberBudgetCard(
                budget: budget,
                month: month,
                busy: busyAction == 'delete-${budget.id}',
                onDelete: () => onDelete(budget),
              ),
        ],
      ),
    );
  }
}

class _BudgetDependencyAction {
  const _BudgetDependencyAction({
    required this.label,
    required this.icon,
    required this.onPressed,
  });

  final String label;
  final IconData icon;
  final VoidCallback onPressed;
}

class _MemberBudgetCard extends StatelessWidget {
  const _MemberBudgetCard({
    required this.budget,
    required this.month,
    required this.busy,
    required this.onDelete,
  });

  final BudgetItem budget;
  final String? month;
  final bool busy;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final memberName = budget.memberName.isEmpty ? '家庭成员' : budget.memberName;
    final title = budget.categoryName.isEmpty
        ? memberName
        : '$memberName · ${budget.categoryName}';
    final memberId = budget.memberId?.trim() ?? '';
    final categoryId = budget.categoryId?.trim() ?? '';
    final drilldownMonth = month;
    final memberLabel = budget.categoryName.trim().isEmpty
        ? memberName
        : budget.categoryName.trim();
    final drilledMember = drilldownMonth != null && memberId.isNotEmpty
        ? () => openTransactionDrilldown(
            context,
            source: 'budgets',
            month: drilldownMonth,
            memberId: memberId,
            categoryId: categoryId.isEmpty ? null : categoryId,
            label: memberLabel,
          )
        : null;

    return _BudgetDetail(
      budget: budget,
      title: title,
      member: true,
      onSpent: drilledMember,
      busy: busy,
      onDelete: onDelete,
    );
  }
}

class _BudgetDetail extends StatelessWidget {
  const _BudgetDetail({
    required this.budget,
    required this.title,
    required this.member,
    required this.onSpent,
    required this.busy,
    required this.onDelete,
  });
  final BudgetItem budget;
  final String title;
  final bool member;
  final VoidCallback? onSpent;
  final bool busy;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final statusColor = _budgetStatusColor(context, budget.percentage);
    final riskText = _budgetRiskText(budget);
    final scope = member ? 'member' : 'category';
    final moneyStyle = Theme.of(context).textTheme.bodySmall?.copyWith(
      color: colorScheme.onSurfaceVariant,
      fontWeight: FontWeight.w700,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 10),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: colorScheme.outlineVariant)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              IconBadge(
                icon: member ? Icons.person_outline : Icons.category_outlined,
                color: statusColor,
                size: 36,
                iconSize: 18,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.titleSmall
                      ?.copyWith(fontWeight: FontWeight.w900),
                ),
              ),
              if (budget.hasKnownAllowance)
                Expanded(
                  child: Align(
                    alignment: Alignment.centerRight,
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        _budgetPercentageText(budget),
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          color: statusColor,
                          fontWeight: FontWeight.w800,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                  ),
                ),
              const SizedBox(width: 4),
              IconButton(
                key: ValueKey('budget-$scope-delete-${budget.id}'),
                onPressed: busy ? null : onDelete,
                icon: busy
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.pause_circle_outline),
                color: colorScheme.error,
                tooltip: '停用$title预算',
              ),
            ],
          ),
          SizedBox(
            width: double.infinity,
            child: Wrap(
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              children: [
                _BudgetDrilldownLink(
                  key: ValueKey('budget-$scope-spent-${budget.id}'),
                  semanticLabel: '查看$title已用明细',
                  onTap: onSpent,
                  child: Text(
                    budget.hasKnownAllowance
                        ? '${_formatMoney(budget.spent)} / ${_formatMoney(budget.amount)}'
                        : _formatMoney(budget.spent),
                    style: moneyStyle,
                  ),
                ),
                if (budget.hasKnownAllowance)
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      _budgetRemainingText(budget),
                      style: moneyStyle,
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 5),
          if (budget.hasKnownAllowance)
            _BudgetProgressBar(percentage: budget.percentage),
          const SizedBox(height: 5),
          Row(
            children: [
              Expanded(
                child: Text(
                  riskText ?? '提醒 ${budget.alertThreshold}%',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: riskText == null ? colorScheme.outline : statusColor,
                    fontWeight: riskText == null ? null : FontWeight.w700,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _BudgetMetricLine extends StatelessWidget {
  const _BudgetMetricLine({
    super.key,
    required this.label,
    required this.value,
    this.valueColor,
    this.alignEnd = false,
    this.onTap,
    this.semanticLabel,
  });

  final String label;
  final String value;
  final Color? valueColor;
  final bool alignEnd;
  final VoidCallback? onTap;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return _BudgetDrilldownLink(
      semanticLabel: semanticLabel ?? '查看$label明细',
      onTap: onTap,
      child: Column(
        crossAxisAlignment: alignEnd
            ? CrossAxisAlignment.end
            : CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: colorScheme.onSurfaceVariant,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 2),
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              value,
              textAlign: alignEnd ? TextAlign.right : TextAlign.left,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: valueColor ?? colorScheme.onSurface,
                fontWeight: FontWeight.w900,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 仅在能确定明细范围时展示入口，编辑、停用仍独立操作。
class _BudgetDrilldownLink extends StatelessWidget {
  const _BudgetDrilldownLink({
    super.key,
    required this.semanticLabel,
    required this.onTap,
    required this.child,
  });

  final String semanticLabel;
  final VoidCallback? onTap;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final tap = onTap;
    if (tap == null) {
      return child;
    }
    return Semantics(
      container: true,
      button: true,
      label: semanticLabel,
      onTap: tap,
      child: ExcludeSemantics(
        child: InkWell(
          onTap: tap,
          borderRadius: BorderRadius.circular(6),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(child: child),
                Icon(
                  Icons.chevron_right_rounded,
                  size: 18,
                  color: Theme.of(context).colorScheme.primary,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle({required this.icon, required this.title, this.subtitle});

  final IconData icon;
  final String title;
  final String? subtitle;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        IconBadge(
          icon: icon,
          color: colorScheme.primary,
          size: 34,
          iconSize: 17,
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: Theme.of(context).textTheme.titleMedium
                    ?.copyWith(fontWeight: FontWeight.w900),
              ),
              if (subtitle != null) ...[
                const SizedBox(height: 2),
                Text(
                  subtitle!,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}

class _BudgetProgressBar extends StatelessWidget {
  const _BudgetProgressBar({required this.percentage});

  final double? percentage;

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(99),
      child: LinearProgressIndicator(
        minHeight: 6,
        value: ((percentage ?? 0) / 100).clamp(0.0, 1.0),
        semanticsValue: percentage == null
            ? null
            : '${percentage!.toStringAsFixed(0)}%',
        backgroundColor: Theme.of(context).colorScheme.surfaceContainerHighest,
        color: _budgetStatusColor(context, percentage),
      ),
    );
  }
}

Future<_BudgetFormResult?> _showBudgetFormDialog({
  required BuildContext context,
  required String title,
  required BudgetMetadata metadata,
  double? amount,
  int alertThreshold = 80,
  List<Category> categories = const [],
  String? selectedCategoryId,
  List<FamilyMember> members = const [],
  String? selectedMemberId,
  bool allowTotalScope = false,
  bool stopping = false,
}) {
  return showDialog<_BudgetFormResult>(
    context: context,
    builder: (context) => _BudgetFormDialog(
      title: title,
      metadata: metadata,
      amount: amount,
      alertThreshold: alertThreshold,
      categories: categories,
      selectedCategoryId: selectedCategoryId,
      members: members,
      selectedMemberId: selectedMemberId,
      allowTotalScope: allowTotalScope,
      stopping: stopping,
    ),
  );
}

class _BudgetFormDialog extends StatefulWidget {
  const _BudgetFormDialog({
    required this.title,
    required this.metadata,
    required this.alertThreshold,
    required this.categories,
    required this.members,
    required this.allowTotalScope,
    required this.stopping,
    this.amount,
    this.selectedCategoryId,
    this.selectedMemberId,
  });

  final String title;
  final BudgetMetadata metadata;
  final double? amount;
  final int alertThreshold;
  final List<Category> categories;
  final List<FamilyMember> members;
  final bool allowTotalScope;
  final bool stopping;
  final String? selectedCategoryId;
  final String? selectedMemberId;

  @override
  State<_BudgetFormDialog> createState() => _BudgetFormDialogState();
}

class _BudgetFormDialogState extends State<_BudgetFormDialog> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _amountController;
  late int _selectedThreshold;
  String? _selectedCategory;
  String? _selectedMember;
  String? _effectiveMonth;

  @override
  void initState() {
    super.initState();
    final amount = widget.amount;
    _amountController = TextEditingController(
      text: amount == null || amount == 0 ? '' : amount.toStringAsFixed(2),
    );
    _selectedThreshold = widget.alertThreshold;
    _selectedCategory = widget.selectedCategoryId;
    _selectedMember = widget.selectedMemberId;
  }

  @override
  void dispose() {
    _amountController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.title),
      content: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 420),
        child: SingleChildScrollView(
          child: Form(
            key: _formKey,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  key: const ValueKey('budget-effective-month'),
                  decoration: const InputDecoration(
                    labelText: '生效月份',
                    border: OutlineInputBorder(),
                  ),
                  items: [
                    DropdownMenuItem(
                      value: widget.metadata.currentMonth,
                      child: Text('本月（${widget.metadata.currentMonth}）'),
                    ),
                    DropdownMenuItem(
                      value: widget.metadata.nextMonth,
                      child: Text('下月（${widget.metadata.nextMonth}）'),
                    ),
                  ],
                  onChanged: (value) => setState(() => _effectiveMonth = value),
                  validator: (value) => value == null ? '请选择生效月份' : null,
                ),
                const SizedBox(height: 12),
                const Text('从所选月份起沿用，既往额度不回填。'),
                const SizedBox(height: 12),
                if (widget.members.isNotEmpty) ...[
                  DropdownButtonFormField<String>(
                    initialValue: _selectedMember,
                    decoration: const InputDecoration(
                      labelText: '家庭成员',
                      border: OutlineInputBorder(),
                    ),
                    items: [
                      for (final member in widget.members)
                        DropdownMenuItem(
                          value: member.id,
                          child: Text(member.name),
                        ),
                    ],
                    onChanged: (value) {
                      setState(() => _selectedMember = value);
                    },
                    validator: (value) {
                      if (value == null || value.isEmpty) {
                        return '请选择家庭成员';
                      }
                      return null;
                    },
                  ),
                  const SizedBox(height: 12),
                ],
                if (widget.categories.isNotEmpty) ...[
                  DropdownButtonFormField<String>(
                    initialValue: _selectedCategory,
                    decoration: const InputDecoration(
                      labelText: '支出分类',
                      border: OutlineInputBorder(),
                    ),
                    items: [
                      if (widget.allowTotalScope)
                        const DropdownMenuItem(value: '', child: Text('成员总预算')),
                      for (final category in widget.categories)
                        DropdownMenuItem(
                          value: category.id,
                          child: LedgerIconLabel(
                            icon: category.icon,
                            label: category.name,
                            fallback: Icons.category_outlined,
                          ),
                        ),
                    ],
                    onChanged: (value) {
                      setState(() => _selectedCategory = value);
                    },
                    validator: (value) {
                      if (widget.allowTotalScope && value == '') {
                        return null;
                      }
                      if (value == null || value.isEmpty) {
                        return '请选择支出分类';
                      }
                      return null;
                    },
                  ),
                  const SizedBox(height: 12),
                ],
                if (!widget.stopping)
                  TextFormField(
                    controller: _amountController,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: const InputDecoration(
                      labelText: '预算金额',
                      prefixText: '¥ ',
                      border: OutlineInputBorder(),
                    ),
                    validator: (value) {
                      if (parseBudgetRevisionAmount(value ?? '') == null) {
                        return '请输入可精确保存的正数金额，最多两位小数';
                      }
                      return null;
                    },
                  ),
                const SizedBox(height: 12),
                if (!widget.stopping)
                  DropdownButtonFormField<int>(
                    initialValue: _selectedThreshold,
                    decoration: const InputDecoration(
                      labelText: '提醒阈值',
                      border: OutlineInputBorder(),
                    ),
                    items: [
                      for (final value in ({
                        50,
                        70,
                        80,
                        90,
                        100,
                        _selectedThreshold,
                      }.toList()..sort()))
                        DropdownMenuItem(value: value, child: Text('$value%')),
                    ],
                    onChanged: (value) {
                      if (value != null) {
                        setState(() => _selectedThreshold = value);
                      }
                    },
                  ),
              ],
            ),
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: _submit,
          child: Text(widget.stopping ? '停用预算' : '保存预算'),
        ),
      ],
    );
  }

  void _submit() {
    if (!(_formKey.currentState?.validate() ?? false)) {
      return;
    }

    Navigator.of(context).pop(
      _BudgetFormResult(
        amount: widget.stopping
            ? 0
            : parseBudgetRevisionAmount(_amountController.text)!,
        alertThreshold: _selectedThreshold,
        categoryId: _selectedCategory,
        memberId: _selectedMember,
        effectiveMonth: _effectiveMonth!,
      ),
    );
  }
}

class _BudgetFormResult {
  const _BudgetFormResult({
    required this.amount,
    required this.alertThreshold,
    required this.effectiveMonth,
    this.categoryId,
    this.memberId,
  });

  final double amount;
  final int alertThreshold;
  final String effectiveMonth;
  final String? categoryId;
  final String? memberId;
}

String _formatMoney(double? value) {
  return value == null ? '额度未知' : formatMoney(value);
}

Color _budgetStatusColor(BuildContext context, double? percentage) {
  final financeColors = AppTheme.financeColors(context);
  if (percentage == null) return Theme.of(context).colorScheme.outline;
  if (percentage >= 100) {
    return Theme.of(context).colorScheme.error;
  }
  if (percentage >= 80) {
    return financeColors.warning;
  }
  return financeColors.income;
}

String _budgetStatusText(BudgetItem budget) {
  if (!budget.hasKnownAllowance) return budget.basisLabel ?? '额度未知';
  if (budget.isOverBudget) {
    return '已超出预算';
  }
  if (budget.isNearLimit) {
    return '接近预算上限';
  }
  return budget.basisLabel ?? '控制良好';
}

String? _budgetRiskText(BudgetItem budget) {
  if (!budget.hasKnownAllowance) return budget.basisLabel ?? '额度未知';
  if (budget.isOverBudget) {
    return '已超出预算';
  }
  if (budget.isNearLimit) {
    return '接近预算上限';
  }
  return budget.basisLabel;
}

String _budgetPercentageText(BudgetItem budget) => budget.hasKnownAllowance
    ? '${budget.percentage!.toStringAsFixed(0)}%'
    : budget.basisLabel ?? '额度未知';

String _budgetRemainingText(BudgetItem budget) => budget.hasKnownAllowance
    ? '剩余 ${_formatMoney(budget.remaining)}'
    : budget.basisLabel ?? '额度未知';
