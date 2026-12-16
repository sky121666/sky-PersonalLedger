import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/widgets/ledger_icon.dart';
import '../../../accounts/application/account_controller.dart';
import '../../../accounts/data/account.dart';
import '../../../categories/application/category_controller.dart';
import '../../../categories/data/category.dart';
import '../../../family/data/family_repository.dart';
import '../../../tags/data/tag_repository.dart';
import '../../data/transaction_filter_store.dart';
import '../../data/transaction_filters.dart';
import '../../data/transaction_models.dart';

enum SavedFilterAction { save, restore, delete }

typedef SavedFilterChoice = ({
  SavedFilterAction action,
  TransactionFilters? preview,
});

Future<SavedFilterChoice?> showSavedTransactionFilters(
  BuildContext context,
  TransactionFilterStore store,
  TransactionFilters current,
) {
  late final bookmark = store.read();
  return showDialog<SavedFilterChoice>(
    context: context,
    builder: (context) => Consumer(
      builder: (context, ref, _) {
        if (!identical(ref.watch(transactionFilterStoreProvider), store) ||
            !store.isCurrent) {
          return const AlertDialog(content: Text('会话已变更，请重新打开明细'));
        }
        return FutureBuilder<TransactionFilters?>(
          future: bookmark,
          builder: (context, snapshot) {
            final saved = snapshot.data;
            final ready = snapshot.connectionState == ConnectionState.done;
            final invalid = snapshot.error is InvalidSavedFilters;
            void finish(SavedFilterAction action) =>
                Navigator.pop<SavedFilterChoice>(context, (
                  action: action,
                  preview: saved,
                ));
            return AlertDialog(
              scrollable: true,
              insetPadding: const EdgeInsets.symmetric(
                horizontal: 16,
                vertical: 24,
              ),
              title: const Text('上次筛选'),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (!ready)
                    const LinearProgressIndicator()
                  else if (snapshot.hasError)
                    Text(invalid ? '保存的条件无效，无法恢复。' : '无法读取上次筛选，请稍后重试。')
                  else if (saved == null)
                    const Text('尚未保存筛选。保存后可在这里手动恢复。')
                  else
                    _BookmarkSummary(saved),
                  if (saved != null || invalid)
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton.icon(
                        onPressed: () => finish(SavedFilterAction.delete),
                        icon: const Icon(Icons.delete_outline),
                        label: const Text('删除上次筛选'),
                        style: TextButton.styleFrom(
                          foregroundColor: Theme.of(context).colorScheme.error,
                        ),
                      ),
                    ),
                  if (ready &&
                      !snapshot.hasError &&
                      current.isNotEmpty &&
                      current != saved) ...[
                    const Divider(),
                    Text('当前筛选', style: Theme.of(context).textTheme.titleSmall),
                    _BookmarkSummary(current),
                    if (saved != null) const Text('保存将替换上次筛选。'),
                    OutlinedButton.icon(
                      onPressed: () => finish(SavedFilterAction.save),
                      icon: const Icon(Icons.bookmark_add_outlined),
                      label: const Text('保存筛选'),
                    ),
                  ],
                  if (saved != null && current == saved)
                    const Text('当前已使用这组筛选。'),
                ],
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('关闭'),
                ),
                if (saved != null && current != saved)
                  FilledButton(
                    onPressed: () => finish(SavedFilterAction.restore),
                    child: const Text('恢复筛选'),
                  ),
              ],
            );
          },
        );
      },
    ),
  );
}

class _BookmarkSummary extends ConsumerWidget {
  const _BookmarkSummary(this.f);

  final TransactionFilters f;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Names can change after a bookmark is saved. Resolve only the dimensions
    // used in this bookmark, without changing the IDs sent for the query.
    final account = f.accountId == null
        ? null
        : ref
              .watch(accountListControllerProvider)
              .value
              ?.accounts
              .where((a) => a.id == f.accountId)
              .firstOrNull;
    final category = f.categoryId == null
        ? null
        : ref
              .watch(_categoryOptionsProvider)
              .value
              ?.categories
              .where((c) => c.id == f.categoryId)
              .firstOrNull;
    final member = f.memberId == null
        ? null
        : ref
              .watch(familyMembersProvider)
              .value
              ?.where((m) => m.id == f.memberId)
              .firstOrNull;
    String label(String kind, String? name, String id) {
      if (name != null && name.trim().isNotEmpty) return '$kind $name';
      return id.length <= 8
          ? '$kind ID $id'
          : '$kind · …${id.substring(id.length - 6)}';
    }

    return Text(
      [
        [
          f.statistics ? '统计口径' : '普通口径',
          if (f.type != null) f.type!.label,
          if (f.includeSystem) '含系统流水',
        ].join(' · '),
        if (f.keyword.isNotEmpty) '关键词「${f.keyword}」',
        if (f.accountId != null) label('账户', account?.name, f.accountId!),
        if (f.categoryId != null) label('分类', category?.name, f.categoryId!),
        if (f.uncategorized) '未分类',
        if (f.memberId != null) label('成员', member?.name, f.memberId!),
        if (f.unassignedMember) '未归属',
        if (f.tagName != null) '标签 #${f.tagName}',
        if (f.startDate != null) '开始日期 ${_dateLabel(f.startDate)}',
        if (f.endDate != null) '结束日期 ${_dateLabel(f.endDate)}',
        if (f.minAmount != null) '最低金额 ¥${f.minAmount!.toStringAsFixed(2)}',
        if (f.maxAmount != null) '最高金额 ¥${f.maxAmount!.toStringAsFixed(2)}',
      ].join('\n'),
    );
  }
}

