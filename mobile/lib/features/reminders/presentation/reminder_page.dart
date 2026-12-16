import 'dart:async';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/router/app_route_paths.dart';

import '../../../core/formatters/money_formatter.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';

import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/adaptive_page_container.dart';
import '../../../app/widgets/app_state_views.dart';
import '../../../app/widgets/premium_surface.dart';
import '../../accounts/data/account.dart';
import '../../attachments/data/attachment_cleanup.dart';
import '../../attachments/data/attachment_after_save_exception.dart';
import '../../attachments/data/attachment_models.dart';
import '../../attachments/data/attachment_repository.dart';
import '../../attachments/data/attachment_staged_sync.dart';
import '../../attachments/presentation/attachment_picker_field.dart';
import '../../transactions/application/ledger_refresh.dart';
import '../application/reminder_payment_controller.dart';
import '../data/reminder_repository.dart';
import '../data/reminder_calendar.dart';

class ReminderPage extends ConsumerStatefulWidget {
  const ReminderPage({super.key});

  @override
  ConsumerState<ReminderPage> createState() => _ReminderPageState();
}

class _ReminderPageState extends ConsumerState<ReminderPage> {
  String? _busyAction;
  String? _errorMessage;
  Future<void> Function()? _attachmentRetry;
  String? _attachmentRetryRecordId;
  bool _allowAttachmentRetryDismissal = false;
  bool _dismissalPromptOpen = false;

  bool get _isBusy => _busyAction != null;

