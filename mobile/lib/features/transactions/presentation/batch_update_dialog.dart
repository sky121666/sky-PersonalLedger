import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/formatters/money_formatter.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../data/batch_update_repository.dart';
import '../data/transaction_models.dart';
import '../data/transaction_repository.dart';

class BatchUpdateDialog extends ConsumerStatefulWidget {
  const BatchUpdateDialog({
    super.key,
    required this.ids,
    required this.owner,
    required this.onMutation,
  });
  final List<String> ids;
  final ApiClient owner;
  final VoidCallback onMutation;

  @override
  ConsumerState<BatchUpdateDialog> createState() => _BatchUpdateDialogState();
}

class _BatchUpdateDialogState extends ConsumerState<BatchUpdateDialog> {
  late final repository = BatchUpdateRepository(
    widget.owner,
    ref.read(transactionRepositoryProvider),
  );
  List<TransactionItem> rows = [];
  BatchField field = BatchField.category;
  Map<String, String> options = {};
  final values = <String>{};
  bool clear = false, loading = false, review = false, saving = false;
  String? error;
  bool optionsFailed = false;
  bool get active =>
      mounted &&
      identical(repository.client, ref.read(ledgerApiClientProvider));
  bool get mixed => rows.any((row) => row.type != rows.first.type);

  @override
  void initState() {
    super.initState();
    if (active) {
      _load();
    } else {
      error = '账本已切换，请取消后重新选择';
    }
  }

  Future<void> _load([BatchField? next]) async {
    if (saving || loading || !active) return;
    setState(() {
      loading = true;
      error = null;
      review = false;
      options = {};
      optionsFailed = false;
      if (next != null) {
        field = next;
        values.clear();
        clear = false;
      }
    });
    try {
      if (next == null) rows = await repository.read(widget.ids, () => active);
      if (!active) return;
      if (mixed && field == BatchField.category) {
        field = BatchField.account;
        values.clear();
      }
      try {
        options = await repository.options(field, rows.first.type);
        values.removeWhere((value) => !options.containsKey(value));
      } catch (_) {
        optionsFailed = true;
        values.clear();
      }
    } catch (e) {
      error = e is ApiException ? e.message : '读取失败，请重新核对';
    } finally {
      if (active) setState(() => loading = false);
    }
  }

  Future<void> _submit() async {
    if (saving || !active || !review || error != null) return;
    final onMutation = widget.onMutation;
    setState(() => saving = true);
    try {
      final count = await repository.submit(rows, field, values.toList());
      if (mounted && active) Navigator.of(context).pop(count);
    } catch (e) {
      if (!active) return;
      setState(() {
        saving = false;
        review = false;
        error = e is ApiException && (e.statusCode == 409 || e.code == 40914)
            ? '交易已变化，整批未修改。已保留选择，请刷新后重新核对。'
            : '未能确认修改结果，已保留选择。请刷新核对后再操作。';
      });
    } finally {
      onMutation();
    }
  }

  bool _changes(TransactionItem row) => switch (field) {
    BatchField.account => row.accountId != values.single,
    BatchField.category => row.categoryId != values.single,
    BatchField.tags =>
      row.tags.toSet().length != values.length || !values.containsAll(row.tags),
  };

  @override
  Widget build(BuildContext context) {
    ref.listen(ledgerApiClientProvider, (_, _) {
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        Navigator.of(context).pop();
      }
    });
    return PopScope(
      canPop: !saving,
      child: AlertDialog(
        scrollable: true,
        insetPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 16),
        title: Text(review ? '确认修改' : '批量修改'),
        content: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              '已选 ${widget.ids.length} 笔${review ? ' · 预计修改 ${rows.where(_changes).length} 笔' : ''}',
            ),
            if (loading)
              const LinearProgressIndicator()
            else if (error != null)
              Text(
                error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              )
            else if (review) ...[
              Text(
                clear
                    ? '清空所有原标签'
                    : field == BatchField.tags
                    ? '全部原标签替换为「${values.join('、')}」'
                    : '${field.label}改为「${options[values.single]}」',
              ),
              if (field == BatchField.account) const Text('相应账户余额将重新计算'),
              for (final row in rows) ...[
                const Divider(),
                Text(
                  '${row.transactionDate.toLocal().toString().substring(0, 10)} · ${row.typeLabel} ${formatMoney(row.amount)}\n${row.category?.name ?? '未分类'} · ${row.account?.name ?? row.accountId} ${row.remark}',
                ),
                if (field == BatchField.tags)
                  Text('原标签 ${row.tags.isEmpty ? '无' : row.tags.join('、')}'),
              ],
            ] else ...[
              Wrap(
                spacing: 6,
                children: [
                  for (final item in BatchField.values)
                    ChoiceChip(
                      label: Text(item.label),
                      selected: field == item,
                      onSelected: mixed && item == BatchField.category
                          ? null
                          : (selected) {
                              if (selected) _load(item);
                            },
                    ),
                ],
              ),
              if (mixed) const Text('收入和支出请分开修改分类。'),
              if (field == BatchField.tags) ...[
                const Text('将替换全部原标签'),
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('清空所有原标签'),
                  value: clear,
                  onChanged: (checked) => setState(() {
                    clear = checked == true;
                    values.clear();
                  }),
                ),
              ],
              if (optionsFailed)
                TextButton(
                  onPressed: () => _load(field),
                  child: const Text('重新加载选项'),
                )
              else if (options.isEmpty)
                const Text('暂无可用选项'),
              for (final item in options.entries)
                if (field == BatchField.tags)
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(item.value),
                    value: values.contains(item.key),
                    onChanged: clear
                        ? null
                        : (checked) => setState(() {
                            if (checked == true) {
                              values.add(item.key);
                            } else {
                              values.remove(item.key);
                            }
                          }),
                  )
                else
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(item.value),
                    selected: values.contains(item.key),
                    trailing: values.contains(item.key)
                        ? const Icon(Icons.check)
                        : null,
                    onTap: () => setState(
                      () => values
                        ..clear()
                        ..add(item.key),
                    ),
                  ),
            ],
          ],
        ),
        actions: [
          TextButton(
            onPressed: saving
                ? null
                : () {
                    if (review) {
                      setState(() => review = false);
                    } else {
                      Navigator.of(context).pop();
                    }
                  },
            child: Text(review ? '返回' : '取消'),
          ),
          if (!active)
            const SizedBox.shrink()
          else if (error != null)
            FilledButton(onPressed: () => _load(), child: const Text('刷新并重新核对'))
          else if (review)
            FilledButton(
              onPressed: saving ? null : _submit,
              child: Text(saving ? '修改中…' : '确认修改'),
            )
          else
            FilledButton(
              onPressed: loading || values.isEmpty && !clear
                  ? null
                  : () => setState(() => review = true),
              child: const Text('核对修改'),
            ),
        ],
      ),
    );
  }
}