/// 打开交易组合筛选面板。
///
/// 面板内维护独立草稿，只有点击「应用」才返回新对象；关闭、下滑或点击
/// 遮罩都返回 `null`，调用方保持原有条件不变。
Future<TransactionFilters?> showTransactionFilterSheet(
  BuildContext context, {
  required TransactionFilters initial,
}) {
  return showModalBottomSheet<TransactionFilters>(
    context: context,
    useRootNavigator: true,
    isScrollControlled: true,
    useSafeArea: true,
    enableDrag: true,
    showDragHandle: false,
    constraints: const BoxConstraints(maxWidth: 640),
    backgroundColor: Theme.of(context).colorScheme.surfaceContainerLow,
    clipBehavior: Clip.antiAlias,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    ),
    sheetAnimationStyle: const AnimationStyle(
      duration: Duration(milliseconds: 180),
      reverseDuration: Duration(milliseconds: 140),
    ),
    builder: (sheetContext) => _SheetSize(
      maxHeightFactor: 0.92,
      child: _TransactionFilterSheet(initial: initial),
    ),
  );
}

/// 把底部面板限制在可视区域内，键盘弹出时一起收缩，内容改为滚动。
class _SheetSize extends StatelessWidget {
  const _SheetSize({required this.child, this.maxHeightFactor = 0.92});

  final Widget child;
  final double maxHeightFactor;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final available =
        media.size.height - media.viewInsets.bottom - media.padding.top - 16;
    final limit = media.size.height * maxHeightFactor;
    final maxHeight = (available < limit ? available : limit)
        .clamp(0.0, double.infinity)
        .toDouble();
    return AnimatedPadding(
      padding: EdgeInsets.only(bottom: media.viewInsets.bottom),
      duration: const Duration(milliseconds: 180),
      curve: Curves.easeOutCubic,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: maxHeight),
        child: child,
      ),
    );
  }
}

class _TransactionFilterSheet extends ConsumerStatefulWidget {
  const _TransactionFilterSheet({required this.initial});

  final TransactionFilters initial;

  @override
  ConsumerState<_TransactionFilterSheet> createState() =>
      _TransactionFilterSheetState();
}