  Future<void> _exportCalendar(ReminderItem item) async {
    if (_isBusy) return;
    final revision = ref.read(ledgerSessionRevisionProvider);
    bool current() =>
        mounted && revision == ref.read(ledgerSessionRevisionProvider);
    bool available() {
      if (!current()) return false;
      final data = ref.read(reminderDashboardProvider);
      return !data.isLoading &&
          !data.hasError &&
          data.asData?.value.reminders.contains(item) == true;
    }

    final event = ReminderCalendar.preview(item, DateTime.now());
    if (event == null || !available()) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('提醒状态已变化，请刷新后重试')));
      return;
    }
    setState(() => _busyAction = 'calendar-${item.id}');
    try {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
          scrollable: true,
          title: const Text('导出日历'),
          content: Text('''到期提醒 · ${event.date} 09:00
当地时间 ${event.alarm} 09:00 提醒${event.days == 0 && item.advanceDays > 0 ? '（提前提醒时间已过）' : ''}

仅含本次日期和通用标题。保存后请自行导入系统日历，后续变更不会同步。'''),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialog),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(dialog, true),
              child: const Text('保存 .ics'),
            ),
          ],
        ),
      );
      if (confirmed != true || !mounted || !current()) return;
      final latest = ReminderCalendar.preview(item, DateTime.now());
      if (!available() ||
          latest?.date != event.date ||
          latest?.days != event.days) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('提醒状态已变化，请刷新后重试')));
        return;
      }
      final saved = await ref.read(calendarSaverProvider)(event, available);
      if (saved && mounted && current()) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('文件已保存，请自行导入系统日历')));
      }
    } catch (_) {
      if (mounted && current()) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('保存日历文件失败，请重试')));
      }
    } finally {
      if (mounted) setState(() => _busyAction = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final dashboardState = ref.watch(reminderDashboardProvider);
    final pendingPayments = ref.watch(reminderPaymentControllerProvider);

    final page = Scaffold(
      appBar: AppBar(
        title: const Text('负债'),
        actions: [
          IconButton(
            tooltip: '分期管理',
            onPressed: _isBusy ? null : () => context.push(AppRoutePaths.debt),
            icon: const Icon(Icons.account_balance_outlined),
          ),
          IconButton(
            key: const ValueKey('reminder-add'),
            onPressed: _isBusy ? null : () => _openReminderForm(),
            tooltip: '添加负债提醒',
            icon: const Icon(Icons.add),
          ),
        ],
      ),
      body: dashboardState.when(
        loading: () => const AppLoadingView(message: '正在加载负债提醒...'),
        error: (error, _) => _ReminderErrorView(
          message: '负债提醒加载失败',
          onRetry: _refresh,
          onRefresh: () => ref.refresh(reminderDashboardProvider.future),
        ),
        data: (dashboard) => _ReminderContent(
          dashboard: dashboard,
          busyAction: _busyAction,
          errorMessage: _errorMessage,
          onRetryAttachments: _attachmentRetry == null || _isBusy
              ? null
              : _retryAttachments,
          onRefresh: () => ref.refresh(reminderDashboardProvider.future),
          onCalendar: _exportCalendar,
          onToggle: _toggleReminder,
          onEdit: (reminder) => _openReminderForm(
            reminder: reminder,
            debtAccounts: dashboard.debtAccounts,
          ),
          onDelete: _deleteReminder,
          onRecordPayment: (reminder) =>
              _openPaymentDialog(reminder, dashboard.paymentAccounts),
          pendingPayments: pendingPayments,
          onRetryPayment: _retryPayment,
        ),
      ),
    );
    return PopScope(
      canPop:
          !_isBusy &&
          (_attachmentRetry == null || _allowAttachmentRetryDismissal),
      onPopInvokedWithResult: _handlePopInvoked,
      child: page,
    );
  }

  void _handlePopInvoked(bool didPop, Object? result) {
    if (didPop) {
      return;
    }
    if (_isBusy) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('提醒操作正在处理中，请稍候')));
      return;
    }
    if (_attachmentRetry != null) {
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
        message: '负债提醒已保存，但附件尚未处理完成。关闭后将无法从此页面继续重试附件。',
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

  void _refresh() {
    if (_attachmentRetry == null) {
      setState(() => _errorMessage = null);
    }
    ref.invalidate(reminderDashboardProvider);
  }

  Future<void> _toggleReminder(ReminderItem reminder) async {
    if (!await _confirmDiscardRetryForMutation(reminder.id) || !mounted) {
      return;
    }
    await _runAction(
      action: 'toggle-${reminder.id}',
      successMessage: reminder.isEnabled ? '提醒已暂停' : '提醒已启用',
      supersededAttachmentRetryRecordId: reminder.id,
      request: () => ref
          .read(reminderRepositoryProvider)
          .toggleReminder(reminder.id)
          .then((_) {}),
    );
  }

  Future<void> _openReminderForm({
    ReminderItem? reminder,
    List<Account> debtAccounts = const [],
  }) async {
    var candidate = reminder;
    final dashboard = ref.read(reminderDashboardProvider).value;
    var accounts = debtAccounts.isEmpty
        ? dashboard?.debtAccounts ?? const <Account>[]
        : debtAccounts;
    if (candidate != null && _hasAttachmentRetryFor(candidate.id)) {
      final refreshed = await _prepareRetryRecordForEdit(candidate.id);
      if (refreshed == null || !mounted) {
        return;
      }
      candidate = refreshed.item;
      accounts = refreshed.debtAccounts;
    }
    final editingReminder = candidate;
    final result = await _showReminderFormDialog(
      context: context,
      reminder: editingReminder,
      debtAccounts: accounts,
    );
    if (result == null || !mounted) {
      return;
    }
    final request = result.request;

    await _runAction(
      action: editingReminder == null ? 'create' : 'edit-${editingReminder.id}',
      successMessage: editingReminder == null ? '负债提醒已创建' : '负债提醒已更新',
      supersededAttachmentRetryRecordId: editingReminder?.id,
      request: () async {
        final repository = ref.read(reminderRepositoryProvider);
        if (editingReminder == null) {
          final saved = await repository.createReminder(request);
          if (result.pendingFiles.isEmpty) {
            return;
          }
          if (saved == null || saved.id.isEmpty) {
            throw const AttachmentAfterSaveException(
              '负债提醒已创建，但缺少记录编号，无法继续处理附件。',
            );
          }
          await syncPendingAttachments(
            repository: ref.read(attachmentRepositoryProvider),
            category: 'reminders',
            refId: saved.id,
            retainedAttachments: result.attachments,
            pendingFiles: result.pendingFiles,
            persistAttachments: (attachments) => repository.updateAttachments(
              saved.id,
              _encodeAttachmentEvidence(attachments),
            ),
            failureMessage: '负债提醒已创建，但部分附件尚未保存。请点击“重试附件”，无需重复创建。',
          );
          return;
        }
        final saved = await repository.updateReminder(
          editingReminder.id,
          request,
        );
        final refId = saved?.id.isNotEmpty == true
            ? saved!.id
            : editingReminder.id;
        await _completeReminderAttachmentEdit(
          repository: repository,
          refId: refId,
          originalPaths: decodeAttachmentPaths(editingReminder.evidence),
          retainedAttachments: result.attachments,
          pendingFiles: result.pendingFiles,
          attachmentsSynced: result.pendingFiles.isEmpty,
        );
      },
    );
  }

  Future<void> _deleteReminder(ReminderItem reminder) async {
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: '删除负债提醒',
      message: '删除「${reminder.displayName}」？',
      confirmText: '删除',
      isDanger: true,
    );
    if (!confirmed || !mounted) {
      return;
    }
    if (!await _confirmDiscardRetryForMutation(reminder.id) || !mounted) {
      return;
    }

    await _runAction(
      action: 'delete-${reminder.id}',
      successMessage: '负债提醒已删除',
      supersededAttachmentRetryRecordId: reminder.id,
      request: () =>
          ref.read(reminderRepositoryProvider).deleteReminder(reminder.id),
    );
  }

  Future<void> _openPaymentDialog(
    ReminderItem reminder,
    List<Account> paymentAccounts,
  ) async {
    if (ref.read(reminderPaymentControllerProvider).containsKey(reminder.id)) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('请先通过“重试确认上次付款”确认原付款结果')));
      return;
    }
    final result = await _showPaymentDialog(
      context: context,
      reminder: reminder,
      paymentAccounts: paymentAccounts,
    );
    if (result == null || !mounted) {
      return;
    }
    if (!await _confirmDiscardRetryForMutation(reminder.id) || !mounted) {
      return;
    }

    await _runAction(
      action: 'payment-${reminder.id}',
      successMessage: '还款已记录',
      supersededAttachmentRetryRecordId: reminder.id,
      request: () => ref
          .read(reminderPaymentControllerProvider.notifier)
          .submit(reminder.id, result),
    );
  }

  Future<void> _retryPayment(String id) async {
    if (_isBusy || !await _confirmDiscardRetryForMutation(id) || !mounted) {
      return;
    }
    await _runAction(
      action: 'payment-$id',
      successMessage: '还款已确认',
      supersededAttachmentRetryRecordId: id,
      request: () =>
          ref.read(reminderPaymentControllerProvider.notifier).submit(id),
    );
  }

  Future<void> _completeReminderAttachmentEdit({
    required ReminderRepository repository,
    required String refId,
    required List<String> originalPaths,
    required List<LedgerAttachment> retainedAttachments,
    required List<PendingAttachmentFile> pendingFiles,
    required bool attachmentsSynced,
    Future<void> Function()? retrySync,
  }) async {
    const failureMessage = '负债提醒已更新，但部分附件尚未处理。请点击“重试附件”，无需重复保存记录。';
    if (!attachmentsSynced) {
      try {
        if (retrySync != null) {
          await retrySync();
        } else {
          await syncPendingAttachments(
            repository: ref.read(attachmentRepositoryProvider),
            category: 'reminders',
            refId: refId,
            retainedAttachments: retainedAttachments,
            pendingFiles: pendingFiles,
            persistAttachments: (attachments) => repository.updateAttachments(
              refId,
              _encodeAttachmentEvidence(attachments),
            ),
            failureMessage: failureMessage,
          );
        }
      } on AttachmentAfterSaveException catch (error) {
        throw AttachmentAfterSaveException(
          failureMessage,
          recordId: refId,
          retry: error.retry == null
              ? null
              : () => _completeReminderAttachmentEdit(
                  repository: repository,
                  refId: refId,
                  originalPaths: originalPaths,
                  retainedAttachments: retainedAttachments,
                  pendingFiles: pendingFiles,
                  attachmentsSynced: false,
                  retrySync: error.retry,
                ),
        );
      }
    }

    try {
      await _deleteRemovedAttachments(
        originalPaths: originalPaths,
        retainedAttachments: retainedAttachments,
      );
    } catch (_) {
      throw AttachmentAfterSaveException(
        failureMessage,
        recordId: refId,
        retry: () => _completeReminderAttachmentEdit(
          repository: repository,
          refId: refId,
          originalPaths: originalPaths,
          retainedAttachments: retainedAttachments,
          pendingFiles: const [],
          attachmentsSynced: true,
        ),
      );
    }
  }

  Future<void> _deleteRemovedAttachments({
    required Iterable<String> originalPaths,
    required Iterable<LedgerAttachment> retainedAttachments,
  }) async {
    final failedPaths = await deleteRemovedAttachments(
      repository: ref.read(attachmentRepositoryProvider),
      originalPaths: originalPaths,
      retainedPaths: retainedAttachments.map((item) => item.path),
    );
    if (failedPaths.isNotEmpty) {
      throw StateError('failed to delete ${failedPaths.length} attachments');
    }
  }

  Future<void> _runAction({
    required String action,
    required String successMessage,
    required Future<void> Function() request,
    bool isAttachmentRetry = false,
    String? supersededAttachmentRetryRecordId,
  }) async {
    setState(() {
      if (_attachmentRetryRecordId != null &&
          _attachmentRetryRecordId == supersededAttachmentRetryRecordId) {
        _clearAttachmentRetryState();
      }
      _busyAction = action;
      if (_attachmentRetry == null || isAttachmentRetry) {
        _errorMessage = null;
      }
    });

    try {
      await request();
      if (!mounted) {
        return;
      }
      ref.invalidate(reminderDashboardProvider);
      ref.invalidateLedgerMutationViews();
      if (isAttachmentRetry ||
          (_attachmentRetryRecordId != null &&
              _attachmentRetryRecordId == supersededAttachmentRetryRecordId)) {
        setState(() {
          _errorMessage = null;
          _attachmentRetry = null;
          _attachmentRetryRecordId = null;
          _allowAttachmentRetryDismissal = false;
        });
      }
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(successMessage)));
    } catch (error) {
      if (!mounted) {
        return;
      }
      if (error is AttachmentAfterSaveException) {
        ref.invalidate(reminderDashboardProvider);
        ref.invalidateLedgerMutationViews();
        setState(() {
          _errorMessage = error.message;
          _attachmentRetry = error.retry;
          _attachmentRetryRecordId = error.recordId;
          _allowAttachmentRetryDismissal = false;
        });
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
      } else {
        setState(
          () => _errorMessage = error is ApiException
              ? error.message
              : action.startsWith('payment-')
              ? '付款结果尚未确认，请使用原请求重试。'
              : '负债提醒保存失败',
        );
      }
    } finally {
      if (mounted) {
        setState(() => _busyAction = null);
      }
    }
  }

  Future<void> _retryAttachments() async {
    final retry = _attachmentRetry;
    if (retry == null) {
      return;
    }
    await _runAction(
      action: 'attachment-retry',
      successMessage: '提醒附件已处理完成',
      request: retry,
      isAttachmentRetry: true,
    );
  }

  bool _hasAttachmentRetryFor(String recordId) {
    return _attachmentRetry != null && _attachmentRetryRecordId == recordId;
  }

  void _clearAttachmentRetryState() {
    _attachmentRetry = null;
    _attachmentRetryRecordId = null;
    _allowAttachmentRetryDismissal = false;
    _errorMessage = null;
  }

  Future<bool> _confirmDiscardRetryForMutation(String recordId) async {
    if (!_hasAttachmentRetryFor(recordId)) {
      return true;
    }
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: '先处理附件重试',
      message: '这条负债提醒还有未完成的附件重试。返回可先完成重试；继续将明确放弃旧重试，再执行当前操作。',
      cancelText: '返回重试',
      confirmText: '放弃并继续',
      isDanger: true,
    );
    if (!confirmed || !mounted) {
      return false;
    }
    setState(_clearAttachmentRetryState);
    return true;
  }

  Future<({ReminderItem item, List<Account> debtAccounts})?>
  _prepareRetryRecordForEdit(String recordId) async {
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: '先处理附件重试',
      message: '这条负债提醒还有未完成的附件重试。返回可先完成重试；继续将明确放弃旧重试，并在刷新后编辑服务端最新记录。',
      cancelText: '返回重试',
      confirmText: '放弃并编辑',
      isDanger: true,
    );
    if (!confirmed || !mounted) {
      return null;
    }

    setState(() => _busyAction = 'refresh-edit-$recordId');
    try {
      final dashboard = await ref.refresh(reminderDashboardProvider.future);
      if (!mounted) {
        return null;
      }
      ReminderItem? latestItem;
      for (final candidate in dashboard.reminders) {
        if (candidate.id == recordId) {
          latestItem = candidate;
          break;
        }
      }
      if (latestItem == null) {
        setState(_clearAttachmentRetryState);
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('负债提醒已不存在，旧附件重试已取消')));
        return null;
      }
      setState(_clearAttachmentRetryState);
      return (item: latestItem, debtAccounts: dashboard.debtAccounts);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('刷新最新负债提醒失败，已保留附件重试')));
      }
      return null;
    } finally {
      if (mounted) {
        setState(() => _busyAction = null);
      }
    }
  }
}

