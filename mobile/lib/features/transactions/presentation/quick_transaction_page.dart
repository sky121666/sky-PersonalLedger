import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:go_router/go_router.dart';

import '../../../core/providers/active_sources.dart';
import '../../../app/router/app_route_paths.dart';
import '../../../app/theme/app_theme.dart';
import '../../../app/theme/motion_tokens.dart';
import '../../../app/widgets/adaptive_page_container.dart';
import '../../../app/widgets/app_state_views.dart';
import '../../../app/widgets/finance_dashboard_widgets.dart';
import '../../../app/widgets/ledger_icon.dart';
import '../../../app/widgets/premium_surface.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../../attachments/data/attachment_cleanup.dart';
import '../../attachments/data/attachment_models.dart';
import '../../attachments/data/attachment_repository.dart';
import '../../attachments/presentation/attachment_picker_field.dart';
import '../../family/data/family_repository.dart';
import '../../home/data/home_repository.dart'
    show HomeSummaryQuery, homeSummaryByPeriodProvider;
import '../application/ledger_refresh.dart';
import '../application/offline_transactions.dart';
import '../application/transaction_list_controller.dart';
import '../data/transaction_models.dart';
import '../data/transaction_draft_store.dart';
import '../data/transaction_repository.dart';
import 'manual_exchange_dialog.dart';
import 'quick_transaction_identity.dart';

part 'quick_transaction_draft.dart';