class _TransactionFilterSheetState
    extends ConsumerState<_TransactionFilterSheet> {
  late final TextEditingController _minAmountController;
  late final TextEditingController _maxAmountController;

  TransactionType? _type;
  String? _accountId;
  String? _categoryId;
  String? _memberId;
  String? _tagName;
  DateTime? _startDate;
  DateTime? _endDate;
  bool _statistics = false;
  bool _unassignedMember = false;
  bool _uncategorized = false;
  bool _includeSystem = false;

  String? _minAmountError;
  String? _maxAmountError;
  String? _dateError;

  @override
  void initState() {
    super.initState();
    final initial = widget.initial;
    _statistics = initial.statistics;
    _type = _normalizeType(initial.type, statistics: initial.statistics);
    _accountId = _emptyToNull(initial.accountId);
    // 未归属优先于具体成员，保持互斥。
    _unassignedMember = initial.unassignedMember;
    _memberId = initial.unassignedMember
        ? null
        : _emptyToNull(initial.memberId);
    // 未分类优先于具体分类，保持互斥。
    _uncategorized = initial.uncategorized;
    _categoryId = initial.uncategorized
        ? null
        : _emptyToNull(initial.categoryId);
    _tagName = _emptyToNull(initial.tagName);
    _startDate = _dateOnly(initial.startDate);
    _endDate = _dateOnly(initial.endDate);
    _includeSystem = initial.statistics ? false : initial.includeSystem;
    _minAmountController = TextEditingController(
      text: _amountInputText(initial.minAmount),
    );
    _maxAmountController = TextEditingController(
      text: _amountInputText(initial.maxAmount),
    );
  }

  @override
  void dispose() {
    _minAmountController.dispose();
    _maxAmountController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final accounts =
        ref.watch(accountListControllerProvider).value?.accounts ??
        const <Account>[];
    final members =
        ref.watch(familyMembersProvider).value ?? const <FamilyMember>[];
    final catalog = ref.watch(_filterCatalogProvider).value;

    return Column(
      key: const ValueKey('transaction-filter-sheet'),
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 10, 6, 2),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  '筛选',
                  style: theme.textTheme.titleLarge?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              IconButton(
                key: const ValueKey('transaction-filter-close'),
                onPressed: () => Navigator.of(context).pop(),
                tooltip: '取消',
                icon: const Icon(Icons.close),
              ),
            ],
          ),
        ),
        if (widget.initial.keyword.trim().isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 2),
            child: Text(
              '关键词“${_ellipsize(widget.initial.keyword.trim(), 12)}”',
              key: const ValueKey('transaction-filter-keyword-context'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: theme.textTheme.bodySmall?.copyWith(
                color: colorScheme.onSurfaceVariant,
              ),
            ),
          ),
        Flexible(
          child: SingleChildScrollView(
            key: const ValueKey('transaction-filter-sheet-scroll'),
            padding: const EdgeInsets.fromLTRB(16, 2, 16, 6),
            keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    _TypeChip(
                      key: const ValueKey('transaction-filter-type-all'),
                      label: '全部',
                      selected: _type == null,
                      onSelected: _statistics
                          ? null
                          : () => setState(() => _type = null),
                    ),
                    for (final type in TransactionType.values)
                      _TypeChip(
                        key: ValueKey('transaction-filter-type-${type.value}'),
                        label: type.label,
                        selected: _type == type,
                        onSelected:
                            _statistics && type == TransactionType.transfer
                            ? null
                            : () => setState(() => _type = type),
                      ),
                  ],
                ),
                const SizedBox(height: 6),
                _GroupCard(
                  children: [
                    _FilterTile(
                      key: const ValueKey('transaction-filter-account'),
                      icon: Icons.account_balance_wallet_outlined,
                      label: '账户',
                      value: _accountLabel(accounts),
                      onTap: _pickAccount,
                    ),
                    const _GroupDivider(),
                    _FilterTile(
                      key: const ValueKey('transaction-filter-category'),
                      icon: Icons.category_outlined,
                      label: '分类',
                      value: _uncategorized
                          ? '未分类'
                          : _categoryLabel(
                              catalog?.categories ?? const <Category>[],
                            ),
                      onTap: _pickCategory,
                      onClear: _uncategorized || _categoryId != null
                          ? () => setState(() {
                              _categoryId = null;
                              _uncategorized = false;
                            })
                          : null,
                      clearTooltip: '清除分类',
                      clearKey: const ValueKey(
                        'transaction-filter-clear-category',
                      ),
                    ),
                    const _GroupDivider(),
                    _FilterTile(
                      key: const ValueKey('transaction-filter-member'),
                      icon: Icons.person_outline,
                      label: '成员',
                      value: _unassignedMember ? '未归属' : _memberLabel(members),
                      onTap: _pickMember,
                      onClear: _unassignedMember || _memberId != null
                          ? () => setState(() {
                              _memberId = null;
                              _unassignedMember = false;
                            })
                          : null,
                      clearTooltip: '清除成员',
                      clearKey: const ValueKey(
                        'transaction-filter-clear-member',
                      ),
                    ),
                    const _GroupDivider(),
                    _FilterTile(
                      key: const ValueKey('transaction-filter-tag'),
                      icon: Icons.label_outline,
                      label: '标签',
                      value: _tagName ?? '全部标签',
                      onTap: _pickTag,
                      onClear: _tagName == null
                          ? null
                          : () => setState(() => _tagName = null),
                      clearTooltip: '清除标签',
                      clearKey: const ValueKey('transaction-filter-clear-tag'),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                _SectionHeader(
                  icon: Icons.calendar_month_outlined,
                  label: '日期',
                  trailing: _ThisMonthChip(
                    selected: _isThisMonthRange(),
                    onSelected: _toggleThisMonth,
                  ),
                ),
                const SizedBox(height: 6),
                _GroupCard(
                  children: [
                    _FilterTile(
                      key: const ValueKey('transaction-filter-start-date'),
                      icon: Icons.first_page_rounded,
                      label: '开始',
                      value: _dateLabel(_startDate),
                      onTap: _pickStartDate,
                      onClear: _startDate == null
                          ? null
                          : () => setState(() {
                              _startDate = null;
                              _dateError = null;
                            }),
                      clearTooltip: '清除开始日期',
                      clearKey: const ValueKey(
                        'transaction-filter-clear-start-date',
                      ),
                    ),
                    const _GroupDivider(),
                    _FilterTile(
                      key: const ValueKey('transaction-filter-end-date'),
                      icon: Icons.last_page_rounded,
                      label: '结束',
                      value: _dateLabel(_endDate),
                      onTap: _pickEndDate,
                      onClear: _endDate == null
                          ? null
                          : () => setState(() {
                              _endDate = null;
                              _dateError = null;
                            }),
                      clearTooltip: '清除结束日期',
                      clearKey: const ValueKey(
                        'transaction-filter-clear-end-date',
                      ),
                    ),
                  ],
                ),
                if (_dateError != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 6, left: 4),
                    child: Text(
                      _dateError!,
                      key: const ValueKey('transaction-filter-date-error'),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: colorScheme.error,
                      ),
                    ),
                  ),
                const SizedBox(height: 12),
                const _SectionHeader(
                  icon: Icons.payments_outlined,
                  label: '金额',
                ),
                const SizedBox(height: 6),
                _AmountRangeFields(
                  minController: _minAmountController,
                  maxController: _maxAmountController,
                  minError: _minAmountError,
                  maxError: _maxAmountError,
                  onMinChanged: (_) {
                    if (_minAmountError != null) {
                      setState(() => _minAmountError = null);
                    }
                  },
                  onMaxChanged: (_) {
                    if (_maxAmountError != null) {
                      setState(() => _maxAmountError = null);
                    }
                  },
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    _TypeChip(
                      key: const ValueKey('transaction-filter-scope-ledger'),
                      label: '全部流水',
                      selected: !_statistics,
                      onSelected: () => _setStatistics(false),
                    ),
                    _TypeChip(
                      key: const ValueKey(
                        'transaction-filter-scope-statistics',
                      ),
                      label: '统计口径',
                      selected: _statistics,
                      onSelected: () => _setStatistics(true),
                    ),
                  ],
                ),
                if (!_statistics)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: SwitchListTile.adaptive(
                      key: const ValueKey('transaction-filter-include-system'),
                      value: _includeSystem,
                      onChanged: (value) =>
                          setState(() => _includeSystem = value),
                      contentPadding: EdgeInsets.zero,
                      dense: true,
                      title: const Text('含系统流水'),
                    ),
                  ),
              ],
            ),
          ),
        ),
        Divider(height: 1, color: colorScheme.outlineVariant),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
            child: Row(
              children: [
                TextButton(
                  key: const ValueKey('transaction-filter-reset'),
                  onPressed: _reset,
                  child: const Text('重置'),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: FilledButton(
                    key: const ValueKey('transaction-filter-apply'),
                    onPressed: _apply,
                    style: FilledButton.styleFrom(
                      minimumSize: const Size.fromHeight(48),
                    ),
                    child: const Text('应用'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  String _accountLabel(List<Account> accounts) {
    if (_accountId == null) return '不限账户';
    for (final account in accounts) {
      if (account.id == _accountId) return account.name;
    }
    return '指定账户';
  }

  String _categoryLabel(List<Category> categories) {
    if (_categoryId == null) return '全部分类';
    for (final category in categories) {
      if (category.id == _categoryId) return category.name;
    }
    return '指定分类';
  }

  String _memberLabel(List<FamilyMember> members) {
    if (_memberId == null) return '全部成员';
    for (final member in members) {
      if (member.id == _memberId) return member.name;
    }
    return '指定成员';
  }

  Future<void> _pickAccount() async {
    final choice = await _openPicker(
      field: _FilterField.account,
      selected: _accountId,
      selectedNone: false,
    );
    if (choice == null) return;
    setState(() => _accountId = choice.value);
  }

  Future<void> _pickCategory() async {
    final choice = await _openPicker(
      field: _FilterField.category,
      selected: _categoryId,
      selectedNone: _uncategorized,
    );
    if (choice == null) return;
    setState(() {
      _uncategorized = choice.isNone;
      _categoryId = choice.isNone ? null : choice.value;
    });
  }

  Future<void> _pickMember() async {
    final choice = await _openPicker(
      field: _FilterField.member,
      selected: _memberId,
      selectedNone: _unassignedMember,
    );
    if (choice == null) return;
    setState(() {
      _unassignedMember = choice.isNone;
      _memberId = choice.isNone ? null : choice.value;
    });
  }

  Future<void> _pickTag() async {
    final choice = await _openPicker(
      field: _FilterField.tag,
      selected: _tagName,
      selectedNone: false,
    );
    if (choice == null) return;
    setState(() => _tagName = choice.value);
  }

  Future<_FilterChoice?> _openPicker({
    required _FilterField field,
    required String? selected,
    required bool selectedNone,
  }) {
    FocusScope.of(context).unfocus();
    return showModalBottomSheet<_FilterChoice>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      constraints: const BoxConstraints(maxWidth: 640),
      backgroundColor: Theme.of(context).colorScheme.surfaceContainerLow,
      clipBehavior: Clip.antiAlias,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      sheetAnimationStyle: const AnimationStyle(
        duration: Duration(milliseconds: 160),
        reverseDuration: Duration(milliseconds: 120),
      ),
      builder: (_) => _SheetSize(
        maxHeightFactor: 0.74,
        child: _FilterOptionSheet(
          field: field,
          selected: selected,
          selectedNone: selectedNone,
        ),
      ),
    );
  }

  Future<void> _pickStartDate() async {
    final minDate = DateTime(1900);
    final maxDate = DateTime(2100, 12, 31);
    final lastDate = _endDate != null && !_endDate!.isBefore(minDate)
        ? _endDate!
        : maxDate;
    var initialDate = _startDate ?? lastDate;
    if (initialDate.isBefore(minDate)) initialDate = minDate;
    if (initialDate.isAfter(lastDate)) initialDate = lastDate;
    FocusScope.of(context).unfocus();
    final picked = await showDatePicker(
      context: context,
      initialDate: initialDate,
      firstDate: minDate,
      lastDate: lastDate,
    );
    if (picked == null || !mounted) return;
    setState(() {
      _startDate = _dateOnly(picked);
      _dateError = null;
    });
  }

  Future<void> _pickEndDate() async {
    final minDate = DateTime(1900);
    final maxDate = DateTime(2100, 12, 31);
    final firstDate = _startDate != null && !_startDate!.isAfter(maxDate)
        ? _startDate!
        : minDate;
    var initialDate = _endDate ?? firstDate;
    if (initialDate.isBefore(firstDate)) initialDate = firstDate;
    if (initialDate.isAfter(maxDate)) initialDate = maxDate;
    FocusScope.of(context).unfocus();
    final picked = await showDatePicker(
      context: context,
      initialDate: initialDate,
      firstDate: firstDate,
      lastDate: maxDate,
    );
    if (picked == null || !mounted) return;
    setState(() {
      _endDate = _dateOnly(picked);
      _dateError = null;
    });
  }

  void _setStatistics(bool statistics) {
    setState(() {
      _statistics = statistics;
      if (statistics) {
        _includeSystem = false;
        if (_type != TransactionType.income &&
            _type != TransactionType.expense) {
          _type = TransactionType.expense;
        }
      }
    });
  }

  bool _isThisMonthRange() {
    final now = DateTime.now();
    final first = DateTime(now.year, now.month);
    final last = DateTime(now.year, now.month + 1, 0);
    return _startDate == first && _endDate == last;
  }

  void _toggleThisMonth() {
    final now = DateTime.now();
    final first = DateTime(now.year, now.month);
    final last = DateTime(now.year, now.month + 1, 0);
    setState(() {
      if (_isThisMonthRange()) {
        _startDate = null;
        _endDate = null;
        _dateError = null;
        return;
      }
      _startDate = first;
      _endDate = last;
      _dateError = null;
    });
  }

  void _reset() {
    setState(() {
      _type = _statistics
          ? _type == TransactionType.income
                ? TransactionType.income
                : TransactionType.expense
          : null;
      _accountId = null;
      _categoryId = null;
      _memberId = null;
      _tagName = null;
      _startDate = null;
      _endDate = null;
      _unassignedMember = false;
      _uncategorized = false;
      _includeSystem = false;
      _minAmountController.clear();
      _maxAmountController.clear();
      _minAmountError = null;
      _maxAmountError = null;
      _dateError = null;
    });
  }

  void _apply() {
    final minCents = _parseAmountCents(_minAmountController.text);
    final maxCents = _parseAmountCents(_maxAmountController.text);
    String? minError;
    String? maxError;
    // 后端只处理大于零的上限，不能把 0 元误报为已生效的限制。
    if (maxCents == 0) {
      maxError = '最高金额须大于零';
    } else if (minCents != null && maxCents != null && minCents > maxCents) {
      minError = '不能高于最高金额';
      maxError = '不能低于最低金额';
    }
    final invalidDateRange =
        _startDate != null &&
        _endDate != null &&
        _startDate!.isAfter(_endDate!);
    if (minError != null || maxError != null || invalidDateRange) {
      setState(() {
        _minAmountError = minError;
        _maxAmountError = maxError;
        _dateError = invalidDateRange ? '开始日期不能晚于结束日期' : null;
      });
      return;
    }

    FocusScope.of(context).unfocus();
    final type = _normalizeType(_type, statistics: _statistics);
    final filters = TransactionFilters(
      keyword: widget.initial.keyword,
      type: type,
      accountId: _accountId,
      categoryId: _uncategorized ? null : _categoryId,
      memberId: _unassignedMember ? null : _memberId,
      tagName: _tagName,
      startDate: _startDate,
      endDate: _endDate,
      minAmount: minCents == null || minCents == 0 ? null : minCents / 100,
      maxAmount: maxCents == null ? null : maxCents / 100,
      statistics: _statistics,
      unassignedMember: _unassignedMember,
      uncategorized: _uncategorized,
      includeSystem: _statistics ? false : _includeSystem,
    );
    Navigator.of(context).pop(filters);
  }
}

/// 选项面板使用的筛选字段类型。
enum _FilterField { account, category, member, tag }

class _FilterChoice {
  const _FilterChoice({
    this.value,
    required this.label,
    this.detail,
    this.icon,
    this.color,
    this.isNone = false,
  });

  /// `null` 表示「全部」。
  final String? value;
  final String label;
  final String? detail;
  final String? icon;
  final Color? color;
  final bool isNone;

  bool get isAll => value == null && !isNone;
}

class _FilterOptionSheet extends ConsumerStatefulWidget {
  const _FilterOptionSheet({
    required this.field,
    required this.selected,
    required this.selectedNone,
  });

  final _FilterField field;
  final String? selected;
  final bool selectedNone;

  @override
  ConsumerState<_FilterOptionSheet> createState() => _FilterOptionSheetState();
}

class _FilterOptionSheetState extends ConsumerState<_FilterOptionSheet> {
  var _query = '';

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final state = _buildState();
    final choices = <_FilterChoice>[...state.choices];
    if (widget.selected != null &&
        !widget.selectedNone &&
        !choices.any((choice) => choice.value == widget.selected)) {
      choices.insert(
        1,
        _FilterChoice(
          value: widget.selected,
          label: widget.field == _FilterField.tag ? widget.selected! : '原筛选',
          detail: '不在当前列表中',
        ),
      );
    }
    final query = _query.trim().toLowerCase();
    final visible = query.isEmpty
        ? choices
        : choices
              .where(
                (choice) =>
                    choice.isAll || choice.label.toLowerCase().contains(query),
              )
              .toList();

    return Column(
      key: const ValueKey('transaction-filter-option-sheet'),
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 14, 8, 4),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  switch (widget.field) {
                    _FilterField.account => '选择账户',
                    _FilterField.category => '选择分类',
                    _FilterField.member => '选择成员',
                    _FilterField.tag => '选择标签',
                  },
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              IconButton(
                key: const ValueKey('transaction-filter-option-close'),
                onPressed: () => Navigator.of(context).pop(),
                tooltip: '关闭',
                icon: const Icon(Icons.close),
              ),
            ],
          ),
        ),
        if (state.loading)
          const Padding(
            padding: EdgeInsets.symmetric(horizontal: 20),
            child: LinearProgressIndicator(minHeight: 2),
          ),
        if (state.failed)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 12, 4),
            child: Row(
              children: [
                Icon(Icons.error_outline, size: 18, color: colorScheme.error),
                const SizedBox(width: 8),
                const Expanded(child: Text('加载失败')),
                TextButton(
                  key: const ValueKey('transaction-filter-option-retry'),
                  onPressed: state.onRetry,
                  child: const Text('重试'),
                ),
              ],
            ),
          ),
        if (choices.length > 8)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
            child: TextField(
              key: const ValueKey('transaction-filter-option-search'),
              onChanged: (value) => setState(() => _query = value),
              decoration: const InputDecoration(
                hintText: '搜索',
                prefixIcon: Icon(Icons.search, size: 20),
                isDense: true,
                border: OutlineInputBorder(),
              ),
            ),
          ),
        Flexible(
          child: visible.isEmpty
              ? const Padding(
                  padding: EdgeInsets.all(32),
                  child: Center(child: Text('暂无选项')),
                )
              : ListView.builder(
                  key: const ValueKey('transaction-filter-option-list'),
                  shrinkWrap: true,
                  padding: const EdgeInsets.only(bottom: 12),
                  itemCount: visible.length,
                  itemBuilder: (context, index) {
                    final choice = visible[index];
                    final selected = _isSelected(choice);
                    return ListTile(
                      key: ValueKey(
                        'transaction-filter-option-${choice.isAll
                            ? 'all'
                            : choice.isNone
                            ? 'none'
                            : choice.value}',
                      ),
                      leading: _ChoiceIcon(field: widget.field, choice: choice),
                      title: Text(choice.label),
                      subtitle: choice.detail == null
                          ? null
                          : Text(choice.detail!),
                      trailing: selected
                          ? Icon(Icons.check, color: colorScheme.primary)
                          : null,
                      selected: selected,
                      onTap: () => Navigator.of(context).pop(choice),
                    );
                  },
                ),
        ),
        SafeArea(top: false, child: const SizedBox(height: 4)),
      ],
    );
  }

  bool _isSelected(_FilterChoice choice) {
    if (choice.isNone) return widget.selectedNone;
    if (choice.isAll) return widget.selected == null && !widget.selectedNone;
    return choice.value == widget.selected;
  }

  _OptionState _buildState() {
    switch (widget.field) {
      case _FilterField.account:
        final async = ref.watch(accountListControllerProvider);
        final accounts = async.value?.accounts ?? const <Account>[];
        return _OptionState(
          choices: [
            const _FilterChoice(label: '不限账户'),
            for (final account in accounts)
              _FilterChoice(
                value: account.id,
                label: account.name,
                detail: account.isArchived ? '已归档' : null,
                icon: account.icon,
                color: _colorFromHex(account.color),
              ),
          ],
          loading: async.isLoading && accounts.isEmpty,
          failed: async.hasError && accounts.isEmpty,
          onRetry: () =>
              ref.read(accountListControllerProvider.notifier).load(),
        );
      case _FilterField.category:
        final async = ref.watch(_filterCatalogProvider);
        final catalog = async.value;
        return _OptionState(
          choices: [
            const _FilterChoice(label: '全部分类'),
            const _FilterChoice(label: '未分类', isNone: true),
            for (final category in catalog?.categories ?? const <Category>[])
              _FilterChoice(
                value: category.id,
                label: category.name,
                detail: category.type == CategoryType.income ? '收入' : '支出',
                icon: category.icon,
                color: _colorFromHex(category.color),
              ),
          ],
          loading: async.isLoading && catalog == null,
          failed:
              (async.hasError && catalog == null) ||
              (catalog?.categoryFailed ?? false),
          onRetry: () => ref.invalidate(_categoryOptionsProvider),
        );
      case _FilterField.member:
        final async = ref.watch(familyMembersProvider);
        final members = async.value ?? const <FamilyMember>[];
        return _OptionState(
          choices: [
            const _FilterChoice(label: '全部成员'),
            const _FilterChoice(label: '未归属', isNone: true),
            for (final member in members)
              _FilterChoice(
                value: member.id,
                label: member.name,
                detail: member.isEnabled ? null : '已停用',
                color: _colorFromHex(member.color),
              ),
          ],
          loading: async.isLoading && members.isEmpty,
          failed: async.hasError && members.isEmpty,
          onRetry: () => ref.invalidate(familyMembersProvider),
        );
      case _FilterField.tag:
        final async = ref.watch(_filterCatalogProvider);
        final catalog = async.value;
        return _OptionState(
          choices: [
            const _FilterChoice(label: '全部标签'),
            for (final tag in catalog?.tags ?? const <TagItem>[])
              _FilterChoice(
                value: tag.name,
                label: tag.name,
                icon: tag.icon,
                color: _colorFromHex(tag.color),
              ),
          ],
          loading: async.isLoading && catalog == null,
          failed:
              (async.hasError && catalog == null) ||
              (catalog?.tagFailed ?? false),
          onRetry: () => ref.invalidate(_filterCatalogProvider),
        );
    }
  }
}