class _ReminderContent extends StatelessWidget {
  const _ReminderContent({
    required this.dashboard,
    required this.busyAction,
    required this.errorMessage,
    required this.onRetryAttachments,
    required this.onRefresh,
    required this.onCalendar,
    required this.onToggle,
    required this.onEdit,
    required this.onDelete,
    required this.onRecordPayment,
    required this.pendingPayments,
    required this.onRetryPayment,
  });

  final ReminderDashboard dashboard;
  final String? busyAction;
  final String? errorMessage;
  final VoidCallback? onRetryAttachments;
  final Future<void> Function() onRefresh;
  final ValueChanged<ReminderItem> onCalendar;
  final ValueChanged<ReminderItem> onToggle;
  final ValueChanged<ReminderItem> onEdit;
  final ValueChanged<ReminderItem> onDelete;
  final ValueChanged<ReminderItem> onRecordPayment;
  final Map<String, PendingReminderPayment> pendingPayments;
  final ValueChanged<String> onRetryPayment;

  @override
  Widget build(BuildContext context) {
    final rows = _buildRows();
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: AdaptivePageContainer(
        child: ListView.builder(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.only(bottom: 96),
          itemCount: rows.length,
          itemBuilder: (context, index) {
            final row = rows[index];
            final bottom = index == rows.length - 1 ? 0.0 : 12.0;
            return Padding(
              padding: EdgeInsets.only(bottom: bottom),
              child: switch (row.kind) {
                _ReminderRowKind.error => _MessagePanel(
                  message: errorMessage!,
                  onRetry: onRetryAttachments,
                ),
                _ReminderRowKind.summary => _DebtSummaryCard(
                  summary: dashboard.summary,
                ),
                _ReminderRowKind.pending => Column(
                  children: [
                    for (final entry in pendingPayments.entries)
                      _PendingPaymentPanel(
                        id: entry.key,
                        pending: entry.value,
                        disabled: busyAction != null,
                        onRetry: () => onRetryPayment(entry.key),
                      ),
                  ],
                ),
                _ReminderRowKind.empty => const _EmptyReminderCard(),
                _ReminderRowKind.section => _ReminderSectionLabel(
                  title: row.title!,
                  count: row.count!,
                  readOnly: row.readOnly,
                ),
                _ReminderRowKind.item => _ReminderCard(
                  reminder: row.reminder!,
                  busyAction: busyAction,
                  readOnly: row.readOnly,
                  onCalendar: () => onCalendar(row.reminder!),
                  onToggle: () => onToggle(row.reminder!),
                  onEdit: () => onEdit(row.reminder!),
                  onDelete: () => onDelete(row.reminder!),
                  onRecordPayment: () => onRecordPayment(row.reminder!),
                ),
              },
            );
          },
        ),
      ),
    );
  }

  List<_ReminderRow> _buildRows() {
    if (dashboard.reminders.isEmpty) {
      return [
        if (errorMessage != null) const _ReminderRow(_ReminderRowKind.error),
        if (pendingPayments.isNotEmpty)
          const _ReminderRow(_ReminderRowKind.pending),
        const _ReminderRow(_ReminderRowKind.summary),
        const _ReminderRow(_ReminderRowKind.empty),
      ];
    }
    return [
      if (errorMessage != null) const _ReminderRow(_ReminderRowKind.error),
      if (pendingPayments.isNotEmpty)
        const _ReminderRow(_ReminderRowKind.pending),
      const _ReminderRow(_ReminderRowKind.summary),
      ..._sectionRows('进行中', dashboard.activeReminders),
      ..._sectionRows('已暂停', dashboard.inactiveReminders),
      ..._sectionRows('已还清', dashboard.paidOffReminders, readOnly: true),
    ];
  }

  List<_ReminderRow> _sectionRows(
    String title,
    List<ReminderItem> reminders, {
    bool readOnly = false,
  }) {
    if (reminders.isEmpty) {
      return const [];
    }
    return [
      _ReminderRow(
        _ReminderRowKind.section,
        title: title,
        count: reminders.length,
        readOnly: readOnly,
      ),
      for (final reminder in reminders)
        _ReminderRow(
          _ReminderRowKind.item,
          reminder: reminder,
          readOnly: readOnly,
        ),
    ];
  }
}