@visibleForTesting
List<String> recentCategoryOrder(
  List<TransactionItem> recent, {
  TransactionType type = TransactionType.expense,
}) {
  final latest = <String, DateTime>{};
  final counts = <String, int>{};
  final first = <String, int>{};
  for (final item in recent) {
    if (item.type != type ||
        item.type == TransactionType.transfer ||
        item.isSystemSeed ||
        item.isManagedTransaction) {
      continue;
    }
    final id = item.categoryId ?? item.category?.id;
    if (id == null || id.trim().isEmpty) continue;
    if (latest[id] == null || item.transactionDate.isAfter(latest[id]!)) {
      latest[id] = item.transactionDate;
    }
    first.putIfAbsent(id, () => first.length);
    counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts.keys.toList()..sort((a, b) {
    final usage = counts[b]!.compareTo(counts[a]!);
    if (usage != 0) return usage;
    final recency = latest[b]!.compareTo(latest[a]!);
    return recency == 0 ? first[a]!.compareTo(first[b]!) : recency;
  });
}

class QuickTransactionPage extends ConsumerStatefulWidget {
  const QuickTransactionPage({
    this.editingTransaction,
    this.embedded = false,
    this.heroScope = 'default',
    this.initialType,
    this.initialCategoryId,
    super.key,
  });

  final TransactionItem? editingTransaction;
  final bool embedded;
  final String heroScope;

  /// 新建交易时预填的类型；编辑交易时忽略。
  final TransactionType? initialType;

  /// 新建交易时预填的分类 ID；仅在分类存在且类型匹配时生效。
  final String? initialCategoryId;

  @override
  ConsumerState<QuickTransactionPage> createState() =>
      _QuickTransactionPageState();
}

class _QuickTransactionPageState extends ConsumerState<QuickTransactionPage> {
  final _formKey = GlobalKey<FormState>();
  final _amountFocus = FocusNode();
  final _exchangeFocus = FocusNode();
  final _amountController = TextEditingController();
  final _remarkController = TextEditingController();
  final _customTagController = TextEditingController();

  TransactionType _type = TransactionType.expense;
  DateTime _transactionDate = DateTime.now();
  String? _accountId;
  String? _toAccountId;
  String? _categoryId;
  List<LedgerAccount> _accounts = const [];
  List<LedgerCategory> _categories = const [];
  List<LedgerTag> _tags = const [];
  List<FamilyMember> _familyMembers = const [];
  String? _memberId;
  String? _paidByMemberId;
  bool _paidByMemberChosen = false;
  List<LedgerAttachment> _attachments = const [];
  List<PendingAttachmentFile> _pendingAttachmentFiles = const [];
  List<AttachmentUploadProgress> _uploadProgress = const [];
  Set<String> _originalAttachmentPaths = const <String>{};
  String? _persistedTransactionId;
  String _persistedRevision = '';
  TransactionFormData? _persistedCoreFormData;
  TransactionItem? _persistedCoreTransaction;
  DraftFields? _savedSnapshot;
  ({String revision, String images})? _pendingAttachmentWrite;
  bool _attachmentResponseUnknown = false;
  String _persistedAttachmentImages = '[]';
  bool _attachmentRetryPending = false;
  bool _allowAttachmentRetryDismissal = false;
  bool _dismissalPromptOpen = false;
  final Set<String> _selectedTags = {};
  bool _loading = true;
  bool _detailReady = false;
  bool _revisionConflict = false;
  bool _reloadPromptOpen = false;
  bool _submitting = false;
  bool _showMoreOptions = false;
  bool _showCustomTagInput = false;
  bool _showTagList = false;
  bool _secondaryDataLoaded = false;
  bool _loadingSecondaryData = false;
  String? _errorMessage;
  String? _secondaryDataWarning;
  OfflineQueue? _offline;
  TransactionDraftStore? _draftStore;
  DraftFields? _unknownRequest;
  bool _draftReady = false;
  bool _draftFailed = false;
  bool _draftDialog = false;
  String? _lastDraft;
  bool get _checking => _unknownRequest != null;

  void _checkLedger() {
    if (mounted && !identical(_formClient, ref.read(ledgerApiClientProvider))) {
      throw const SessionChangedException();
    }
    final store = _draftStore;
    if (store == null) return;
    store.check();
  }

  void _change(VoidCallback change) {
    if (!mounted || _fieldsLocked) return;
    final files = _pendingAttachmentFiles;
    setState(change);
    _edited(filesChanged: files != _pendingAttachmentFiles);
  }

  void _markDraftFailure(bool failed) {
    if (mounted && failed != _draftFailed) {
      setState(() => _draftFailed = failed);
    }
  }

  late final ApiClient _formClient;
  final _recentCategories = <TransactionType, List<String>>{};

  // A dormant, invalidated provider can start a request on read. Only reuse
  // sources already watched by the current ledger's screens.
  List<TransactionItem> _recentSnapshot() {
    final now = DateTime.now();
    final sources = ref.read(activeSourcesProvider);
    final query = HomeSummaryQuery(
      month: '${now.year}-${now.month.toString().padLeft(2, '0')}',
    );
    final recent = <String, TransactionItem>{};
    if (sources.contains(query)) {
      final summary = ref.read(homeSummaryByPeriodProvider(query));
      if (!summary.isLoading && !summary.hasError) {
        for (final item in summary.requireValue.recentTransactions) {
          if (item.id.isNotEmpty) recent[item.id] = item;
        }
      }
    }
    final list = transactionListControllerProvider;
    if (sources.contains(TransactionListController)) {
      final state = ref.read(list);
      if (!state.hasActiveFilter && state.errorMessage == null) {
        for (final item in state.items.take(state.pageSize)) {
          if (item.id.isNotEmpty) recent[item.id] = item;
        }
      }
    }
    return recent.values.toList();
  }

  bool get _isEditing => widget.editingTransaction != null;
  bool get _isEmbedded => widget.embedded;
  bool get _fieldsLocked =>
      _checking ||
      _submitting ||
      _attachmentRetryPending ||
      _revisionConflict ||
      !_detailReady;

  /// 初始化交易表单基础数据。
  @override
  void initState() {
    super.initState();
    // 新建交易可带预填；编辑交易随后由 _applyTransaction 覆盖。
    _type = widget.initialType ?? TransactionType.expense;
    _categoryId = widget.initialCategoryId;
    _formClient = ref.read(ledgerApiClientProvider);
    if (!_isEditing) {
      final recent = _recentSnapshot();
      for (final type in [TransactionType.expense, TransactionType.income]) {
        _recentCategories[type] = recentCategoryOrder(recent, type: type);
      }
    }
    for (final controller in [
      _amountController,
      _remarkController,
      _customTagController,
    ]) {
      controller.addListener(_edited);
    }
    _initializeForm();
  }

  /// 释放交易表单资源。
  @override
  void dispose() {
    _amountFocus.dispose();
    _exchangeFocus.dispose();
    _amountController.dispose();
    _remarkController.dispose();
    _customTagController.dispose();
    super.dispose();
  }

  /// 构建新增或编辑交易表单页面。
  @override
  Widget build(BuildContext context) {
    if (!identical(_formClient, ref.watch(ledgerApiClientProvider))) {
      const message = SafeArea(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text('账本已切换，请重新打开记账页。'),
        ),
      );
      return _isEmbedded
          ? Material(child: message)
          : Scaffold(appBar: AppBar(), body: message);
    }
    final keyboard = MediaQuery.viewInsetsOf(context).bottom;
    final compact =
        _isEmbedded &&
        !_loading &&
        !_isEditing &&
        keyboard > 0 &&
        MediaQuery.sizeOf(context).height - keyboard < 420;
    final content = _loading
        ? SizedBox(
            height: _isEmbedded ? 220 : 320,
            child: _draftDialog
                ? null
                : const Center(
                    child: CircularProgressIndicator(strokeWidth: 2.6),
                  ),
          )
        : Form(
            key: _formKey,
            child: ListView(
              shrinkWrap: widget.embedded,
              physics: widget.embedded
                  ? const ClampingScrollPhysics()
                  : const AlwaysScrollableScrollPhysics(),
              padding: EdgeInsets.only(bottom: widget.embedded ? 8 : 24),
              // Keep every validator mounted even when the keyboard shrinks the viewport.
              children: [Column(children: _quickTransactionRows(compact))],
            ),
          );

    late final Widget page;
    if (widget.embedded) {
      page = Material(
        color: Theme.of(context).colorScheme.surface,
        child: Padding(
          padding: EdgeInsets.only(
            left: 16,
            right: 16,
            top: compact ? 6 : 10,
            bottom: keyboard + (compact ? 4 : 8),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              _buildSheetHandle(context),
              const SizedBox(height: 6),
              if (!compact)
                Row(
                  children: [
                    if (_isEditing) ...[
                      Hero(
                        tag: quickTransactionHeroTag(
                          widget.editingTransaction!.id,
                          scope: widget.heroScope,
                        ),
                        child: IconBadge(
                          icon: Icons.receipt_long_outlined,
                          color: Theme.of(context).colorScheme.primary,
                          size: 30,
                          iconSize: 16,
                        ),
                      ),
                      const SizedBox(width: 9),
                    ],
                    Expanded(
                      child: Text(
                        _isEditing ? '编辑交易' : '记一笔',
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w600),
                      ),
                    ),
                    if (!_isEditing) _smartEntry(),
                    _buildMoreOptionsAction(),
                  ],
                ),
              const SizedBox(height: 2),
              Flexible(child: content),
              if (!_loading) ...[
                SizedBox(height: compact ? 4 : 10),
                _buildSheetActionBar(keyboard > 0, compact),
              ],
            ],
          ),
        ),
      );
    } else {
      page = Scaffold(
        appBar: AppBar(
          title: Text(_isEditing ? '编辑交易' : '记一笔'),
          actions: [if (!_isEditing) _smartEntry(), _buildMoreOptionsAction()],
        ),
        body: AdaptivePageContainer(child: content),
        bottomNavigationBar: _loading
            ? null
            : Padding(
                padding: EdgeInsets.only(
                  bottom: MediaQuery.viewInsetsOf(context).bottom,
                ),
                child: SafeArea(
                  top: false,
                  child: Center(
                    heightFactor: 1,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 960),
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                        child: _buildSheetActionBar(keyboard > 0, false),
                      ),
                    ),
                  ),
                ),
              ),
      );
    }

    return PopScope(
      canPop:
          !_submitting &&
          (_draftStore != null && !_draftFailed ||
              !_attachmentRetryPending ||
              _allowAttachmentRetryDismissal),
      onPopInvokedWithResult: _handlePopInvoked,
      child: page,
    );
  }

  void _handlePopInvoked(bool didPop, Object? result) {
    if (didPop) {
      return;
    }
    if (_submitting) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('交易正在保存，请稍候')));
      return;
    }
    if (_attachmentRetryPending) {
      unawaited(_confirmDiscardAttachmentRetry());
    }
  }

  Future<void> _confirmDiscardAttachmentRetry() async {
    if (_dismissalPromptOpen) {
      return;
    }
    _dismissalPromptOpen = true;
    try {
      final confirmed = await showAppConfirmDialog(
        context: context,
        title: '放弃附件重试？',
        message: '交易已保存，但附件尚未处理完成。关闭后将无法从此页面继续重试附件。',
        cancelText: '继续重试',
        confirmText: '仍然关闭',
        isDanger: true,
      );
      if (!confirmed || !mounted) {
        return;
      }
      setState(() => _allowAttachmentRetryDismissal = true);
      await WidgetsBinding.instance.endOfFrame;
      if (!mounted) {
        return;
      }
      Navigator.of(context).pop();
    } finally {
      _dismissalPromptOpen = false;
    }
  }

  Widget _buildSheetHandle(BuildContext context) {
    return Center(
      child: Container(
        key: const ValueKey('transaction-sheet-handle'),
        width: 44,
        height: 5,
        decoration: BoxDecoration(
          color: Theme.of(context).colorScheme.outlineVariant,
          borderRadius: BorderRadius.circular(999),
        ),
      ),
    );
  }

  Widget _buildSheetActionBar(bool keyboardVisible, bool compact) {
    return SafeArea(
      key: const ValueKey('transaction-sheet-action-bar'),
      top: false,
      child: Row(
        children: [
          if (compact) _buildMoreOptionsAction(),
          Expanded(child: _buildSaveButton()),
          if (keyboardVisible)
            IconButton(
              tooltip: '收起键盘',
              onPressed: () => FocusScope.of(context).focusedChild?.unfocus(),
              icon: const Icon(Icons.keyboard_hide_outlined),
            ),
        ],
      ),
    );
  }

  Widget _buildMoreOptionsAction() {
    return SizedBox(
      key: const ValueKey('transaction-more-options'),
      width: 44,
      height: 44,
      child: IconButton(
        onPressed: _toggleMoreOptions,
        visualDensity: VisualDensity.standard,
        padding: EdgeInsets.zero,
        iconSize: 18,
        tooltip: _showMoreOptions ? '收起更多选项' : '更多选项',
        style: IconButton.styleFrom(
          minimumSize: const Size(44, 44),
          fixedSize: const Size(44, 44),
          tapTargetSize: MaterialTapTargetSize.padded,
        ),
        icon: Icon(
          _showMoreOptions
              ? Icons.keyboard_arrow_up_rounded
              : Icons.more_horiz_rounded,
          color: Theme.of(context).colorScheme.onSurfaceVariant,
        ),
      ),
    );
  }

  Widget _buildTagToggleButton({
    required Key key,
    required IconData icon,
    required VoidCallback? onPressed,
  }) {
    return IconButton(
      key: key,
      onPressed: onPressed,
      tooltip: '选择标签',
      padding: EdgeInsets.zero,
      iconSize: 20,
      style: IconButton.styleFrom(
        minimumSize: const Size(44, 44),
        fixedSize: const Size(44, 44),
        tapTargetSize: MaterialTapTargetSize.padded,
      ),
      icon: Icon(icon),
      color: Theme.of(context).colorScheme.primary,
    );
  }

  Widget _buildErrorSurface() {
    return Semantics(
      liveRegion: true,
      container: true,
      child: PremiumSurface(
        accentColor: Theme.of(context).colorScheme.error,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(_errorMessage!),
            if (_revisionConflict || !_detailReady)
              TextButton(
                onPressed: _submitting ? null : _reloadTransaction,
                style: TextButton.styleFrom(minimumSize: const Size(44, 44)),
                child: const Text('重新读取交易'),
              ),
          ],
        ),
      ),
    );
  }

  Future<void> _reloadTransaction() async {
    if (_submitting || _reloadPromptOpen) return;
    if (!_detailReady) {
      setState(() => _loading = true);
      await _initializeForm();
      return;
    }
    setState(() => _submitting = true);
    try {
      _checkLedger();
      final latest = await ref
          .read(transactionRepositoryProvider)
          .getById(_persistedTransactionId!);
      if (latest.id != _persistedTransactionId || latest.editVersion.isEmpty) {
        throw const FormatException('交易详情缺少版本');
      }
      if (!mounted) return;
      _reloadPromptOpen = true;
      setState(() => _submitting = false);
      final replaceDraft = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('最新交易'),
          content: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                SelectableText(
                  '金额：${latest.amount.toStringAsFixed(2)}\n'
                  '备注：${latest.remark}\n'
                  '附件：${decodeAttachmentPaths(latest.images).map((path) => LedgerAttachment.fromPath(path).filename).join('、')}',
                ),
                const SizedBox(height: 12),
                const Text(
                  '当前草稿和上传成果仍保留。选择重新编辑会放弃当前草稿及待确认请求，完整载入最新交易；不会删除已上传文件。',
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('保留草稿'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('放弃草稿并重新编辑'),
            ),
          ],
        ),
      );
      if (!mounted || replaceDraft != true) return;
      _checkLedger();
      await _draftStore?.clear();
      if (!mounted) return;
      _draftReady = false;
      setState(() {
        _unknownRequest = null;
        _customTagController.clear();
        _applyTransaction(latest);
        _persistedCoreTransaction = null;
        _savedSnapshot = null;
        _persistedCoreFormData = null;
        _pendingAttachmentWrite = null;
        _attachmentResponseUnknown = false;
        _pendingAttachmentFiles = const [];
        _uploadProgress = const [];
        _attachmentRetryPending = false;
        _allowAttachmentRetryDismissal = false;
        _revisionConflict = false;
        _errorMessage = null;
      });
      _startDraft();
    } catch (_) {
      if (mounted) {
        setState(() => _errorMessage = '重新读取交易失败，草稿和已上传附件保持不变。');
      }
    } finally {
      _reloadPromptOpen = false;
      if (mounted) setState(() => _submitting = false);
    }
  }

  List<Widget> _quickTransactionRows(bool compact) {
    return [
      if (_draftFailed) const Text('本机草稿未能安全保存，请保留此页面并重试。'),
      if (_checking) const Text('上次提交结果未知，请先核对，勿重复记账。'),
      if (_errorMessage != null) ...[
        _buildErrorSurface(),
        const SizedBox(height: 12),
      ],
      _lockFields(_buildPrimaryAmountSection(compact)),
      SizedBox(height: compact ? 4 : 8),
      _lockFields(_buildRequiredPickersSection(compact)),
      const SizedBox(height: 8),
      _lockFields(_buildOptionalFieldsSection()),
    ];
  }

  Widget _lockFields(Widget child) => AbsorbPointer(
    absorbing: _fieldsLocked,
    child: ExcludeFocus(excluding: _fieldsLocked, child: child),
  );

  bool get _canExchange =>
      !_isEditing &&
      _persistedTransactionId == null &&
      _type != TransactionType.transfer &&
      !_fieldsLocked;

  Future<void> _openExchange() async {
    if (!_canExchange) return;
    final store = _draftStore;
    final remark = _remarkController.text;
    final amount = _amountController.text;
    _exchangeFocus.requestFocus();
    final result = await showDialog<ExchangeValue>(
      context: context,
      animationStyle: MediaQuery.disableAnimationsOf(context)
          ? AnimationStyle.noAnimation
          : null,
      builder: (_) => ManualExchangeDialog(remark: remark),
    );
    if (!mounted ||
        result == null ||
        !_canExchange ||
        store != _draftStore ||
        remark != _remarkController.text ||
        amount != _amountController.text) {
      return;
    }
    try {
      _checkLedger();
    } on SessionChangedException {
      setState(() => _errorMessage = '账本已切换，请重新打开记账页。');
      return;
    }
    // Save the pair as a single draft snapshot.
    _amountController.removeListener(_edited);
    try {
      _amountController.text = result.amount;
      _remarkController.text = result.remark;
    } finally {
      _amountController.addListener(_edited);
      _edited();
    }
  }

  Widget _buildPrimaryAmountSection(bool compact) {
    final colorScheme = Theme.of(context).colorScheme;
    final accent = _typeColor(context, _type);
    return Container(
      key: const ValueKey('transaction-amount-panel'),
      padding: compact
          ? const EdgeInsets.all(4)
          : const EdgeInsets.fromLTRB(4, 8, 4, 12),
      decoration: BoxDecoration(
        color: Color.alphaBlend(
          accent.withValues(alpha: .06),
          colorScheme.surface,
        ),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          TextFormField(
            key: const ValueKey('transaction-amount'),
            controller: _amountController,
            readOnly: _fieldsLocked,
            cursorColor: accent,
            focusNode: _amountFocus,
            textInputAction: TextInputAction.done,
            decoration: InputDecoration(
              labelText: '金额',
              suffixIcon: _canExchange
                  ? IconButton(
                      tooltip: '外币折算',
                      focusNode: _exchangeFocus,
                      onPressed: _openExchange,
                      icon: const Icon(Icons.currency_exchange, size: 20),
                    )
                  : null,
              floatingLabelStyle: TextStyle(
                color: accent,
                fontWeight: FontWeight.w600,
              ),
              hintText: '0.00',
              hintStyle: Theme.of(context).textTheme.displaySmall?.copyWith(
                color: accent.withValues(alpha: .78),
                fontWeight: FontWeight.w600,
              ),
              floatingLabelBehavior: FloatingLabelBehavior.always,
              prefixText: switch (_type) {
                TransactionType.expense => '−¥ ',
                TransactionType.income => '+¥ ',
                TransactionType.transfer => '¥ ',
              },
              prefixStyle: Theme.of(context).textTheme.headlineMedium
                  ?.copyWith(color: accent, fontWeight: FontWeight.w500),
              filled: false,
              border: InputBorder.none,
              enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
              contentPadding: const EdgeInsets.symmetric(horizontal: 10),
            ),
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            style: Theme.of(context).textTheme.displaySmall?.copyWith(
              color: accent,
              fontWeight: FontWeight.w700,
              letterSpacing: -0.8,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
            validator: _validateAmount,
          ),
          SizedBox(height: compact ? 4 : 10),
          _TransactionTypeSelector(
            selectedType: _type,
            onSelected: (type) {
              if (_type == type) return;
              _change(() {
                _type = type;
                _categoryId = null;
                _toAccountId = null;
              });
            },
          ),
        ],
      ),
    );
  }

  Widget _buildRequiredPickersSection(bool compact) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      key: const ValueKey('transaction-required-fields'),
      padding: EdgeInsets.fromLTRB(12, compact ? 0 : 10, 12, 10),
      decoration: BoxDecoration(
        color: colorScheme.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        children: [
          if (_type != TransactionType.transfer) ...[
            _buildCategoryPicker(),
            const Divider(height: 8),
          ],
          _buildAccountPicker(),
          if (_type == TransactionType.transfer) ...[
            const Divider(height: 8),
            _buildToAccountPicker(),
          ],
          const Divider(height: 12),
          _buildDateTimePicker(),
        ],
      ),
    );
  }

  Widget _buildOptionalFieldsSection() {
    final fields = _showMoreOptions
        ? Padding(
            key: const ValueKey('transaction-expanded-fields'),
            padding: const EdgeInsets.only(top: 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_loadingSecondaryData) ...[
                  const SizedBox(
                    height: 44,
                    child: Center(
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  ),
                  const SizedBox(height: 8),
                ],
                if (_secondaryDataWarning != null) ...[
                  _buildSecondaryDataWarning(),
                  const SizedBox(height: 8),
                ],
                if (_familyMembers.isNotEmpty) ...[
                  _buildMemberPicker(),
                  const SizedBox(height: 12),
                  _buildMemberPicker(payer: true),
                  const SizedBox(height: 8),
                ],
                TextFormField(
                  key: const ValueKey('transaction-remark'),
                  controller: _remarkController,
                  readOnly: _fieldsLocked,
                  decoration: _fieldDecoration(
                    labelText: '备注',
                    icon: Icons.notes_outlined,
                  ),
                  maxLines: 2,
                ),
                const SizedBox(height: 8),
                _buildTagPicker(),
                const SizedBox(height: 8),
                AttachmentPickerField(
                  attachments: _attachments,
                  pendingFiles: _pendingAttachmentFiles,
                  uploadProgress: _uploadProgress,
                  enabled: !_fieldsLocked,
                  onAttachmentsChanged: (attachments) {
                    _change(() => _attachments = attachments);
                  },
                  onPendingFilesChanged: (files) {
                    _change(() => _pendingAttachmentFiles = files);
                  },
                ),
              ],
            ),
          )
        : const SizedBox.shrink(key: ValueKey('transaction-collapsed-fields'));
    if (MediaQuery.disableAnimationsOf(context)) return fields;
    return AnimatedSize(
      duration: MotionTokens.medium,
      curve: MotionTokens.curveStandard,
      alignment: Alignment.topCenter,
      child: fields,
    );
  }

  Widget _buildSaveButton() {
    final colors = Theme.of(context).colorScheme;
    final busy = _submitting && !_draftDialog;
    return FilledButton(
      key: const ValueKey('transaction-save'),
      onPressed: _submitting || !_detailReady || _revisionConflict
          ? null
          : _submit,
      style:
          FilledButton.styleFrom(
            minimumSize: const Size.fromHeight(50),
            disabledBackgroundColor: busy ? colors.primaryContainer : null,
            disabledForegroundColor: busy ? colors.onPrimaryContainer : null,
            animationDuration: MediaQuery.disableAnimationsOf(context)
                ? Duration.zero
                : MotionTokens.instant,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
            ),
          ).copyWith(
            overlayColor: WidgetStateProperty.resolveWith(
              (states) => states.contains(WidgetState.pressed)
                  ? colors.onPrimary.withValues(alpha: .22)
                  : null,
            ),
          ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          if (busy)
            SizedBox.square(
              dimension: 22,
              child: MediaQuery.disableAnimationsOf(context)
                  ? const Icon(Icons.hourglass_top_rounded)
                  : CircularProgressIndicator(
                      strokeWidth: 2,
                      color: colors.onPrimaryContainer,
                    ),
            )
          else
            Icon(
              _attachmentRetryPending
                  ? Icons.refresh_outlined
                  : _isEditing
                  ? Icons.save_outlined
                  : Icons.check,
            ),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              busy
                  ? '保存中…'
                  : _attachmentRetryPending
                  ? '重试附件'
                  : _checking
                  ? '核对上次提交'
                  : _isEditing
                  ? '保存修改'
                  : '保存记录',
            ),
          ),
        ],
      ),
    );
  }

  InputDecoration _fieldDecoration({
    required String labelText,
    required IconData icon,
  }) {
    final inputTheme = Theme.of(context).inputDecorationTheme;
    return InputDecoration(
      labelText: labelText,
      floatingLabelBehavior: FloatingLabelBehavior.always,
      labelStyle: inputTheme.labelStyle,
      filled: true,
      fillColor: inputTheme.fillColor,
      prefixIcon: Icon(icon, size: 20),
      contentPadding: inputTheme.contentPadding,
      border: inputTheme.border,
      enabledBorder: inputTheme.enabledBorder,
      disabledBorder: inputTheme.disabledBorder,
      focusedBorder: inputTheme.focusedBorder,
      errorBorder: inputTheme.errorBorder,
      focusedErrorBorder: inputTheme.focusedErrorBorder,
    );
  }

  Widget _picker({
    required String label,
    required IconData icon,
    required String? value,
    required Map<String, String> choices,
    required ValueChanged<String?> onChanged,
    FormFieldValidator<String>? validator,
    String? hint,
    bool hasTrailingAction = false,
  }) {
    final theme = Theme.of(context);
    final inline = _inlinePickerLabels;
    return DropdownButtonFormField<String>(
      key: ValueKey((label, value)),
      initialValue: value,
      isExpanded: true,
      itemHeight: null,
      menuMaxHeight: 360,
      borderRadius: BorderRadius.circular(12),
      dropdownColor: Theme.of(context).colorScheme.surface,
      // A hidden dropdown icon still reserves its full width by default.
      iconSize: inline && hasTrailingAction ? 0 : 24,
      icon: inline && hasTrailingAction
          ? const SizedBox.shrink()
          : SizedBox(
              width: inline ? 44 : 22,
              child: Icon(
                Icons.keyboard_arrow_down_rounded,
                size: 20,
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
      decoration: InputDecoration(
        labelText: inline ? null : label,
        floatingLabelBehavior: FloatingLabelBehavior.always,
        prefixIcon: inline ? _pickerLabel(icon, label) : Icon(icon, size: 20),
        filled: false,
        border: InputBorder.none,
        enabledBorder: InputBorder.none,
        focusedBorder: InputBorder.none,
        contentPadding: EdgeInsets.symmetric(
          horizontal: inline ? 0 : 8,
          vertical: 10,
        ),
      ),
      hint: hint == null
          ? null
          : Align(
              alignment: inline ? Alignment.centerRight : Alignment.centerLeft,
              child: Text(hint, overflow: TextOverflow.ellipsis),
            ),
      selectedItemBuilder: (context) => [
        for (final item in choices.entries)
          Align(
            alignment: inline ? Alignment.centerRight : Alignment.centerLeft,
            child: Text(
              item.value,
              key: ValueKey(('transaction-field-value', label, item.key)),
              style: theme.textTheme.bodyMedium?.copyWith(
                fontWeight: FontWeight.w600,
              ),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
      ],
      items: [
        for (final item in choices.entries)
          DropdownMenuItem(value: item.key, child: Text(item.value)),
      ],
      onTap: () => FocusScope.of(context).focusedChild?.unfocus(),
      validator: validator,
      onChanged: onChanged,
    );
  }

  bool get _inlinePickerLabels =>
      MediaQuery.sizeOf(context).width >= 360 &&
      MediaQuery.textScalerOf(context).scale(14) <= 17;

  Widget _pickerLabel(IconData icon, String label) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 20, color: theme.colorScheme.onSurfaceVariant),
          const SizedBox(width: 10),
          Text(
            label,
            style: theme.textTheme.bodyMedium?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildAccountPicker() {
    return _picker(
      value: _accounts.any((a) => a.id == _accountId) ? _accountId : null,
      label: '账户',
      icon: Icons.account_balance_wallet_outlined,
      choices: {for (final account in _accounts) account.id: account.name},
      validator: (value) => value == null || value.isEmpty ? '请选择账户' : null,
      onChanged: (value) => _change(() => _accountId = value),
    );
  }

  Widget _buildToAccountPicker() {
    final selectableAccounts = _accounts
        .where((account) => account.id != _accountId)
        .toList();
    return _picker(
      value: selectableAccounts.any((account) => account.id == _toAccountId)
          ? _toAccountId
          : null,
      label: '转入账户',
      icon: Icons.move_down_outlined,
      choices: {
        for (final account in selectableAccounts) account.id: account.name,
      },
      validator: (value) {
        if (_type != TransactionType.transfer) {
          return null;
        }
        if (value == null || value.isEmpty) {
          return '请选择转入账户';
        }
        if (value == _accountId) {
          return '转出和转入账户不能相同';
        }
        return null;
      },
      onChanged: (value) => _change(() => _toAccountId = value),
    );
  }

  Widget _buildCategoryPicker() {
    final categories = {
      for (final category in _categories)
        if (category.type == _type.value && category.id.trim().isNotEmpty)
          category.id: category,
    };
    final selected = categories[_categoryId];
    void select(String? id) {
      _amountFocus.unfocus();
      _change(() => _categoryId = id);
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        final count =
            (constraints.maxWidth / MediaQuery.textScalerOf(context).scale(64))
                .floor()
                .clamp(2, 5);
        // A homepage shortcut already chose the initial category. Keep the
        // other choices stable when the user changes or clears that value.
        final shortcuts =
            <String>{...?_recentCategories[_type], ...categories.keys}
                .where((id) => id != widget.initialCategoryId)
                .map((id) => categories[id])
                .whereType<LedgerCategory>()
                .take(_isEditing ? 0 : count)
                .toList();
        final colors = Theme.of(context).colorScheme;
        return Column(
          children: [
            if (shortcuts.isNotEmpty)
              Row(
                children: [
                  for (final category in shortcuts)
                    Expanded(
                      child: _CategoryShortcut(
                        key: ValueKey('transaction-shortcut-${category.id}'),
                        category: category,
                        selected: category == selected,
                        onTap: () =>
                            select(category == selected ? null : category.id),
                      ),
                    ),
                ],
              ),
            Row(
              children: [
                Expanded(
                  child: _picker(
                    label: '分类',
                    icon: Icons.category_outlined,
                    value: selected?.id,
                    hasTrailingAction: selected != null,
                    hint: '选择分类',
                    choices: {
                      for (final item in categories.values) item.id: item.name,
                    },
                    validator: (value) =>
                        categories.containsKey(value) ? null : '请选择分类',
                    onChanged: select,
                  ),
                ),
                if (selected != null)
                  SizedBox(
                    width: 44,
                    child: IconButton(
                      tooltip: '清空分类',
                      onPressed: () => select(null),
                      icon: Icon(
                        Icons.close_rounded,
                        size: 18,
                        color: colors.onSurfaceVariant,
                      ),
                    ),
                  ),
              ],
            ),
          ],
        );
      },
    );
  }

  Widget _buildMemberPicker({bool payer = false}) {
    final selectedId = payer ? _paidByMemberId : _memberId;
    return _picker(
      value: _familyMembers.any((member) => member.id == selectedId)
          ? selectedId
          : null,
      label: payer ? '付款成员' : '成员',
      icon: Icons.group_outlined,
      choices: {
        '': payer ? '不指定付款成员' : '不指定成员',
        for (final member in _familyMembers) member.id: member.name,
      },
      onChanged: (value) {
        _change(() {
          final id = value == null || value.isEmpty ? null : value;
          if (payer) {
            _paidByMemberId = id;
            _paidByMemberChosen = true;
          } else {
            _memberId = id;
            if (!_isEditing && !_paidByMemberChosen) _paidByMemberId = id;
          }
        });
      },
    );
  }

  Widget _buildDateTimePicker() {
    final colorScheme = Theme.of(context).colorScheme;
    if (_inlinePickerLabels) {
      return InkWell(
        onTap: _pickDateTime,
        borderRadius: BorderRadius.circular(12),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 52),
          child: Row(
            children: [
              _pickerLabel(Icons.calendar_month_outlined, '时间'),
              Expanded(
                child: Text(
                  _formatDateTime(_transactionDate),
                  textAlign: TextAlign.end,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w600,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              const SizedBox(width: 4),
              SizedBox(
                width: 44,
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
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: _pickDateTime,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          child: Row(
            children: [
              Icon(
                Icons.calendar_month_outlined,
                color: colorScheme.onSurfaceVariant,
                size: 20,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '时间',
                      style: Theme.of(context).textTheme.labelLarge
                          ?.copyWith(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      _formatDateTime(_transactionDate),
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
              ),
              Icon(Icons.chevron_right, color: colorScheme.outline),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildTagPicker() {
    final selectedTags = _selectedTags.toList();
    final compactSelectedTags = selectedTags.take(2).toList();
    final moreSelectedCount = selectedTags.length - compactSelectedTags.length;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Icon(
              Icons.sell_outlined,
              size: 18,
              color: Theme.of(context).colorScheme.outline,
            ),
            const SizedBox(width: 8),
            Text('标签', style: Theme.of(context).textTheme.titleSmall),
            const Spacer(),
            if (selectedTags.isNotEmpty)
              Flexible(
                child: Row(
                  children: [
                    for (final tag in compactSelectedTags)
                      Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: InputChip(
                          label: Text(
                            tag,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          onSelected: null,
                          visualDensity: VisualDensity.compact,
                        ),
                      ),
                    if (moreSelectedCount > 0)
                      Text(
                        '+$moreSelectedCount',
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: Theme.of(context).colorScheme.onSurfaceVariant,
                        ),
                      ),
                  ],
                ),
              )
            else
              const SizedBox.shrink(),
            const SizedBox(width: 6),
            _buildTagToggleButton(
              key: const ValueKey('transaction-add-custom-tag'),
              icon: _showTagList
                  ? Icons.keyboard_arrow_up_rounded
                  : Icons.keyboard_arrow_down_rounded,
              onPressed: _toggleTagInput,
            ),
          ],
        ),
        if (_showTagList) ...[
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final tag in _tags)
                FilterChip(
                  selected: _selectedTags.contains(tag.name),
                  label: Text(tag.name),
                  onSelected: (selected) {
                    _change(() {
                      if (selected) {
                        _selectedTags.add(tag.name);
                      } else {
                        _selectedTags.remove(tag.name);
                      }
                    });
                  },
                ),
              for (final tagName in _selectedTags.where(
                (name) => !_tags.any((tag) => tag.name == name),
              ))
                InputChip(
                  label: Text(tagName),
                  onDeleted: () => _change(() => _selectedTags.remove(tagName)),
                ),
            ],
          ),
          const SizedBox(height: 8),
        ],
        if (_showCustomTagInput) ...[
          const SizedBox(height: 8),
          TextField(
            key: const ValueKey('transaction-custom-tag'),
            controller: _customTagController,
            textInputAction: TextInputAction.done,
            decoration: _fieldDecoration(
              labelText: '新标签',
              icon: Icons.sell_outlined,
            ),
            onSubmitted: (_) => _addCustomTag(),
          ),
        ],
      ],
    );
  }

  Widget _buildSecondaryDataWarning() {
    final colorScheme = Theme.of(context).colorScheme;
    final warningColor = AppTheme.financeColors(context).warning;
    return Container(
      key: const ValueKey('transaction-secondary-data-warning'),
      padding: const EdgeInsets.only(left: 12, right: 4, top: 4, bottom: 4),
      decoration: BoxDecoration(
        color: warningColor.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: warningColor.withValues(alpha: 0.2)),
      ),
      child: Row(
        children: [
          Icon(
            Icons.info_outline_rounded,
            size: 18,
            color: colorScheme.onSurfaceVariant,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              _secondaryDataWarning!,
              style: Theme.of(context).textTheme.bodySmall
                  ?.copyWith(color: colorScheme.onSurfaceVariant),
            ),
          ),
          TextButton(
            onPressed: _loadingSecondaryData ? null : _retrySecondaryData,
            style: TextButton.styleFrom(
              minimumSize: const Size(56, 44),
              tapTargetSize: MaterialTapTargetSize.padded,
            ),
            child: const Text('重试'),
          ),
        ],
      ),
    );
  }

  void _toggleMoreOptions() {
    final targetShowMoreOptions = !_showMoreOptions;

    if (targetShowMoreOptions) {
      unawaited(_ensureSecondaryDataLoaded());
    }

    setState(() => _showMoreOptions = targetShowMoreOptions);
  }

  void _toggleTagInput() {
    final shouldShow = !_showTagList;
    setState(() {
      _showTagList = shouldShow;
      _showCustomTagInput = shouldShow;
    });
    if (!_showTagList) {
      _customTagController.clear();
    }
  }

  Widget _smartEntry() => IconButton(
    tooltip: '智能快记',
    icon: const Icon(Icons.auto_awesome_outlined),
    onPressed: _fieldsLocked
        ? null
        : () {
            FocusScope.of(context).focusedChild?.unfocus();
            context.push(AppRoutePaths.smartQuickLedger);
          },
  );

  Future<void> _initializeForm() async {
    final client = _formClient;
    final offline = !_isEditing && client.dio.options.baseUrl.isNotEmpty
        ? ref.read(offlineTransactionsProvider.notifier).session
        : null;
    _offline = offline;
    final store = TransactionDraftStore(
      client,
      widget.editingTransaction?.id,
      identity: offline?.identity,
    );
    var readingDraft = false;
    try {
      final repository = ref.read(transactionRepositoryProvider);
      final results = offline == null
          ? await Future.wait<Object>([
              repository.listAccounts(),
              repository.listCategories(),
              if (_isEditing) repository.getById(widget.editingTransaction!.id),
            ])
          : null;
      final options = await offline?.options();
      if (!mounted) {
        return;
      }

      final accounts = options?.$1 ?? results![0] as List<LedgerAccount>;
      final categories = options?.$2 ?? results![1] as List<LedgerCategory>;
      if (_isEditing) {
        final detail = results![2] as TransactionItem;
        if (detail.id != widget.editingTransaction!.id ||
            detail.editVersion.isEmpty) {
          throw const FormatException('交易详情缺少版本');
        }
        _applyTransaction(detail);
      }
      readingDraft = true;
      if (store.base.isNotEmpty) {
        _draftStore = store;
        final draft = await store.open();
        if (!mounted) return;
        if (draft != null) {
          setState(() => _draftDialog = true);
          try {
            await _offerDraft(draft);
          } finally {
            _draftDialog = false;
          }
        }
        if (!mounted) return;
        _checkLedger();
      }
      setState(() {
        _accounts = accounts;
        _categories = categories;
        _detailReady = true;
        if (!_revisionConflict) _errorMessage = null;
        if (!_isEditing && !_draftReady) {
          _applyInitialCategory(categories);
        }
        if (!_draftReady) {
          _accountId ??= _accounts.isNotEmpty ? _accounts.first.id : null;
        }
        _loading = false;
      });
      // A restored draft can have an empty amount. Check before _startDraft
      // marks every form ready, and never refocus on keyboard or field changes.
      if (_isEmbedded && !_isEditing && !_draftReady) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted &&
              !_fieldsLocked &&
              ModalRoute.isCurrentOf(context) == true) {
            _amountFocus.requestFocus();
          }
        });
      }
      _startDraft();
      unawaited(_ensureSecondaryDataLoaded());
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = readingDraft
            ? '无法核对账号或本机草稿，已暂停提交，请重新读取。'
            : _isEditing
            ? '无法读取交易最新版本，请重新读取后编辑'
            : '记账信息加载失败';
        _loading = false;
      });
    }
  }

  /// 新建交易的预填分类校验：分类不存在或与预填类型不符时留空，绝不选错分类。
  void _applyInitialCategory(List<LedgerCategory> categories) {
    final requestedId = widget.initialCategoryId;
    if (requestedId == null || requestedId.isEmpty) {
      _categoryId = null;
      return;
    }
    final matched = categories.where(
      (category) => category.id == requestedId && category.type == _type.value,
    );
    _categoryId = matched.isEmpty ? null : matched.first.id;
  }

  void _applyTransaction(TransactionItem transaction) {
    _persistedTransactionId = transaction.id;
    _persistedRevision = transaction.editVersion;
    _type = transaction.type;
    _amountController.text = transaction.amount.toStringAsFixed(2);
    _remarkController.text = transaction.remark;
    _transactionDate = transaction.transactionDate;
    _accountId = transaction.accountId;
    _toAccountId = transaction.toAccountId;
    _categoryId = transaction.categoryId;
    _memberId = transaction.memberId;
    _paidByMemberId = transaction.paidByMemberId;
    _paidByMemberChosen = true;
    _selectedTags
      ..clear()
      ..addAll(transaction.tags);
    final paths = decodeAttachmentPaths(transaction.images);
    _originalAttachmentPaths = paths.toSet();
    _attachments = paths.map(LedgerAttachment.fromPath).toList();
    _persistedAttachmentImages = encodeAttachmentPaths(paths);
  }

  Future<void> _ensureSecondaryDataLoaded() async {
    if (_secondaryDataLoaded || _loadingSecondaryData) {
      return;
    }
    await _loadSecondaryFormData();
  }

  Future<void> _pickDateTime() async {
    FocusScope.of(context).focusedChild?.unfocus();
    final date = await showDatePicker(
      context: context,
      initialDate: _transactionDate,
      firstDate: DateTime(2000),
      lastDate: DateTime(2100),
    );
    if (date == null || !mounted) {
      return;
    }
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(_transactionDate),
    );
    if (!mounted) {
      return;
    }
    _change(() {
      _transactionDate = DateTime(
        date.year,
        date.month,
        date.day,
        time?.hour ?? _transactionDate.hour,
        time?.minute ?? _transactionDate.minute,
      );
    });
  }

  bool _validateVisibleForm() {
    final invalid = _formKey.currentState!.validateGranularly();
    if (invalid.isEmpty) return true;
    final field = invalid.first;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !field.mounted) return;
      Scrollable.ensureVisible(
        field.context,
        alignment: .65,
        duration: MediaQuery.disableAnimationsOf(context)
            ? Duration.zero
            : MotionTokens.short,
        curve: MotionTokens.curveStandard,
      );
    });
    return false;
  }

  Future<bool> _enqueueOffline() async {
    final queue = _offline;
    if (queue == null ||
        _isEditing ||
        _persistedTransactionId != null ||
        _pendingAttachmentFiles.isNotEmpty ||
        _attachments.isNotEmpty ||
        _unknownRequest == null ||
        _draftStore == null) {
      return false;
    }
    _checkLedger();
    await queue.enqueue(_draftStore!, _unknownRequest!);
    _draftReady = false;
    if (mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('已存到本机，联网后自动同步')));
      Navigator.of(context).pop();
    }
    return true;
  }

  Future<void> _submit() async {
    if (_submitting ||
        ModalRoute.isCurrentOf(context) == false ||
        !_detailReady ||
        _revisionConflict ||
        (!_checking && !_attachmentRetryPending && !_validateVisibleForm())) {
      return;
    }
    FocusScope.of(context).focusedChild?.unfocus();
    setState(() {
      _submitting = true;
      _errorMessage = null;
    });

    final formData = _currentFormData(
      images: encodeAttachmentPaths(
        _attachments.map((item) => item.path).toList(),
      ),
    );

    final isAttachmentRetry =
        _attachmentRetryPending && _persistedTransactionId != null;
    var coreSaveSucceeded = isAttachmentRetry;
    final checking = _checking;
    var sent = false;
    var promoting = false;
    try {
      if (checking && _persistedTransactionId == null) {
        _draftDialog = true;
        final confirm = await showAppConfirmDialog(
          context: context,
          title: '核对上次记账？',
          message: '将使用原请求标识再次提交。若上次未入账，本次会创建交易。',
          confirmText: '确认核对',
        );
        _draftDialog = false;
        if (!mounted || !confirm) return;
      }
      _checkLedger();
      final repository = ref.read(transactionRepositoryProvider);
      late final String transactionId;
      if (isAttachmentRetry) {
        await _checkpoint();
        transactionId = _persistedTransactionId!;
        // Settle the exact uncertain request before uploading any remaining file.
        if (_pendingAttachmentWrite != null) {
          await _persistAttachmentTarget(repository);
        }
      } else {
        final id = _persistedTransactionId;
        _unknownRequest ??= {
          ...formData.toJson(),
          if (id == null) 'idempotency_key': newDraftId(),
        };
        await _checkpoint();
        if (!mounted) return;
        if (!checking && _offline?.disconnected == true) {
          promoting = true;
          if (await _enqueueOffline()) return;
          promoting = false;
        }
        sent = true;
        final savedTransaction = id == null
            ? await repository.create(_DraftCreate(formData, _unknownRequest!))
            : checking
            ? await repository.getById(id)
            : await repository.update(id, formData);
        _checkLedger();
        transactionId = savedTransaction.id;
        if (transactionId.isEmpty ||
            (id != null && id != transactionId) ||
            savedTransaction.editVersion.isEmpty) {
          throw const FormatException('交易响应不完整');
        }
        if (checking &&
            id != null &&
            savedTransaction.editVersion == _persistedRevision) {
          _unknownRequest = null;
          _errorMessage = '交易版本未变化，请核对后再保存。';
          await _checkpoint();
          return;
        }
        final confirmedForm = TransactionFormData.fromTransaction(
          savedTransaction,
        );
        if (checking &&
            (!_sameCore(formData, confirmedForm) ||
                encodeAttachmentPaths(
                      decodeAttachmentPaths(savedTransaction.images),
                    ) !=
                    formData.images)) {
          // A replay may return an already edited transaction. Never use its
          // new revision to apply an older attachment target.
          _errorMessage = '当前交易与原请求不一致，请到流水核对，未继续写入附件。';
          if (id != null) _revisionConflict = true;
          await _checkpoint();
          return;
        }
        _unknownRequest = null;
        _persistedTransactionId = transactionId;
        _persistedRevision = savedTransaction.editVersion;
        _persistedCoreTransaction = savedTransaction;
        _persistedCoreFormData = confirmedForm;
        _persistedAttachmentImages = encodeAttachmentPaths(
          decodeAttachmentPaths(savedTransaction.images),
        );
        coreSaveSucceeded = true;
        await _checkpoint();
        if (!mounted) return;
        ref.invalidateLedgerMutationViews();
        if (checking && _pendingAttachmentFiles.isNotEmpty) {
          _showAttachmentRetryMessage('已核对交易，请继续处理附件。');
          return;
        }
      }
      if (_persistedRevision.isEmpty) {
        throw const ApiException(message: '交易响应缺少版本', code: 42801);
      }

      await _uploadPendingAttachments(transactionId);
      if (!mounted) return;
      final allAttachments = _attachments;
      final attachmentImages = encodeAttachmentPaths(
        allAttachments.map((item) => item.path).toList(),
      );
      if (attachmentImages != _persistedAttachmentImages) {
        _pendingAttachmentWrite = (
          revision: _persistedRevision,
          images: attachmentImages,
        );
        await _persistAttachmentTarget(repository);
      }
      if (_pendingAttachmentFiles.isNotEmpty) {
        _showAttachmentRetryMessage(
          '交易已保存，${_pendingAttachmentFiles.length} 个附件上传失败。请点击“重试附件”，不会重复创建交易。',
        );
        return;
      }
      _checkLedger();
      final failedCleanupPaths = await deleteRemovedAttachments(
        repository: ref.read(attachmentRepositoryProvider),
        originalPaths: _originalAttachmentPaths,
        retainedPaths: allAttachments.map((item) => item.path),
      );
      await _draftStore?.clear();
      _draftReady = false;
      if (!mounted) return;
      _checkLedger();
      ref.invalidateLedgerMutationViews();
      if (mounted) {
        setState(() => _attachmentRetryPending = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              failedCleanupPaths.isEmpty
                  ? (_isEditing ? '交易已更新' : '交易已创建')
                  : '${_isEditing ? '交易已更新' : '交易已创建'}，附件处理中',
            ),
          ),
        );
        Navigator.of(context).pop();
      }
    } catch (error) {
      if (mounted &&
          !identical(_formClient, ref.read(ledgerApiClientProvider))) {
        return;
      }
      if (promoting) _markDraftFailure(true);
      if (sent && !checking && !coreSaveSucceeded && isOfflineFailure(error)) {
        try {
          if (await _enqueueOffline()) return;
        } catch (_) {
          _markDraftFailure(true);
        }
      }
      if (!coreSaveSucceeded &&
          !checking &&
          ((!sent && !promoting) ||
              (error is ApiException &&
                  (error.code == 40914 ||
                      error.code == 42801 ||
                      const {
                        400,
                        401,
                        403,
                        404,
                        422,
                        429,
                      }.contains(error.statusCode))))) {
        _unknownRequest = null;
      }
      if (mounted) {
        if (_persistedTransactionId != null &&
            error is ApiException &&
            (error.code == 40914 ||
                error.code == 42801 ||
                error.statusCode == 404)) {
          setState(() {
            _revisionConflict = true;
            _attachmentRetryPending = coreSaveSucceeded;
            _errorMessage = error.statusCode == 404
                ? '交易已不可用。草稿和已上传附件已保留，请重新读取交易。'
                : error.code == 42801
                ? '缺少交易版本。草稿和已上传附件已保留，请重新读取交易。'
                : '交易已被其他操作修改。草稿和已上传附件已保留，请重新读取交易。';
          });
          ScaffoldMessenger.of(context)
            ..hideCurrentSnackBar()
            ..showSnackBar(
              SnackBar(
                content: Text(_errorMessage!),
                action: SnackBarAction(
                  label: '重新读取',
                  onPressed: _reloadTransaction,
                ),
              ),
            );
        } else if (coreSaveSucceeded && _persistedTransactionId != null) {
          _showAttachmentRetryMessage(
            '交易已保存，但附件信息同步失败。表单已锁定，请点击“重试附件”确认原请求，不会重复创建交易或上传成功文件。',
          );
        } else {
          setState(() {
            _errorMessage = _checking && _draftStore != null
                ? '无法确认提交结果，请核对交易流水。'
                : _isEditing
                ? '交易保存失败'
                : '记账失败';
          });
        }
        if (!_draftFailed && (sent || coreSaveSucceeded)) {
          await _checkpoint().catchError((Object _) {});
        }
      }
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  Future<void> _persistAttachmentTarget(
    TransactionRepository repository,
  ) async {
    final pending = _pendingAttachmentWrite!;
    final mayConfirm = _attachmentResponseUnknown;
    await _checkpoint();
    TransactionItem confirmed;
    try {
      try {
        confirmed = await repository.updateAttachments(
          _persistedTransactionId!,
          pending.images,
          expectedRevision: pending.revision,
        );
      } on ApiException catch (error) {
        if (error.code != 40914 || !mayConfirm) rethrow;
        // A GET can confirm the submitted state, never rebase an old draft.
        confirmed = await repository.getById(_persistedTransactionId!);
        final savedCore = _persistedCoreTransaction!;
        if (confirmed.id != savedCore.id ||
            !mapEquals(
              confirmed.coreSnapshot,
              _savedSnapshot ?? savedCore.coreSnapshot,
            ) ||
            !_matchesPersistedCoreForm(
              TransactionFormData.fromTransaction(confirmed),
            ) ||
            encodeAttachmentPaths(decodeAttachmentPaths(confirmed.images)) !=
                pending.images) {
          rethrow;
        }
      }
      if (confirmed.id != _persistedTransactionId ||
          confirmed.editVersion.isEmpty) {
        throw const FormatException('附件响应缺少交易或版本');
      }
      _persistedRevision = confirmed.editVersion;
      _persistedAttachmentImages = pending.images;
      _pendingAttachmentWrite = null;
      _attachmentResponseUnknown = false;
      await _checkpoint();
      if (mounted) ref.invalidateLedgerMutationViews();
    } catch (_) {
      // Retain both values even when the response was lost after commit.
      _attachmentResponseUnknown = true;
      rethrow;
    }
  }

  TransactionFormData _currentFormData({required String images}) {
    return TransactionFormData(
      type: _type,
      amount: double.parse(_amountController.text),
      accountId: _accountId!,
      toAccountId: _type == TransactionType.transfer ? _toAccountId : null,
      categoryId: _type == TransactionType.transfer ? null : _categoryId,
      transactionDate: _transactionDate,
      remark: _remarkController.text,
      images: images,
      tags: _selectedTags.toList(),
      memberId: _memberId,
      paidByMemberId: _paidByMemberId,
      expectedRevision: _persistedTransactionId == null
          ? null
          : _persistedRevision,
    );
  }

  bool _matchesPersistedCoreForm(TransactionFormData current) {
    final persisted = _persistedCoreFormData;
    if (persisted == null) {
      return false;
    }
    return _sameCore(current, persisted);
  }

  bool _sameCore(TransactionFormData current, TransactionFormData persisted) {
    final currentTags = current.tags.toSet();
    final persistedTags = persisted.tags.toSet();
    return current.type == persisted.type &&
        current.amount == persisted.amount &&
        current.accountId == persisted.accountId &&
        current.toAccountId == persisted.toAccountId &&
        current.categoryId == persisted.categoryId &&
        current.transactionDate.toUtc() == persisted.transactionDate.toUtc() &&
        current.remark.trim() == persisted.remark.trim() &&
        current.memberId == persisted.memberId &&
        current.paidByMemberId == persisted.paidByMemberId &&
        currentTags.length == persistedTags.length &&
        currentTags.containsAll(persistedTags);
  }

  void _showAttachmentRetryMessage(String message) {
    if (!mounted) {
      return;
    }
    setState(() {
      _attachmentRetryPending = true;
      _errorMessage = message;
    });
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  Future<List<FamilyMember>> _loadFamilyMembers() async {
    return ref.read(familyMembersProvider.future);
  }

  Future<void> _loadSecondaryFormData() async {
    if (_secondaryDataLoaded || _loadingSecondaryData) {
      return;
    }

    setState(() {
      _loadingSecondaryData = true;
      _secondaryDataWarning = null;
    });
    try {
      final repository = ref.read(transactionRepositoryProvider);
      final results = await Future.wait([
        repository.listTags(),
        _loadFamilyMembers(),
      ]);
      if (!mounted) {
        return;
      }
      final tags = results[0] as List<LedgerTag>;
      final familyMembers = results[1] as List<FamilyMember>;
      setState(() {
        _tags = tags;
        _familyMembers = familyMembers;
        _secondaryDataWarning = null;
      });
    } catch (_) {
      // Optional fields should not block the primary transaction form.
      if (mounted) {
        setState(() {
          _secondaryDataWarning = '标签或家庭成员暂未加载';
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _secondaryDataLoaded = true;
          _loadingSecondaryData = false;
        });
      }
    }
  }

  Future<void> _retrySecondaryData() async {
    ref.invalidate(familyMembersProvider);
    setState(() {
      _secondaryDataLoaded = false;
      _secondaryDataWarning = null;
    });
    await _ensureSecondaryDataLoaded();
  }

  Future<void> _uploadPendingAttachments(String transactionId) async {
    if (_pendingAttachmentFiles.isEmpty) {
      return;
    }

    final repository = ref.read(attachmentRepositoryProvider);
    for (final file in _pendingAttachmentFiles) {
      if (!mounted) return;
      _checkLedger();
      if (mounted) {
        setState(() {
          _uploadProgress = [
            ..._uploadProgress.where((item) => item.fileName != file.name),
            AttachmentUploadProgress(fileName: file.name, progress: 0),
          ];
        });
      }
      try {
        final attachment = await repository.upload(
          file: _draftStore?.copyOf(file) ?? file,
          category: 'transactions',
          refId: transactionId,
          onSendProgress: (sent, total) {
            if (!mounted || total <= 0) {
              return;
            }
            setState(() {
              _uploadProgress = [
                ..._uploadProgress.where((item) => item.fileName != file.name),
                AttachmentUploadProgress(
                  fileName: file.name,
                  progress: sent / total,
                ),
              ];
            });
          },
        );
        if (attachment.path.isEmpty) throw const FormatException();
        _attachments = [..._attachments, attachment];
        _pendingAttachmentFiles = [..._pendingAttachmentFiles]..remove(file);
        if (mounted) {
          setState(() {
            _uploadProgress = [
              ..._uploadProgress.where((item) => item.fileName != file.name),
              AttachmentUploadProgress(
                fileName: file.name,
                progress: 1,
                completed: true,
              ),
            ];
          });
        }
      } catch (_) {
        if (mounted) {
          setState(() {
            _uploadProgress = _uploadProgress
                .where((item) => item.fileName != file.name)
                .toList();
          });
        }
        continue;
      }
      await _checkpoint();
    }
  }

  String? _validateAmount(String? value) {
    if (!validLedgerAmount(value ?? '')) {
      return '请输入有效金额';
    }
    return null;
  }

  void _addCustomTag() {
    final tagName = _customTagController.text.trim();
    if (tagName.isEmpty) {
      setState(() => _showCustomTagInput = false);
      return;
    }
    _change(() {
      _selectedTags.add(tagName);
      _customTagController.clear();
      _showCustomTagInput = false;
    });
  }
}

class _CategoryShortcut extends StatelessWidget {
  const _CategoryShortcut({
    super.key,
    required this.category,
    required this.selected,
    required this.onTap,
  });

  final LedgerCategory category;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final color = ledgerCategoryColor(category.color, colors.primary, colors);
    final radius = BorderRadius.circular(12);
    return Semantics(
      button: true,
      selected: selected,
      label: category.name,
      onTap: onTap,
      child: ExcludeSemantics(
        child: Material(
          color: selected ? colors.primaryContainer : Colors.transparent,
          borderRadius: radius,
          animationDuration: MediaQuery.disableAnimationsOf(context)
              ? Duration.zero
              : MotionTokens.short,
          child: InkWell(
            onTap: onTap,
            borderRadius: radius,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 3),
              child: Column(
                children: [
                  Stack(
                    clipBehavior: Clip.none,
                    children: [
                      CircleAvatar(
                        radius: 17,
                        backgroundColor: color.withValues(alpha: .12),
                        child: FittedBox(
                          child: LedgerIcon(
                            icon: category.icon,
                            color: ledgerGlyphColor(
                              color,
                              selected
                                  ? colors.primaryContainer
                                  : colors.surface,
                            ),
                            fallback: ledgerCategoryFallbackIcon(
                              category.icon,
                              categoryName: category.name,
                            ),
                          ),
                        ),
                      ),
                      if (selected)
                        Positioned(
                          right: -5,
                          bottom: -1,
                          child: CircleAvatar(
                            radius: 8,
                            backgroundColor: colors.primary,
                            child: Icon(
                              Icons.check_rounded,
                              size: 13,
                              color: colors.onPrimary,
                            ),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    category.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.labelMedium?.copyWith(
                      color: selected
                          ? colors.onPrimaryContainer
                          : colors.onSurface,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

Color _typeColor(BuildContext context, TransactionType type) {
  final finance = AppTheme.financeColors(context);
  return switch (type) {
    TransactionType.expense => finance.expense,
    TransactionType.income => finance.income,
    TransactionType.transfer => Theme.of(context).colorScheme.primary,
  };
}

class _TransactionTypeSelector extends StatelessWidget {
  const _TransactionTypeSelector({
    required this.selectedType,
    required this.onSelected,
  });

  final TransactionType selectedType;
  final ValueChanged<TransactionType> onSelected;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surfaceContainerHigh,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        children: [
          for (final type in TransactionType.values) ...[
            Expanded(
              child: _TransactionTypeCard(
                type: type,
                selected: selectedType == type,
                onTap: () => onSelected(type),
              ),
            ),
            if (type != TransactionType.values.last) const SizedBox(width: 2),
          ],
        ],
      ),
    );
  }
}

class _TransactionTypeCard extends StatelessWidget {
  const _TransactionTypeCard({
    required this.type,
    required this.selected,
    required this.onTap,
  });

  final TransactionType type;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final accent = _typeColor(context, type);
    final foreground = selected
        ? (accent.computeLuminance() < 0.179 ? Colors.white : Colors.black)
        : colorScheme.onSurfaceVariant;
    return Semantics(
      button: true,
      selected: selected,
      label: type.label,
      onTap: onTap,
      child: ExcludeSemantics(
        child: Material(
          color: selected ? accent : Colors.transparent,
          borderRadius: BorderRadius.circular(8),
          animationDuration: MediaQuery.disableAnimationsOf(context)
              ? Duration.zero
              : MotionTokens.short,
          child: InkWell(
            borderRadius: BorderRadius.circular(8),
            onTap: onTap,
            child: Container(
              constraints: const BoxConstraints(minHeight: 44),
              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
              child: Wrap(
                alignment: WrapAlignment.center,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 5,
                children: [
                  Icon(_typeIcon(type), color: foreground, size: 18),
                  Text(
                    type.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelLarge?.copyWith(
                      color: foreground,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

IconData _typeIcon(TransactionType type) {
  return switch (type) {
    TransactionType.income => Icons.south_west,
    TransactionType.expense => Icons.north_east,
    TransactionType.transfer => Icons.swap_horiz,
  };
}

String _formatDateTime(DateTime dateTime) {
  final month = dateTime.month.toString().padLeft(2, '0');
  final day = dateTime.day.toString().padLeft(2, '0');
  final hour = dateTime.hour.toString().padLeft(2, '0');
  final minute = dateTime.minute.toString().padLeft(2, '0');
  return '${dateTime.year}-$month-$day $hour:$minute';
}