class _OptionState {
  const _OptionState({
    required this.choices,
    required this.loading,
    required this.failed,
    required this.onRetry,
  });

  final List<_FilterChoice> choices;
  final bool loading;
  final bool failed;
  final VoidCallback onRetry;
}

class _ChoiceIcon extends StatelessWidget {
  const _ChoiceIcon({required this.field, required this.choice});

  final _FilterField field;
  final _FilterChoice choice;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    if (choice.isNone) {
      return Icon(
        Icons.help_outline_rounded,
        color: colorScheme.onSurfaceVariant,
      );
    }
    switch (field) {
      case _FilterField.member:
        return Icon(
          Icons.person_outline,
          color: choice.color ?? colorScheme.onSurfaceVariant,
        );
      case _FilterField.account:
        return LedgerIcon(
          icon: choice.icon ?? '',
          fallback: Icons.account_balance_wallet_outlined,
          color: choice.color ?? colorScheme.onSurfaceVariant,
        );
      case _FilterField.category:
        return LedgerIcon(
          icon: choice.icon ?? '',
          fallback: choice.isAll
              ? Icons.category_outlined
              : ledgerCategoryFallbackIcon(
                  choice.icon ?? '',
                  categoryName: choice.label,
                ),
          color: choice.color ?? colorScheme.onSurfaceVariant,
        );
      case _FilterField.tag:
        return LedgerIcon(
          icon: choice.icon ?? '',
          fallback: Icons.label_outline,
          color: choice.color ?? colorScheme.onSurfaceVariant,
        );
    }
  }
}