class _ReminderRow {
  const _ReminderRow(
    this.kind, {
    this.title,
    this.count,
    this.reminder,
    this.readOnly = false,
  });

  final _ReminderRowKind kind;
  final String? title;
  final int? count;
  final ReminderItem? reminder;
  final bool readOnly;
}

enum _ReminderRowKind { error, pending, summary, empty, section, item }

enum _ReminderMenuAction { none, calendar, payment, edit, toggle, delete }

class _PendingPaymentPanel extends StatelessWidget {
  const _PendingPaymentPanel({
    required this.id,
    required this.pending,
    required this.disabled,
    required this.onRetry,
  });

  final String id;
  final PendingReminderPayment pending;
  final bool disabled;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final request = pending.request;
    final spending = request.consumptionAmount;
    return PremiumSurface(
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('上次付款结果未确认，原金额、账户及消费口径已锁定。'),
          const SizedBox(height: 6),
          Text(
            '实际付款 ${_formatMoney(request.amount)} · 计入消费 ${spending == null ? '待确认' : _formatMoney(spending)}',
          ),
          if (request.spendingPolicyVersion == 0)
            const Text('按原请求确认旧版付款，不转换为新口径。'),
          TextButton(
            key: ValueKey('reminder-payment-retry-$id'),
            onPressed: disabled || pending.saving ? null : onRetry,
            child: Text(pending.saving ? '确认中…' : '重试确认上次付款'),
          ),
        ],
      ),
    );
  }
}

