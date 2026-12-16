import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/storage/pending_write_store.dart';
import '../../../app/widgets/app_state_views.dart';
import '../application/account_adjustment_controller.dart';
import '../data/account.dart';
import '../data/account_adjustment.dart';

Future<void> showAccountAdjustment(
  BuildContext context,
  Account account,
) async {
  if (!canAdjustBalance(account)) return;
  await showModalBottomSheet<void>(
    context: context,
    useSafeArea: true,
    isScrollControlled: true,
    isDismissible: false,
    enableDrag: false,
    builder: (_) => AccountAdjustmentSheet(account: account),
  );
}

class AccountAdjustmentSheet extends ConsumerStatefulWidget {
  const AccountAdjustmentSheet({super.key, required this.account});
  final Account account;

  @override
  ConsumerState<AccountAdjustmentSheet> createState() =>
      _AdjustmentSheetState();
}

class _AdjustmentSheetState extends ConsumerState<AccountAdjustmentSheet> {
  late final AdjustmentController controller;
  late final TextEditingController actual, reason;
  int? before;
  AccountAdjustment? displayed;
  bool loading = true, failed = false;
  bool review = false, blocked = false;
  String? error;

  @override
  void initState() {
    super.initState();
    controller = ref.read(adjustmentControllerProvider(widget.account.id));
    actual = TextEditingController();
    reason = TextEditingController();
    before = adjustmentCents(widget.account.currentBalance.toString());
    restore();
  }

  Future<void> restore() async {
    try {
      await controller.restore();
      if (!mounted || controller.disposed) return;
      final saved = controller.pending;
      if (saved != null) {
        before = saved.before;
        actual.text = adjustmentText(saved.after);
        reason.text = saved.reason;
      }
      displayed = saved;
      review = saved != null;
      error = null;
      failed = false;
    } catch (_) {
      failed = true;
    }
    if (mounted) setState(() => loading = false);
  }

  @override
  void dispose() {
    actual.dispose();
    reason.dispose();
    super.dispose();
  }