class _TypeChip extends StatelessWidget {
  const _TypeChip({
    required super.key,
    required this.label,
    required this.selected,
    required this.onSelected,
  });

  final String label;
  final bool selected;
  final VoidCallback? onSelected;

  @override
  Widget build(BuildContext context) {
    return FilterChip(
      label: Text(label),
      selected: selected,
      onSelected: onSelected == null ? null : (_) => onSelected!(),
      showCheckmark: false,
    );
  }
}

/// 金额上下限：常规窄屏同一行，屏幕更窄或字号更大时改为上下两行。
class _AmountRangeFields extends StatelessWidget {
  const _AmountRangeFields({
    required this.minController,
    required this.maxController,
    required this.minError,
    required this.maxError,
    required this.onMinChanged,
    required this.onMaxChanged,
  });

  final TextEditingController minController;
  final TextEditingController maxController;
  final String? minError;
  final String? maxError;
  final ValueChanged<String> onMinChanged;
  final ValueChanged<String> onMaxChanged;

  /// 单个金额输入框在常规字号下的可读下限。
  static const _fieldMinWidth = 132.0;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final textScale = MediaQuery.textScalerOf(context).scale(16) / 16;
        final stacked =
            constraints.maxWidth < _fieldMinWidth * 2 * textScale + 10;
        Widget field({
          required Key key,
          required TextEditingController controller,
          required String label,
          required String? errorText,
          required TextInputAction action,
          required ValueChanged<String> onChanged,
        }) {
          return TextField(
            key: key,
            controller: controller,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            textInputAction: action,
            inputFormatters: const [_AmountInputFormatter()],
            decoration: _amountInputDecoration(
              label: label,
              errorText: errorText,
            ),
            onChanged: onChanged,
          );
        }