class _ReminderErrorView extends StatelessWidget {
  const _ReminderErrorView({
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
      const _ReminderErrorRow(SizedBox(height: 48)),
      _ReminderErrorRow(AppErrorView(message: message, onRetry: onRetry), 0),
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

class _ReminderErrorRow {
  const _ReminderErrorRow(this.child, [this.bottomSpacing = 0]);

  final Widget child;
  final double bottomSpacing;
}

class _MessagePanel extends StatelessWidget {
  const _MessagePanel({required this.message, this.onRetry});

  final String message;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: colorScheme.errorContainer,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Row(
          children: [
            Icon(Icons.error_outline, color: colorScheme.onErrorContainer),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                message,
                style: TextStyle(color: colorScheme.onErrorContainer),
              ),
            ),
            if (onRetry != null) ...[
              const SizedBox(width: 8),
              TextButton(
                key: const ValueKey('reminder-attachment-retry'),
                onPressed: onRetry,
                child: const Text('重试附件'),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _DebtSummaryCard extends StatelessWidget {
  const _DebtSummaryCard({required this.summary});

  final DebtSummary summary;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final progress = math.min(summary.progress, 100) / 100;

    return PremiumSurface(
      accentColor: colorScheme.primary,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '还款进度',
                  style: Theme.of(context).textTheme.titleMedium
                      ?.copyWith(fontWeight: FontWeight.w900),
                ),
              ),
              Text(
                '${summary.progress.toStringAsFixed(1)}%',
                style: Theme.of(context).textTheme.titleLarge?.copyWith(
                  fontWeight: FontWeight.w900,
                  color: colorScheme.primary,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          LinearProgressIndicator(
            value: progress,
            minHeight: 6,
            borderRadius: BorderRadius.circular(999),
            backgroundColor: colorScheme.surfaceContainerHighest,
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: _DebtMiniStat(
                  label: '待还',
                  value: _formatMoney(summary.totalDebt),
                  color: colorScheme.error,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _DebtMiniStat(
                  label: '已还',
                  value: _formatMoney(summary.totalPaid),
                  color: colorScheme.primary,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _DebtMiniStat(
                  label: '本金',
                  value: _formatMoney(summary.totalPrincipal),
                  color: colorScheme.secondary,
                ),
              ),
            ],
          ),
          if (summary.nextPaymentName.isNotEmpty) ...[
            const SizedBox(height: 12),
            _NextPaymentBanner(summary: summary),
          ],
        ],
      ),
    );
  }
}

class _DebtMiniStat extends StatelessWidget {
  const _DebtMiniStat({
    required this.label,
    required this.value,
    required this.color,
  });

  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: colorScheme.onSurfaceVariant,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 2),
        Text(
          value,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context).textTheme.titleSmall?.copyWith(
            color: color,
            fontWeight: FontWeight.w900,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}

class _NextPaymentBanner extends StatelessWidget {
  const _NextPaymentBanner({required this.summary});

  final DebtSummary summary;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: colorScheme.primary.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: colorScheme.primary.withValues(alpha: 0.18)),
      ),
      child: Row(
        children: [
          Icon(Icons.event_available_outlined, color: colorScheme.primary),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              summary.daysUntilNext == 0
                  ? '今天还款：${summary.nextPaymentName}'
                  : '${summary.daysUntilNext} 天后还款：${summary.nextPaymentName}',
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: colorScheme.onSurface,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ReminderSectionLabel extends StatelessWidget {
  const _ReminderSectionLabel({
    required this.title,
    required this.count,
    required this.readOnly,
  });

  final String title;
  final int count;
  final bool readOnly;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Row(
      children: [
        Expanded(
          child: Text(
            title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.titleSmall?.copyWith(
              color: colorScheme.onSurface,
              fontWeight: FontWeight.w800,
            ),
          ),
        ),
        const SizedBox(width: 8),
        Text(
          '$count',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context).textTheme.labelMedium?.copyWith(
            color: colorScheme.onSurfaceVariant,
            fontWeight: FontWeight.w800,
          ),
        ),
      ],
    );
  }
}

class _ReminderCard extends ConsumerStatefulWidget {
  const _ReminderCard({
    required this.reminder,
    required this.busyAction,
    required this.onCalendar,
    required this.onToggle,
    required this.onEdit,
    required this.onDelete,
    required this.onRecordPayment,
    required this.readOnly,
  });

  final ReminderItem reminder;
  final String? busyAction;
  final VoidCallback onCalendar;
  final VoidCallback onToggle;
  final VoidCallback onEdit;
  final VoidCallback onDelete;
  final VoidCallback onRecordPayment;
  final bool readOnly;

  @override
  ConsumerState<_ReminderCard> createState() => _ReminderCardState();
}

class _ReminderCardState extends ConsumerState<_ReminderCard> {
  bool _expanded = false;
  void _onMenuSelected(_ReminderMenuAction action) {
    switch (action) {
      case _ReminderMenuAction.calendar:
        widget.onCalendar();
        return;
      case _ReminderMenuAction.payment:
        widget.onRecordPayment();
        return;
      case _ReminderMenuAction.edit:
        widget.onEdit();
        return;
      case _ReminderMenuAction.toggle:
        widget.onToggle();
        return;
      case _ReminderMenuAction.delete:
        widget.onDelete();
        return;
      case _ReminderMenuAction.none:
        return;
    }
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final reminder = widget.reminder;
    final days = reminder.daysUntilPayment(DateTime.now());
    final busy =
        widget.busyAction == 'toggle-${reminder.id}' ||
        widget.busyAction == 'delete-${reminder.id}' ||
        widget.busyAction == 'payment-${reminder.id}';
    final accentColor = days <= reminder.advanceDays
        ? financeColors.warning
        : colorScheme.primary;
    final reminderColor = _parseReminderColor(reminder.color, accentColor);
    final dueText = days == 0 ? '今天还款' : '每月 ${reminder.paymentDay} 日，$days 天后';
    final statusLabel = reminder.paidOffAt != null
        ? '已还清'
        : !reminder.isEnabled
        ? '已暂停'
        : days <= reminder.advanceDays
        ? '临近还款'
        : '进行中';
    final statusColor = reminder.paidOffAt != null
        ? financeColors.income
        : !reminder.isEnabled
        ? colorScheme.outline
        : days <= reminder.advanceDays
        ? financeColors.warning
        : reminderColor;

    return Semantics(
      label:
          '${reminder.displayName}，${reminder.loanTypeLabel}，$statusLabel，待还${_formatMoney(reminder.currentBalance ?? 0)}，$dueText',
      button: false,
      child: Container(
        key: ValueKey('reminder-card-${reminder.id}'),
        padding: const EdgeInsets.symmetric(vertical: 12),
        decoration: BoxDecoration(
          border: Border(bottom: BorderSide(color: colorScheme.outlineVariant)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        reminder.displayName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w900),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        [
                          reminder.loanTypeLabel,
                          dueText,
                          if (statusLabel != '进行中') statusLabel,
                        ].join(' · '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.bodySmall
                            ?.copyWith(color: colorScheme.outline),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      '待还 ${_formatMoney(reminder.currentBalance ?? 0)}',
                      style: Theme.of(context).textTheme.titleSmall?.copyWith(
                        color: statusColor,
                        fontWeight: FontWeight.w900,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
                const SizedBox(width: 4),
                if (busy)
                  const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                else
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        key: ValueKey('reminder-toggle-details-${reminder.id}'),
                        tooltip: _expanded
                            ? '收起${reminder.name}详情'
                            : '展开${reminder.name}详情',
                        onPressed: () => setState(() {
                          _expanded = !_expanded;
                        }),
                        icon: Icon(_expanded ? Icons.remove : Icons.add),
                        padding: EdgeInsets.zero,
                        visualDensity: VisualDensity.compact,
                      ),
                      if (_expanded)
                        PopupMenuButton<_ReminderMenuAction>(
                          key: ValueKey('reminder-more-menu-${reminder.id}'),
                          icon: const Icon(
                            Icons.more_horiz,
                            size: 20,
                            semanticLabel: '提醒操作',
                          ),
                          tooltip: '提醒操作',
                          onSelected: (action) {
                            if (identical(widget.reminder, reminder)) {
                              _onMenuSelected(action);
                            }
                          },
                          itemBuilder: (context) => [
                            if (!widget.readOnly && reminder.principal != null)
                              PopupMenuItem<_ReminderMenuAction>(
                                value: _ReminderMenuAction.payment,
                                key: ValueKey(
                                  'reminder-action-payment-${reminder.id}',
                                ),
                                child: ListTile(
                                  contentPadding: EdgeInsets.zero,
                                  leading: const Icon(
                                    Icons.payments_outlined,
                                    size: 16,
                                  ),
                                  title: const Text('记录还款'),
                                ),
                              ),
                            if (!widget.readOnly &&
                                ReminderCalendar.preview(
                                      reminder,
                                      DateTime.now(),
                                    ) !=
                                    null)
                              const PopupMenuItem<_ReminderMenuAction>(
                                value: _ReminderMenuAction.calendar,
                                child: ListTile(
                                  contentPadding: EdgeInsets.zero,
                                  leading: Icon(
                                    Icons.event_available_outlined,
                                    size: 16,
                                  ),
                                  title: Text('导出日历'),
                                ),
                              ),
                            if (!widget.readOnly)
                              PopupMenuItem<_ReminderMenuAction>(
                                value: _ReminderMenuAction.edit,
                                key: ValueKey(
                                  'reminder-action-edit-${reminder.id}',
                                ),
                                child: ListTile(
                                  contentPadding: EdgeInsets.zero,
                                  leading: const Icon(
                                    Icons.edit_outlined,
                                    size: 16,
                                  ),
                                  title: const Text('编辑'),
                                ),
                              ),
                            PopupMenuItem<_ReminderMenuAction>(
                              value: _ReminderMenuAction.toggle,
                              key: ValueKey(
                                'reminder-action-toggle-${reminder.id}',
                              ),
                              child: ListTile(
                                contentPadding: EdgeInsets.zero,
                                leading: Icon(
                                  reminder.isEnabled
                                      ? Icons.pause_circle_outline
                                      : Icons.play_circle_outline,
                                  size: 16,
                                ),
                                title: Text(
                                  reminder.isEnabled ? '暂停提醒' : '启用提醒',
                                ),
                              ),
                            ),
                            PopupMenuItem<_ReminderMenuAction>(
                              value: _ReminderMenuAction.delete,
                              key: ValueKey(
                                'reminder-action-delete-${reminder.id}',
                              ),
                              child: ListTile(
                                contentPadding: EdgeInsets.zero,
                                leading: const Icon(
                                  Icons.delete_outline,
                                  size: 16,
                                ),
                                title: const Text('删除'),
                              ),
                            ),
                          ],
                        ),
                    ],
                  ),
              ],
            ),
            if (_expanded && reminder.principal != null) ...[
              _ReminderProgressLine(
                key: ValueKey('reminder-details-${reminder.id}'),
                progress: reminder.progress,
                color: accentColor,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _ReminderProgressLine extends StatelessWidget {
  const _ReminderProgressLine({
    super.key,
    required this.progress,
    required this.color,
  });

  final double progress;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final clamped = (progress / 100).clamp(0.0, 1.0);
    return Row(
      children: [
        Expanded(
          child: ClipRRect(
            borderRadius: BorderRadius.circular(999),
            child: LinearProgressIndicator(
              value: clamped,
              minHeight: 5,
              backgroundColor: Theme.of(context)
                  .colorScheme
                  .surfaceContainerHighest,
              color: color,
            ),
          ),
        ),
        const SizedBox(width: 10),
        Text(
          '${progress.toStringAsFixed(0)}%',
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: Theme.of(context).colorScheme.onSurfaceVariant,
            fontWeight: FontWeight.w800,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}

class _EmptyReminderCard extends StatelessWidget {
  const _EmptyReminderCard();

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Padding(
      padding: EdgeInsets.symmetric(vertical: 18),
      child: PremiumSurface(
        accentColor: colorScheme.primary,
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            DecoratedBox(
              decoration: BoxDecoration(
                color: colorScheme.primary.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(14),
              ),
              child: SizedBox.square(
                dimension: 42,
                child: Icon(
                  Icons.notifications_none_outlined,
                  size: 20,
                  color: colorScheme.primary,
                ),
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    '还没有负债提醒',
                    style: Theme.of(context).textTheme.titleMedium
                        ?.copyWith(fontWeight: FontWeight.w900),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    '右上角添加',
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: colorScheme.onSurfaceVariant,
                      height: 1.4,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

Future<_ReminderFormResult?> _showReminderFormDialog({
  required BuildContext context,
  required List<Account> debtAccounts,
  ReminderItem? reminder,
}) {
  return showDialog<_ReminderFormResult>(
    context: context,
    builder: (context) =>
        _ReminderFormDialog(reminder: reminder, debtAccounts: debtAccounts),
  );
}

class _ReminderFormDialog extends StatefulWidget {
  const _ReminderFormDialog({required this.debtAccounts, this.reminder});

  final ReminderItem? reminder;
  final List<Account> debtAccounts;

  @override
  State<_ReminderFormDialog> createState() => _ReminderFormDialogState();
}

class _ReminderFormDialogState extends State<_ReminderFormDialog> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _nameController;
  late final TextEditingController _paymentDayController;
  late final TextEditingController _billingDayController;
  late final TextEditingController _advanceDaysController;
  late final TextEditingController _amountController;
  late final TextEditingController _principalController;
  late final TextEditingController _currentBalanceController;
  late final TextEditingController _interestRateController;
  late final TextEditingController _remarkController;
  late String _loanType;
  late String _color;
  String? _accountId;
  String? _principalSpendingMode;
  bool _showMoreDetails = false;
  late List<LedgerAttachment> _attachments;
  List<PendingAttachmentFile> _pendingAttachmentFiles = const [];

  @override
  void initState() {
    super.initState();
    final reminder = widget.reminder;
    final request = reminder == null
        ? const ReminderFormRequest(
            name: '',
            loanType: 'credit_card',
            paymentDay: 1,
            advanceDays: 3,
          )
        : ReminderFormRequest.fromReminder(reminder);

    _nameController = TextEditingController(text: request.name);
    _paymentDayController = TextEditingController(
      text: request.paymentDay.toString(),
    );
    _billingDayController = TextEditingController(
      text: _formatOptionalInt(request.billingDay),
    );
    _advanceDaysController = TextEditingController(
      text: request.advanceDays.toString(),
    );
    _amountController = TextEditingController(
      text: _formatOptionalNumber(request.amount),
    );
    _principalController = TextEditingController(
      text: _formatOptionalNumber(request.principal),
    );
    _currentBalanceController = TextEditingController(
      text: _formatOptionalNumber(request.currentBalance),
    );
    _interestRateController = TextEditingController(
      text: _formatOptionalNumber(request.interestRate),
    );
    _remarkController = TextEditingController(text: request.remark);
    _loanType = request.loanType;
    _principalSpendingMode = request.principalSpendingMode;
    _color = request.color;
    _attachments = decodeAttachmentPaths(request.evidence)
        .map(LedgerAttachment.fromPath)
        .toList();
    _showMoreDetails = false;
    final accountId = request.accountId;
    _accountId =
        accountId != null &&
            widget.debtAccounts.any((account) => account.id == accountId)
        ? accountId
        : null;
  }

  @override
  void dispose() {
    _nameController.dispose();
    _paymentDayController.dispose();
    _billingDayController.dispose();
    _advanceDaysController.dispose();
    _amountController.dispose();
    _principalController.dispose();
    _currentBalanceController.dispose();
    _interestRateController.dispose();
    _remarkController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.reminder == null ? '新增负债提醒' : '编辑负债提醒'),
      content: SizedBox(
        width: 520,
        child: SingleChildScrollView(
          child: Form(
            key: _formKey,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: _loanType,
                  decoration: const InputDecoration(
                    labelText: '分期类型',
                    border: OutlineInputBorder(),
                  ),
                  items: const [
                    DropdownMenuItem(value: 'credit_card', child: Text('信用卡')),
                    DropdownMenuItem(value: 'mortgage', child: Text('房贷')),
                    DropdownMenuItem(value: 'car_loan', child: Text('车贷')),
                    DropdownMenuItem(
                      value: 'consumer_loan',
                      child: Text('消费贷'),
                    ),
                    DropdownMenuItem(value: 'other', child: Text('其他')),
                  ],
                  onChanged: (value) {
                    if (value == null) {
                      return;
                    }
                    setState(() {
                      _loanType = value;
                      _color = _loanTypeColor(value);
                    });
                  },
                ),
                const SizedBox(height: 12),
                if (widget.debtAccounts.isNotEmpty) ...[
                  DropdownButtonFormField<String>(
                    initialValue: _accountId,
                    decoration: const InputDecoration(
                      labelText: '关联负债账户',
                      border: OutlineInputBorder(),
                    ),
                    items: [
                      const DropdownMenuItem(value: '', child: Text('不关联账户')),
                      for (final account in widget.debtAccounts)
                        DropdownMenuItem(
                          value: account.id,
                          child: Text(account.name),
                        ),
                    ],
                    onChanged: (value) {
                      setState(() {
                        _accountId = value == null || value.isEmpty
                            ? null
                            : value;
                      });
                    },
                  ),
                  const SizedBox(height: 12),
                ],
                TextFormField(
                  controller: _nameController,
                  decoration: const InputDecoration(
                    labelText: '分期名称',
                    border: OutlineInputBorder(),
                  ),
                  validator: (value) {
                    if ((value ?? '').trim().isEmpty) {
                      return '请输入名称';
                    }
                    return null;
                  },
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  key: const ValueKey('reminder-principal-default'),
                  initialValue: _principalSpendingMode ?? '',
                  isExpanded: true,
                  decoration: const InputDecoration(
                    labelText: '新付款本金消费默认',
                    helperText: '仅用于新付款；不根据关联账户推断，不改变历史',
                    helperMaxLines: 2,
                    border: OutlineInputBorder(),
                  ),
                  items: const [
                    DropdownMenuItem(value: '', child: Text('未确认，付款时选择')),
                    DropdownMenuItem(
                      value: 'repayment',
                      child: Text('偿还本金，不计消费'),
                    ),
                    DropdownMenuItem(
                      value: 'on_payment',
                      child: Text('付款时确认本金消费'),
                    ),
                  ],
                  onChanged: (value) =>
                      setState(() => _principalSpendingMode = value),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextFormField(
                        controller: _paymentDayController,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(
                          labelText: '还款日',
                          border: OutlineInputBorder(),
                        ),
                        validator: _validateDay,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextFormField(
                        controller: _billingDayController,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(
                          labelText: '账单日',
                          border: OutlineInputBorder(),
                        ),
                        validator: _validateOptionalDay,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextFormField(
                        controller: _principalController,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        decoration: const InputDecoration(
                          labelText: '分期总额',
                          prefixText: '¥ ',
                          border: OutlineInputBorder(),
                        ),
                        validator: _validateOptionalAmount,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextFormField(
                        controller: _currentBalanceController,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        decoration: const InputDecoration(
                          labelText: '当前欠款',
                          prefixText: '¥ ',
                          border: OutlineInputBorder(),
                        ),
                        validator: _validateOptionalAmount,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextFormField(
                        controller: _amountController,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        decoration: const InputDecoration(
                          labelText: '每月还款',
                          prefixText: '¥ ',
                          border: OutlineInputBorder(),
                        ),
                        validator: _validateOptionalAmount,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextFormField(
                        controller: _advanceDaysController,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(
                          labelText: '提前提醒',
                          border: OutlineInputBorder(),
                        ),
                        validator: _validateAdvanceDays,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Align(
                  alignment: Alignment.centerRight,
                  child: IconButton(
                    key: const ValueKey('reminder-more-details'),
                    onPressed: () =>
                        setState(() => _showMoreDetails = !_showMoreDetails),
                    icon: Icon(
                      _showMoreDetails
                          ? Icons.remove_rounded
                          : Icons.add_rounded,
                    ),
                    tooltip: _showMoreDetails ? '收起更多负债信息' : '展开更多负债信息',
                  ),
                ),
                if (_showMoreDetails) ...[
                  const SizedBox(height: 8),
                  TextFormField(
                    controller: _interestRateController,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: const InputDecoration(
                      labelText: '利率',
                      suffixText: '%',
                      border: OutlineInputBorder(),
                    ),
                    validator: _validateOptionalAmount,
                  ),
                  const SizedBox(height: 12),
                  TextFormField(
                    controller: _remarkController,
                    decoration: const InputDecoration(
                      labelText: '备注',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  AttachmentPickerField(
                    attachments: _attachments,
                    pendingFiles: _pendingAttachmentFiles,
                    onAttachmentsChanged: (attachments) {
                      setState(() => _attachments = attachments);
                    },
                    onPendingFilesChanged: (files) {
                      setState(() => _pendingAttachmentFiles = files);
                    },
                  ),
                ],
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
        FilledButton(onPressed: _submit, child: const Text('保存提醒')),
      ],
    );
  }

  String? _validateDay(String? value) {
    final day = int.tryParse(value?.trim() ?? '');
    if (day == null || day < 1 || day > 31) {
      return '请输入 1-31';
    }
    return null;
  }

  String? _validateOptionalDay(String? value) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) {
      return null;
    }
    return _validateDay(text);
  }

  String? _validateAdvanceDays(String? value) {
    final days = int.tryParse(value?.trim() ?? '');
    if (days == null || days < 0 || days > 30) {
      return '请输入 0-30';
    }
    return null;
  }

  String? _validateOptionalAmount(String? value) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) {
      return null;
    }
    final amount = double.tryParse(text);
    if (amount == null || amount < 0) {
      return '请输入有效金额';
    }
    return null;
  }

  void _submit() {
    if (!(_formKey.currentState?.validate() ?? false)) {
      return;
    }

    final principal = _parseOptionalAmount(_principalController.text);
    final currentBalance =
        _parseOptionalAmount(_currentBalanceController.text) ?? principal;

    Navigator.of(context).pop(
      _ReminderFormResult(
        request: ReminderFormRequest(
          name: _nameController.text.trim(),
          accountId: _accountId,
          loanType: _loanType,
          paymentDay: int.parse(_paymentDayController.text.trim()),
          billingDay: _parseOptionalInt(_billingDayController.text),
          advanceDays: int.parse(_advanceDaysController.text.trim()),
          amount: _parseOptionalAmount(_amountController.text),
          principal: principal,
          currentBalance: currentBalance,
          interestRate: _parseOptionalAmount(_interestRateController.text),
          color: _color,
          remark: _remarkController.text.trim(),
          evidence: _encodeAttachmentEvidence(_attachments),
          principalSpendingMode: _principalSpendingMode,
        ),
        attachments: _attachments,
        pendingFiles: _pendingAttachmentFiles,
      ),
    );
  }
}

class _ReminderFormResult {
  const _ReminderFormResult({
    required this.request,
    required this.attachments,
    required this.pendingFiles,
  });

  final ReminderFormRequest request;
  final List<LedgerAttachment> attachments;
  final List<PendingAttachmentFile> pendingFiles;
}

String _encodeAttachmentEvidence(List<LedgerAttachment> attachments) {
  return encodeAttachmentPaths(attachments.map((item) => item.path).toList());
}

Future<ReminderPaymentRequest?> _showPaymentDialog({
  required BuildContext context,
  required ReminderItem reminder,
  required List<Account> paymentAccounts,
}) {
  return showDialog<ReminderPaymentRequest>(
    context: context,
    builder: (context) =>
        _PaymentDialog(reminder: reminder, paymentAccounts: paymentAccounts),
  );
}

class _PaymentDialog extends StatefulWidget {
  const _PaymentDialog({required this.reminder, required this.paymentAccounts});

  final ReminderItem reminder;
  final List<Account> paymentAccounts;

  @override
  State<_PaymentDialog> createState() => _PaymentDialogState();
}

class _PaymentDialogState extends State<_PaymentDialog> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _amountController;
  late final TextEditingController _principalController;
  late final TextEditingController _interestController;
  String? _accountId;
  String? _principalSpendingMode;
  String _interestSpendingMode = 'new_expense';
  bool _interestConfirmed = false;
  String? _splitError;

  @override
  void initState() {
    super.initState();
    final amount =
        widget.reminder.amount ?? widget.reminder.currentBalance ?? 0;
    _amountController = TextEditingController(
      text: amount == 0 ? '' : amount.toStringAsFixed(2),
    );
    _principalController = TextEditingController();
    _interestController = TextEditingController();
    _principalSpendingMode = widget.reminder.principalSpendingMode;
    for (final controller in [
      _amountController,
      _principalController,
      _interestController,
    ]) {
      controller.addListener(_amountChanged);
    }
    _accountId = widget.paymentAccounts.isEmpty
        ? null
        : widget.paymentAccounts.first.id;
  }

  void _amountChanged() {
    setState(() => _splitError = null);
  }

  ReminderPaymentRequest? get _preview {
    try {
      return _requestFromForm();
    } on ApiException {
      return null;
    }
  }

  ReminderPaymentRequest _requestFromForm() {
    return ReminderPaymentRequest.newPayment(
      amount: double.tryParse(_amountController.text.trim()) ?? double.nan,
      accountId: _accountId,
      principalAmount: _parseOptionalAmount(_principalController.text),
      interestAmount: _parseOptionalAmount(_interestController.text),
      principalSpendingMode: _principalSpendingMode,
      interestSpendingMode: _interestSpendingMode,
    );
  }

  @override
  void dispose() {
    _amountController.dispose();
    _principalController.dispose();
    _interestController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text('记录还款：${widget.reminder.displayName}'),
      content: widget.paymentAccounts.isEmpty
          ? const Text('补充还款账户')
          : ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: SingleChildScrollView(
                child: Form(
                  key: _formKey,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      TextFormField(
                        controller: _amountController,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        decoration: const InputDecoration(
                          labelText: '还款总额',
                          prefixText: '¥ ',
                          border: OutlineInputBorder(),
                        ),
                        validator: _validatePositiveAmount,
                      ),
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        initialValue: _accountId,
                        decoration: const InputDecoration(
                          labelText: '还款账户',
                          border: OutlineInputBorder(),
                        ),
                        items: [
                          for (final account in widget.paymentAccounts)
                            DropdownMenuItem(
                              value: account.id,
                              child: Text(account.name),
                            ),
                        ],
                        onChanged: (value) =>
                            setState(() => _accountId = value),
                        validator: (value) =>
                            value == null || value.isEmpty ? '请选择付款账户' : null,
                      ),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          Expanded(
                            child: TextFormField(
                              controller: _principalController,
                              keyboardType:
                                  const TextInputType.numberWithOptions(
                                    decimal: true,
                                  ),
                              decoration: const InputDecoration(
                                labelText: '本金',
                                border: OutlineInputBorder(),
                              ),
                              validator: _validateOptionalAmount,
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TextFormField(
                              controller: _interestController,
                              keyboardType:
                                  const TextInputType.numberWithOptions(
                                    decimal: true,
                                  ),
                              decoration: const InputDecoration(
                                labelText: '利息',
                                border: OutlineInputBorder(),
                              ),
                              validator: _validateOptionalAmount,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        key: const ValueKey('payment-principal-mode'),
                        initialValue: _principalSpendingMode ?? '',
                        isExpanded: true,
                        decoration: const InputDecoration(
                          labelText: '本次本金消费口径',
                          border: OutlineInputBorder(),
                        ),
                        items: const [
                          DropdownMenuItem(
                            value: '',
                            child: Text('请选择，不根据账户推断'),
                          ),
                          DropdownMenuItem(
                            value: 'repayment',
                            child: Text('偿还本金，不计消费'),
                          ),
                          DropdownMenuItem(
                            value: 'on_payment',
                            child: Text('付款时确认本金消费'),
                          ),
                        ],
                        validator: (value) =>
                            value == null || value.isEmpty ? '请选择本金消费口径' : null,
                        onChanged: (value) =>
                            setState(() => _principalSpendingMode = value),
                      ),
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        key: const ValueKey('payment-interest-mode'),
                        initialValue: _interestSpendingMode,
                        isExpanded: true,
                        decoration: const InputDecoration(
                          labelText: '本次利息消费口径',
                          border: OutlineInputBorder(),
                        ),
                        items: const [
                          DropdownMenuItem(
                            value: 'new_expense',
                            child: Text('新增利息支出（默认）'),
                          ),
                          DropdownMenuItem(
                            value: 'already_recorded',
                            child: Text('已记支出，不重复计入'),
                          ),
                        ],
                        onChanged: (value) => setState(() {
                          _interestSpendingMode = value ?? 'new_expense';
                          _interestConfirmed = false;
                        }),
                      ),
                      if (_interestSpendingMode == 'already_recorded')
                        FormField<bool>(
                          validator: (_) =>
                              _interestConfirmed ? null : '请确认这笔利息已计入支出',
                          builder: (field) => Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              CheckboxListTile(
                                key: const ValueKey('payment-interest-confirm'),
                                contentPadding: EdgeInsets.zero,
                                value: _interestConfirmed,
                                title: const Text('我确认这笔利息已计入支出'),
                                controlAffinity:
                                    ListTileControlAffinity.leading,
                                onChanged: (value) => setState(() {
                                  _interestConfirmed = value ?? false;
                                  field.didChange(_interestConfirmed);
                                }),
                              ),
                              if (field.errorText != null)
                                Text(
                                  field.errorText!,
                                  style: TextStyle(
                                    color: Theme.of(context).colorScheme.error,
                                  ),
                                ),
                            ],
                          ),
                        ),
                      const SizedBox(height: 12),
                      if (_preview?.consumptionAmount != null)
                        Text(
                          '实际付款 ${_formatMoney(_preview!.amount)} · 计入消费 ${_formatMoney(_preview!.consumptionAmount!)}',
                        ),
                      const SizedBox(height: 8),
                      const Text('提交前确认服务支持新口径；未确认时不会自动按旧口径付款。'),
                      if (_splitError != null)
                        Text(
                          _splitError!,
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                          ),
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
          onPressed: widget.paymentAccounts.isEmpty ? null : _submit,
          child: const Text('确认还款'),
        ),
      ],
    );
  }

  String? _validatePositiveAmount(String? value) {
    final amount = double.tryParse(value?.trim() ?? '');
    if (amount == null || !amount.isFinite || amount <= 0) {
      return '请输入大于 0 的金额';
    }
    return null;
  }

  String? _validateOptionalAmount(String? value) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) {
      return null;
    }
    final amount = double.tryParse(text);
    if (amount == null || !amount.isFinite || amount < 0) {
      return '请输入有效金额';
    }
    return null;
  }

  void _submit() {
    if (!(_formKey.currentState?.validate() ?? false)) {
      return;
    }

    try {
      final request = _requestFromForm();
      final remaining = widget.reminder.currentBalance;
      if (remaining != null &&
          (request.principalAmount! * 100).round() >
              (remaining * 100).round()) {
        setState(() => _splitError = '还款本金不能超过待还本金');
        return;
      }
      Navigator.of(context).pop(request);
    } on ApiException catch (error) {
      setState(() => _splitError = error.message);
    }
  }
}

double? _parseOptionalAmount(String value) {
  final text = value.trim();
  if (text.isEmpty) {
    return null;
  }
  return double.tryParse(text);
}

int? _parseOptionalInt(String value) {
  final text = value.trim();
  if (text.isEmpty) {
    return null;
  }
  return int.tryParse(text);
}

String _formatOptionalNumber(double? value) {
  if (value == null) {
    return '';
  }
  return value.toStringAsFixed(2);
}

String _formatOptionalInt(int? value) {
  if (value == null) {
    return '';
  }
  return value.toString();
}

String _loanTypeColor(String loanType) {
  return switch (loanType) {
    'credit_card' => '#3B82F6',
    'mortgage' => '#10B981',
    'car_loan' => '#F59E0B',
    'consumer_loan' => '#8B5CF6',
    _ => '#6B7280',
  };
}

Color _parseReminderColor(String value, Color fallback) {
  final hex = value.replaceFirst('#', '');
  final colorValue = int.tryParse(hex.length == 6 ? 'FF$hex' : hex, radix: 16);
  return colorValue == null ? fallback : Color(colorValue);
}

String _formatMoney(double value) {
  return formatMoney(value);
}