  Future<void> finishReview() async {
    final shown = displayed;
    if (shown == null || controller.saving) return;
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: '结束核对',
      message: '已核对余额和明细？结束后将移除本机待确认记录，已提交的校准不会撤销。',
      confirmText: '确认结束核对',
    );
    if (!mounted || !confirmed || controller.disposed) return;
    try {
      setState(() => error = null);
      await controller.finishReview(shown);
      if (mounted) Navigator.of(context).pop();
    } catch (_) {
      if (mounted) setState(() => failed = true);
    }
  }

  Future<void> confirm(int after) async {
    if (controller.saving ||
        blocked ||
        controller.disposed ||
        !canAdjustBalance(widget.account)) {
      return;
    }
    if (displayed != controller.pending) {
      setState(() => failed = true);
      return;
    }
    if (!review) {
      FocusScope.of(context).unfocus();
      setState(() {
        review = true;
        error = null;
      });
      return;
    }
    final request =
        displayed ??
        AccountAdjustment(
          accountId: widget.account.id,
          before: before!,
          after: after,
          reason: reason.text.trim(),
        );
    setState(() {
      error = null;
    });
    try {
      await controller.submit(request);
      if (!mounted || controller.disposed) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('余额校准已确认')));
      Navigator.of(context).pop();
    } catch (cause) {
      if (!mounted || controller.disposed) return;
      setState(() {
        displayed = controller.pending;
        if (cause is SessionChangedException) {
          blocked = true;
          error = '请关闭后重新核对账本。';
          return;
        }
        if (controller.cleanupOnly) return;
        if (displayed != null && cause is! PendingWriteException) {
          if (cause is ApiException && cause.code == 42200) {
            error = '校准被拒绝。请先核对余额和明细。';
          }
          return;
        }
        if (cause is! ApiException) {
          failed = true;
          return;
        }
        blocked = const [404, 409].contains(cause.statusCode);
        review = false;
        error = cause.code == 40900
            ? '余额已变化，请关闭后核对最新余额。'
            : blocked
            ? '请关闭后核对账户和流水。'
            : '校准未提交，请检查金额和原因。';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final current = ref.watch(adjustmentControllerProvider(widget.account.id));
    if (current != controller) {
      return SafeArea(
        child: TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('账本已变更，请关闭后重新打开'),
        ),
      );
    }
    if (loading || failed) {
      return SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (loading)
                const LinearProgressIndicator()
              else ...[
                const Text('无法核对本机校准记录，已暂停提交。'),
                FilledButton(
                  onPressed: () {
                    setState(() => loading = true);
                    restore();
                  },
                  child: const Text('重新读取'),
                ),
              ],
              TextButton(
                onPressed: () => Navigator.of(context).pop(),
                child: const Text('关闭'),
              ),
            ],
          ),
        ),
      );
    }
    final after = adjustmentCents(actual.text);
    final difference = after == null || before == null
        ? null
        : adjustmentCents(adjustmentText(after - before!));
    final valid =
        difference != null &&
        difference != 0 &&
        validAdjustmentReason(reason.text.trim());
    final retry = displayed != null;
    final cleanup = controller.cleanupOnly;
    return PopScope(
      canPop: !controller.saving,
      child: SafeArea(
        child: SingleChildScrollView(
          padding: EdgeInsets.fromLTRB(
            20,
            20,
            20,
            20 + MediaQuery.viewInsetsOf(context).bottom,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                review ? '确认余额校准' : '余额校准',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 12),
              Text(
                widget.account.name,
                style: Theme.of(context).textTheme.titleMedium,
              ),
              Text(
                '${retry ? '原账面余额' : '账面余额'}　${before == null ? '无效' : '¥${adjustmentText(before!)}'}',
              ),
              if (review) ...[
                Text('实际余额　¥${adjustmentText(after!)}'),
                Text('校准原因　${reason.text.trim()}'),
                if (displayed != null)
                  SelectableText(
                    '请求编号　${displayed!.requestId}',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
              ] else ...[
                TextField(
                  controller: actual,
                  keyboardType: const TextInputType.numberWithOptions(
                    signed: true,
                    decimal: true,
                  ),
                  decoration: const InputDecoration(
                    labelText: '实际余额',
                    hintText: '0.00',
                  ),
                  onChanged: (_) => setState(() {}),
                ),
                TextField(
                  controller: reason,
                  maxLength: 500,
                  minLines: 1,
                  maxLines: 3,
                  decoration: const InputDecoration(
                    labelText: '校准原因',
                    hintText: '例如：清点现金',
                  ),
                  onChanged: (_) => setState(() {}),
                ),
              ],
              const SizedBox(height: 12),
              Semantics(
                liveRegion: true,
                child: Text(
                  difference == null
                      ? (actual.text.isEmpty ? '差额　—' : '金额或差额无效，最多两位小数')
                      : difference == 0
                      ? '余额一致，无需校准'
                      : '差额　${difference > 0 ? '+' : ''}${adjustmentText(difference)} 元',
                ),
              ),
              const Text('仅记录余额变动，不计入收支。'),
              if (error != null || (retry && !controller.saving))
                Text(
                  error ??
                      (cleanup
                          ? controller.rejected
                                ? '校准被拒绝，本机记录待清理。'
                                : '已收到校准回执，本机记录待清理。'
                          : '校准结果待确认，请用原请求重试。'),
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: !valid || blocked || controller.saving
                    ? null
                    : () => confirm(after!),
                child: Text(
                  controller.saving
                      ? (cleanup ? '清理中…' : '提交中…')
                      : cleanup
                      ? '仅清理本机记录'
                      : retry
                      ? '重试原请求'
                      : review
                      ? '确认校准'
                      : '核对差额',
                ),
              ),
              if (retry && !cleanup && !blocked && !controller.saving)
                TextButton(
                  onPressed: finishReview,
                  child: const Text('已查账，结束核对'),
                ),
              if (review && !retry && !controller.saving)
                TextButton(
                  onPressed: () => setState(() => review = false),
                  child: const Text('返回修改'),
                ),
              TextButton(
                onPressed: controller.saving
                    ? null
                    : () => Navigator.of(context).pop(),
                child: const Text('关闭'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