        final minField = field(
          key: const ValueKey('transaction-filter-min-amount'),
          controller: minController,
          label: '最低金额',
          errorText: minError,
          action: TextInputAction.next,
          onChanged: onMinChanged,
        );
        final maxField = field(
          key: const ValueKey('transaction-filter-max-amount'),
          controller: maxController,
          label: '最高金额',
          errorText: maxError,
          action: TextInputAction.done,
          onChanged: onMaxChanged,
        );
        if (stacked) {
          return Column(
            key: const ValueKey('transaction-filter-amount-stacked'),
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [minField, const SizedBox(height: 10), maxField],
          );
        }
        return Row(
          key: const ValueKey('transaction-filter-amount-inline'),
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(child: minField),
            const SizedBox(width: 10),
            Expanded(child: maxField),
          ],
        );
      },
    );
  }
}

InputDecoration _amountInputDecoration({
  required String label,
  String? errorText,
}) {
  return InputDecoration(
    labelText: label,
    errorText: errorText,
    isDense: true,
    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
  );
}

class _ThisMonthChip extends StatelessWidget {
  const _ThisMonthChip({required this.selected, required this.onSelected});

  final bool selected;
  final VoidCallback onSelected;

  @override
  Widget build(BuildContext context) {
    return FilterChip(
      key: const ValueKey('transaction-filter-this-month'),
      label: const Text('本月'),
      selected: selected,
      onSelected: (_) => onSelected(),
      showCheckmark: false,
      visualDensity: VisualDensity.compact,
    );
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader({
    required this.icon,
    required this.label,
    this.trailing,
  });

  final IconData icon;
  final String label;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Row(
      children: [
        Icon(icon, size: 18, color: theme.colorScheme.onSurfaceVariant),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            label,
            style: theme.textTheme.labelLarge?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ),
        ?trailing,
      ],
    );
  }
}

