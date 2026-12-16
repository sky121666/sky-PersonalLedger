import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/widgets/app_state_views.dart';
import '../../../core/formatters/money_formatter.dart';
import '../../../core/network/api_exception.dart';
import '../data/transaction_draft_store.dart';
import '../data/transaction_models.dart';
import 'offline_review_store.dart';

void openOfflineReview(
  BuildContext context,
  WidgetRef ref,
  List<TransactionItem> items,
) {
  FocusScope.of(context).unfocus();
  final store = ref.read(offlineReviewProvider);
  Navigator.of(context, rootNavigator: true).push(
    MaterialPageRoute<void>(
      builder: (_) => OfflineReviewPage(store: store, items: items),
    ),
  );
}

class OfflineReviewPage extends ConsumerStatefulWidget {
  const OfflineReviewPage({
    super.key,
    required this.store,
    required this.items,
  });
  final OfflineReviewStore store;
  final List<TransactionItem> items;

  @override
  ConsumerState<OfflineReviewPage> createState() => _OfflineReviewPageState();
}

class _OfflineReviewPageState extends ConsumerState<OfflineReviewPage> {
  OfflineReviewStore get store => widget.store;
  final search = TextEditingController();
  final amount = TextEditingController();
  final remark = TextEditingController();
  ReviewRow? selected, remote;
  bool ready = false, busy = false, clearing = false, expired = false;
  String message = '';
  bool leaving = false;
  bool get dirty {
    final row = selected;
    return row != null &&
        (amount.text.trim() != row.local.amount ||
            remark.text != row.local.remark);
  }

  void _back() {
    if (busy) return;
    if (clearing || leaving) {
      setState(() {
        clearing = leaving = false;
      });
    } else if (dirty) {
      FocusScope.of(context).unfocus();
      setState(() => leaving = true);
    } else {
      _select(null);
    }
  }

  @override
  void initState() {
    super.initState();
    _open();
  }

  @override
  void dispose() {
    search.dispose();
    amount.dispose();
    remark.dispose();
    super.dispose();
  }

  void _open() => _run(() async {
    await store.open();
    ready = true;
  }, '无法读取本机记录。请联网验证身份，并检查安全存储和账本恢复状态。');

