import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../application/template_write.dart';

class TemplateApplySheet extends ConsumerStatefulWidget {
  const TemplateApplySheet({
    super.key,
    required this.write,
    required this.target,
    required this.amount,
    required this.onSuccess,
  });
  final TemplateWriteSession write;
  final TemplateTarget target;
  final double? amount;
  final VoidCallback onSuccess;

  @override
  ConsumerState<TemplateApplySheet> createState() => _TemplateApplySheetState();
}

class _TemplateApplySheetState extends ConsumerState<TemplateApplySheet> {
  late final TextEditingController _amount;
  late DateTime _date;
  String? _amountError;
  String? _timeError;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final saved = widget.write.pending?.request;
    final amount = saved?.amount ?? widget.amount ?? 0;
    _amount = TextEditingController(
      text: amount > 0
          ? amount.toString().replaceFirst(RegExp(r'\.0$'), '')
          : '',
    );
    final now = DateTime.now();
    _date =
        saved?.transactionDate?.toLocal() ??
        DateTime(now.year, now.month, now.day, now.hour, now.minute);
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  Future<void> _pick(bool day) async {
    FocusScope.of(context).unfocus();
    var date = _date;
    var time = TimeOfDay.fromDateTime(date);
    if (day) {
      final selected = await showDatePicker(
        context: context,
        initialDate: date,
        firstDate: DateTime(1),
        lastDate: DateTime(9999, 12, 31),
      );
      if (selected == null) return;
      date = selected;
    } else {
      final selected = await showTimePicker(
        context: context,
        initialTime: time,
      );
      if (selected == null) return;
      time = selected;
    }
    if (!mounted) return;
    final result = DateTime(
      date.year,
      date.month,
      date.day,
      time.hour,
      time.minute,
    );
    setState(() {
      if (!DateUtils.isSameDay(result, date) ||
          TimeOfDay.fromDateTime(result) != time) {
        _timeError = '所选时间无效，请重新选择';
      } else {
        _timeError = null;
        _date = result;
      }
    });
  }

  Future<void> _confirm(TemplateAttempt? displayed) async {
    if (_saving || ModalRoute.of(context)?.isCurrent != true) return;
    final write = widget.write;
    if (write != ref.read(templateWriteProvider.notifier).session ||
        write.pending != displayed) {
      return;
    }
    final amount =
        displayed?.request.amount ?? parseTemplateAmount(_amount.text);
    if (amount == null) {
      setState(() => _amountError = '请输入大于 0 的金额，最多两位小数');
      return;
    }
    if (_timeError != null) return;
    FocusScope.of(context).unfocus();
    setState(() => _saving = true);
    final terminal = write.terminal;
    final onSuccess = widget.onSuccess;
    final ok = terminal == null
        ? await write.submit(widget.target, amount, _date, displayed)
        : await write.finish();
    if (ok && (terminal == null || terminal == TemplateOutcome.confirmed)) {
      onSuccess();
    }
    if (!mounted || ref.read(templateWriteProvider.notifier).session != write) {
      return;
    }
    if (ok && ModalRoute.of(context)?.isCurrent == true) {
      Navigator.pop(context);
    } else {
      setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final write = ref.watch(templateWriteProvider);
    if (ref.read(templateWriteProvider.notifier).session != widget.write) {
      return const SafeArea(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text('会话已变更，请重新打开快捷模板'),
        ),
      );
    }
    final pending = write.pending;
    final busy = _saving || write.busy;
    final editable = !busy && pending == null && write.ready;
    final target = widget.target;
    final theme = Theme.of(context);
    final message = switch (write.terminal) {
      TemplateOutcome.conflict => '原操作内容冲突。请核对账本后结束确认，不会删除交易。',
      TemplateOutcome.deleted => '原交易已被删除。结束确认不会重新创建交易。',
      TemplateOutcome.confirmed => '已记账，仅需清理本机确认记录。',
      TemplateOutcome.rejected => '记账未通过，仅需清理本机确认记录。',
      null => pending == null ? null : '上次记账结果待确认，只能用原内容核对。',
    };
    final stamp = _date.toIso8601String();
    return SafeArea(
      top: false,
      child: Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '使用「${target.name}」',
                      style: theme.textTheme.titleLarge,
                    ),
                  ),
                  IconButton(
                    tooltip: '关闭',
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
              Text(
                '${target.type.label} · ${target.account} · ${target.category}',
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: 20),
              TextField(
                key: const ValueKey('template-apply-amount'),
                controller: _amount,
                readOnly: !editable,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: InputDecoration(
                  labelText: '本次金额',
                  prefixText: '¥ ',
                  errorText: _amountError,
                  errorMaxLines: 2,
                ),
                onChanged: (_) => setState(() => _amountError = null),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: [
                  OutlinedButton.icon(
                    onPressed: editable ? () => _pick(true) : null,
                    icon: const Icon(Icons.calendar_today_outlined, size: 18),
                    label: Text(stamp.substring(0, 10)),
                  ),
                  OutlinedButton.icon(
                    onPressed: editable ? () => _pick(false) : null,
                    icon: const Icon(Icons.schedule, size: 18),
                    label: Text(stamp.substring(11, 16)),
                  ),
                ],
              ),
              for (final text in [
                _timeError,
                message,
                write.error,
              ].whereType<String>())
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Semantics(
                    liveRegion: true,
                    child: Text(
                      text,
                      style: TextStyle(color: theme.colorScheme.onSurface),
                    ),
                  ),
                ),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: busy
                    ? null
                    : !write.ready
                    ? () => Navigator.pop(context)
                    : () => _confirm(pending),
                child: Text(
                  busy
                      ? '确认中…'
                      : !write.ready
                      ? '返回重新读取'
                      : write.terminal != null
                      ? '结束本次确认'
                      : pending == null
                      ? '确认记账'
                      : '重试确认结果',
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