class _GroupCard extends StatelessWidget {
  const _GroupCard({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Theme.of(context).colorScheme.surfaceContainerHigh,
      borderRadius: BorderRadius.circular(16),
      clipBehavior: Clip.antiAlias,
      child: Column(children: children),
    );
  }
}

class _GroupDivider extends StatelessWidget {
  const _GroupDivider();

  @override
  Widget build(BuildContext context) {
    return Divider(
      height: 1,
      indent: 52,
      color: Theme.of(context).colorScheme.outlineVariant
          .withValues(alpha: 0.5),
    );
  }
}

class _FilterTile extends StatelessWidget {
  const _FilterTile({
    required super.key,
    required this.icon,
    required this.label,
    required this.value,
    required this.onTap,
    this.onClear,
    this.clearTooltip,
    this.clearKey,
  });

  final IconData icon;
  final String label;
  final String value;
  final VoidCallback onTap;
  final VoidCallback? onClear;
  final String? clearTooltip;
  final Key? clearKey;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Container(
        constraints: const BoxConstraints(minHeight: 44),
        padding: const EdgeInsets.fromLTRB(16, 2, 8, 2),
        child: Row(
          children: [
            Icon(icon, size: 20, color: colorScheme.onSurfaceVariant),
            const SizedBox(width: 12),
            Text(label, style: theme.textTheme.bodyMedium),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                value,
                textAlign: TextAlign.end,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: colorScheme.onSurfaceVariant,
                ),
              ),
            ),
            if (onClear != null)
              IconButton(
                key: clearKey,
                onPressed: onClear,
                tooltip: clearTooltip,
                visualDensity: VisualDensity.compact,
                iconSize: 18,
                icon: Icon(Icons.close, color: colorScheme.onSurfaceVariant),
              )
            else
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 10),
                child: Icon(
                  Icons.chevron_right,
                  size: 20,
                  color: colorScheme.onSurfaceVariant,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// 交易筛选会同时使用支出与收入分类，一次读取后随面板生命周期缓存。
@immutable
class _FilterCatalog {
  const _FilterCatalog({
    this.categories = const [],
    this.tags = const [],
    this.categoryFailed = false,
    this.tagFailed = false,
  });

  final List<Category> categories;
  final List<TagItem> tags;
  final bool categoryFailed;
  final bool tagFailed;
}

class _Guarded<T> {
  const _Guarded({this.value, this.failed = false});

  final T? value;
  final bool failed;
}

Future<_Guarded<T>> _guard<T>(Future<T> Function() run) async {
  try {
    return _Guarded<T>(value: await run());
  } catch (_) {
    return _Guarded<T>(failed: true);
  }
}

final _categoryOptionsProvider = FutureProvider.autoDispose((ref) async {
  final categoryRepository = ref.watch(categoryRepositoryProvider);
  final (expense, income) = await (
    _guard(() => categoryRepository.list(CategoryType.expense)),
    _guard(() => categoryRepository.list(CategoryType.income)),
  ).wait;
  return (
    categories: <Category>[
      ...?expense.value?.categories,
      ...?income.value?.categories,
    ],
    failed: expense.failed || income.failed,
  );
});

final _filterCatalogProvider = FutureProvider.autoDispose<_FilterCatalog>((
  ref,
) async {
  final tagRepository = ref.watch(tagRepositoryProvider);
  final (categories, tags) = await (
    ref.watch(_categoryOptionsProvider.future),
    _guard(tagRepository.list),
  ).wait;
  return _FilterCatalog(
    categories: categories.categories,
    tags: tags.value ?? const [],
    categoryFailed: categories.failed,
    tagFailed: tags.failed,
  );
});

TransactionType? _normalizeType(
  TransactionType? type, {
  required bool statistics,
}) {
  if (!statistics) return type;
  return type == TransactionType.income
      ? TransactionType.income
      : TransactionType.expense;
}

String? _emptyToNull(String? value) {
  if (value == null || value.trim().isEmpty) return null;
  return value;
}

DateTime? _dateOnly(DateTime? value) {
  if (value == null) return null;
  return DateTime(value.year, value.month, value.day);
}

String _dateLabel(DateTime? value) {
  if (value == null) return '不限';
  final month = value.month.toString().padLeft(2, '0');
  final day = value.day.toString().padLeft(2, '0');
  return '${value.year}-$month-$day';
}

String _amountInputText(double? value) {
  if (value == null) return '';
  final fixed = value.toStringAsFixed(2);
  if (fixed.endsWith('.00')) return fixed.substring(0, fixed.length - 3);
  if (fixed.endsWith('0')) return fixed.substring(0, fixed.length - 1);
  return fixed;
}

int? _parseAmountCents(String text) {
  final trimmed = text.trim();
  if (trimmed.isEmpty) return null;
  final normalized = trimmed.endsWith('.')
      ? trimmed.substring(0, trimmed.length - 1)
      : trimmed;
  final parts = normalized.split('.');
  if (parts.length > 2) return null;
  final whole = int.tryParse(parts.first.isEmpty ? '0' : parts.first);
  if (whole == null) return null;
  final fraction = parts.length == 2 ? parts[1].padRight(2, '0') : '00';
  final cents = int.tryParse(fraction.isEmpty ? '0' : fraction);
  if (cents == null) return null;
  return whole * 100 + cents;
}

String _ellipsize(String value, int maxRunes) {
  final runes = value.runes;
  if (runes.length <= maxRunes) return value;
  return '${String.fromCharCodes(runes.take(maxRunes))}…';
}

Color? _colorFromHex(String value) {
  final hex = value.replaceFirst('#', '').trim();
  if (hex.length != 6 && hex.length != 8) return null;
  final parsed = int.tryParse(hex, radix: 16);
  if (parsed == null) return null;
  return Color(hex.length == 6 ? 0xFF000000 | parsed : parsed);
}

/// 只允许非负金额，最多两位小数，避免键盘输入产生无法精确到分的值。
class _AmountInputFormatter extends TextInputFormatter {
  const _AmountInputFormatter();

  static final _pattern = RegExp(r'^(\d{1,9}([.]\d{0,2})?)?$');

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    return _pattern.hasMatch(newValue.text) ? newValue : oldValue;
  }
}