  Future<void> _run(Future<void> Function() action, String failure) async {
    if (busy) return;
    setState(() {
      busy = true;
      message = '';
    });
    try {
      await action();
    } on ReviewDeclined catch (e) {
      if (mounted) _select(null);
      message = e.reason;
    } on SessionChangedException {
      expired = true;
    } catch (_) {
      message = failure;
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void _select(ReviewRow? row) {
    FocusScope.of(context).unfocus();
    if (store.rows.length < 2) search.clear();
    setState(() {
      message = '';
      clearing = leaving = false;
      selected = row;
      remote = null;
      amount.text = row?.local.amount ?? '';
      remark.text = row?.local.remark ?? '';
    });
  }

  void _edit(ReviewRow row, ReviewEdit value) {
    if (!validLedgerAmount(value.amount) ||
        value.remark.trimLeft().startsWith('期初余额:')) {
      setState(() => message = '请输入大于零、最多两位小数的金额，备注不能使用期初余额前缀。');
      return;
    }
    _run(() async {
      await store.edit(row, value);
      if (mounted) _select(null);
      message = value == row.before ? '已撤销本机修改' : '已保存到本机，联网后请逐笔核对';
    }, '未能保存，请重新打开核对本机记录。');
  }

  void _submit(ReviewRow row, ReviewRow server) {
    _run(() async {
      final confirmed = await store.submit(row, server);
      if (mounted) _select(null);
      message = confirmed ? '已读回确认，服务器记录与修改一致' : '服务器记录与修改不一致，请重新核对';
    }, '提交结果待确认，请联网读回核对。').then((_) {
      if (mounted && selected == row) {
        setState(() {
          selected = store.rows
              .where((e) => e.original.id == row.original.id)
              .firstOrNull;
          remote = null;
        });
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final invalid =
        expired || !identical(ref.watch(offlineReviewProvider), store);
    final detail = !invalid && (selected != null || clearing);
    final rows = store.rows;
    final edits = rows.where((r) => r.edit != null).length;
    final keyword = search.text.trim().toLowerCase();
    final matches = keyword.isEmpty || rows.length < 2
        ? rows
        : rows
              .where(
                (row) => [
                  _label(row),
                  row.original.typeLabel,
                  row.before.amount,
                  row.before.remark,
                  row.local.amount,
                  row.local.remark,
                  formatMoney(double.parse(row.local.amount)),
                ].any((value) => value.toLowerCase().contains(keyword)),
              )
              .toList();
    return PopScope(
      canPop: !detail && (!busy || invalid),
      onPopInvokedWithResult: (popped, _) {
        if (!popped && detail) _back();
      },
      child: Scaffold(
        appBar: AppBar(
          leading: detail ? BackButton(onPressed: _back) : null,
          title: Text(detail ? '核对流水' : '离线查账'),
          actions: [
            if (!invalid &&
                ready &&
                !clearing &&
                !leaving &&
                !dirty &&
                rows.isNotEmpty)
              IconButton(
                tooltip: selected == null ? '清除本机副本' : '移除这笔本机副本',
                onPressed: busy
                    ? null
                    : () => setState(() {
                        clearing = true;
                        message = '';
                      }),
                icon: const Icon(Icons.delete_outline),
              ),
          ],
        ),
        body: SafeArea(
          child: invalid
              ? const Center(child: Text('账本已变更，请重新打开'))
              : ListView(
                  key: ValueKey((
                    selected?.original.id,
                    clearing,
                    remote != null,
                  )),
                  keyboardDismissBehavior:
                      ScrollViewKeyboardDismissBehavior.onDrag,
                  padding: const EdgeInsets.all(16),
                  children: [
                    if (busy) const LinearProgressIndicator(),
                    if (message.isNotEmpty)
                      Semantics(
                        liveRegion: true,
                        child: Padding(
                          padding: const EdgeInsets.only(bottom: 16),
                          child: Text(message),
                        ),
                      ),
                    if (!ready && !busy) ...[
                      OutlinedButton(onPressed: _open, child: const Text('重试')),
                      if (store.damaged && !clearing)
                        TextButton(
                          onPressed: () => setState(() => clearing = true),
                          child: const Text('清除损坏的副本'),
                        ),
                      if (store.damaged && clearing) ...[
                        const Text('清除后无法找回副本中的未提交修改。服务器流水不受影响。'),
                        FilledButton(
                          onPressed: () => _run(() async {
                            await store.clearDamaged();
                            ready = true;
                            clearing = false;
                          }, '未能清除，请重新读取。'),
                          child: const Text('确认清除损坏副本'),
                        ),
                        TextButton(onPressed: _back, child: const Text('取消')),
                      ],
                    ],
                    if (ready && !busy)
                      if (leaving && selected != null) ...[
                        const Text('本次修改还未保存。'),
                        FilledButton(
                          onPressed: () {
                            setState(() => leaving = false);
                            _edit(selected!, (
                              amount: amount.text.trim(),
                              remark: remark.text,
                            ));
                          },
                          child: const Text('保存到本机'),
                        ),
                        TextButton(onPressed: _back, child: const Text('继续编辑')),
                        TextButton(
                          onPressed: () => _select(null),
                          child: const Text('放弃修改'),
                        ),
                      ] else if (clearing) ...[
                        Text(
                          selected == null
                              ? '清除本机保存的 ${rows.length} 笔流水？其中 $edits 笔本机修改将丢失。服务器流水不受影响。'
                              : '移除这笔本机副本及修改？不会删除服务器流水，也无法撤回已发出的提交。',
                        ),
                        FilledButton(
                          onPressed: () => _run(() async {
                            final row = selected;
                            if (row == null) {
                              await store.clear();
                            } else {
                              await store.remove(row);
                            }
                            if (mounted) _select(null);
                          }, '未能清除，请重新打开核对。'),
                          child: Text(
                            selected == null ? '确认清除本机副本' : '确认移除这笔副本',
                          ),
                        ),
                        TextButton(
                          onPressed: () => _select(null),
                          child: const Text('取消'),
                        ),
                      ] else if (selected case final row?)
                        ..._detail(row)
                      else ...[
                        if (rows.isNotEmpty) ...[
                          Text(
                            '本机 ${rows.length} 笔 · $edits 笔待核对',
                            style: Theme.of(context).textTheme.titleSmall,
                          ),
                          const SizedBox(height: 12),
                        ],
                        if (rows.length > 1) ...[
                          TextField(
                            controller: search,
                            onChanged: (_) => setState(() {}),
                            textInputAction: TextInputAction.search,
                            decoration: InputDecoration(
                              labelText: '搜索离线明细',
                              prefixIcon: const Icon(Icons.search),
                              suffixIcon: search.text.isEmpty
                                  ? null
                                  : IconButton(
                                      tooltip: '清除搜索',
                                      onPressed: () => setState(search.clear),
                                      icon: const Icon(Icons.close),
                                    ),
                            ),
                          ),
                          const SizedBox(height: 8),
                          if (matches.isEmpty)
                            const Padding(
                              padding: EdgeInsets.symmetric(vertical: 16),
                              child: Text('没有匹配的离线明细'),
                            ),
                        ],
                        for (final row in matches)
                          ListTile(
                            contentPadding: EdgeInsets.zero,
                            title: Text(
                              '${row.original.typeLabel}  ${formatMoney(double.parse(row.local.amount))}',
                              style: Theme.of(context).textTheme.titleMedium
                                  ?.copyWith(fontWeight: FontWeight.w700),
                            ),
                            subtitle: Text(
                              [
                                _label(row),
                                if (row.local.remark.isNotEmpty)
                                  row.local.remark,
                                if (row.edit != null)
                                  row.uncertain ? '提交结果待确认' : '本机修改 · 待核对',
                              ].join('\n'),
                            ),
                            onTap: () => _select(row),
                          ),
                        if (edits == 0 && keyword.isEmpty) ...[
                          if (rows.isEmpty)
                            const Text('加密保留当前列表前 20 笔普通收支，断网时可查账、改金额和备注。'),
                          const SizedBox(height: 12),
                          OutlinedButton.icon(
                            onPressed: !widget.items.any(reviewable)
                                ? null
                                : () => _run(() async {
                                    await store.retain(widget.items);
                                    if (mounted) search.clear();
                                  }, '未能保留，请联网刷新明细后重试。'),
                            icon: const Icon(Icons.offline_pin_outlined),
                            label: Text(rows.isEmpty ? '保留当前明细' : '用当前明细替换'),
                          ),
                        ],
                      ],
                  ],
                ),
        ),
      ),
    );
  }

  String _label(ReviewRow row) {
    final item = row.original;
    return [
      item.transactionDate.toLocal().toString().split('.').first,
      item.account?.name ?? item.accountId,
      item.displayTitle,
    ].join(' · ');
  }

  String _summary(ReviewEdit value) =>
      '¥${value.amount} · ${value.remark.isEmpty ? "无备注" : value.remark}';

  Widget _comparison(String label, ReviewEdit value, {bool local = false}) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    return Container(
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: local ? colors.primaryContainer : colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: theme.textTheme.labelLarge?.copyWith(
              color: local
                  ? colors.onPrimaryContainer
                  : colors.onSurfaceVariant,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            _summary(value),
            style: theme.textTheme.bodyLarge?.copyWith(
              color: local ? colors.onPrimaryContainer : colors.onSurface,
              fontWeight: local ? FontWeight.w700 : FontWeight.w500,
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _adopt(ReviewRow row, ReviewRow server) async {
    if (!row.matches(server, row.local)) {
      final confirmed = await showAppConfirmDialog(
        context: context,
        title: '放弃本机修改？',
        message: '将用刚核对的线上记录替换本机修改。此操作无法撤销，不会改动线上记录。',
        confirmText: '确认放弃',
        isDanger: true,
      );
      if (!confirmed ||
          !mounted ||
          selected != row ||
          remote != server ||
          !identical(ref.read(offlineReviewProvider), store)) {
        return;
      }
    }
    await _run(() async {
      await store.adopt(row, server);
      if (mounted) _select(null);
    }, '本机副本更新失败，请重新核对。');
  }

  List<Widget> _detail(ReviewRow row) {
    final server = remote;
    return [
      Text(_label(row), style: Theme.of(context).textTheme.titleMedium),
      const SizedBox(height: 10),
      if (server == null || !row.canSubmit(server))
        _comparison('保留时', row.before),
      if (server != null) ...[
        _comparison(
          _label(row) == _label(server) ? '线上' : '线上 · ${_label(server)}',
          server.before,
        ),
        _comparison('本机修改', row.local, local: true),
        const SizedBox(height: 10),
        if (row.canSubmit(server))
          FilledButton(
            onPressed: () => _submit(row, server),
            child: const Text('确认提交这一笔'),
          )
        else
          Text(
            row.matches(server, row.local)
                ? '服务器已与本机修改一致'
                : '服务器版本已变化，已停止提交。可保留本机修改或采用服务器记录。',
          ),
        const SizedBox(height: 10),
        if (row.matches(server, row.local))
          FilledButton(
            onPressed: () => _adopt(row, server),
            child: const Text('确认一致，更新本机副本'),
          )
        else ...[
          OutlinedButton(
            onPressed: () => _select(null),
            child: const Text('保留本机修改'),
          ),
          const SizedBox(height: 6),
          TextButton(
            onPressed: () => _adopt(row, server),
            child: const Text('放弃本机修改，采用线上记录'),
          ),
        ],
      ] else ...[
        if (row.uncertain)
          _comparison('提交结果待确认', row.local, local: true)
        else ...[
          const SizedBox(height: 10),
          TextField(
            controller: amount,
            selectAllOnFocus: true,
            textInputAction: TextInputAction.next,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(labelText: '金额（元）'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: remark,
            minLines: 1,
            maxLines: 4,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(labelText: '备注'),
          ),
          const SizedBox(height: 12),
          if (dirty)
            FilledButton(
              onPressed: () =>
                  _edit(row, (amount: amount.text.trim(), remark: remark.text)),
              child: const Text('仅保存到本机'),
            ),
        ],
        if (row.edit != null && !dirty) ...[
          FilledButton(
            onPressed: () => _run(() async {
              remote = await store.compare(row);
            }, '无法读取服务器记录，请检查网络或确认流水是否仍存在。'),
            child: const Text('联网核对'),
          ),
          if (!row.uncertain)
            TextButton(
              onPressed: () => _edit(row, row.before),
              child: const Text('撤销本机修改'),
            ),
        ],
      ],
    ];
  }
}
