import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../../transactions/application/ledger_refresh.dart';
import '../data/data_management_repository.dart';
import '../data/reconciliation.dart';

class ReconciliationPage extends ConsumerStatefulWidget {
  const ReconciliationPage({
    super.key,
    required this.batch,
    required this.repository,
  });
  final ReconciliationRepository repository;
  final TransactionImportPreview batch;

  @override
  ConsumerState<ReconciliationPage> createState() => _ReconciliationPageState();
}

class _ReconciliationPageState extends ConsumerState<ReconciliationPage> {
  ReconciliationRepository get _repository => widget.repository;
  BillPage? _page;
  BillChoices? _choices;
  String? _error;
  bool _busy = false, _confirm = false, _unknown = false, _expired = false;
  int _requested = 0;

  @override
  void initState() {
    super.initState();
    if (_current && _repository.requiresCheck(widget.batch.id)) {
      _unknown = true;
      _error = '上次提交结果未确认，请查询批次。';
    } else if (_current) {
      _load(0);
    } else {
      _expired = true;
    }
  }

  bool get _current =>
      mounted &&
      !_expired &&
      identical(_repository, ref.read(reconciliationProvider));

  void _expire() {
    if (!mounted || _expired) return;
    setState(() {
      _expired = true;
      _page = null;
      _choices = null;
      _busy = false;
      _confirm = false;
    });
  }

  void _conflict() {
    _page = null;
    _choices = null;
    _requested = 0;
    _confirm = false;
    _error = '账单或已有交易已变化，请重新核对。';
  }

  Future<void> _load(int offset) async {
    if (_busy || !_current || _unknown) return;
    setState(() {
      _busy = true;
      _requested = offset;
      _error = null;
    });
    try {
      final page = await _repository.load(widget.batch, offset);
      if (!_current) return;
      setState(() {
        if (_choices != null && _choices!.summary != page.summary) {
          _conflict();
          return;
        }
        if (page.summary.invalid > 0) {
          _error = '有无效记录，请返回检查账单。';
          return;
        }
        _choices ??= BillChoices(page.summary);
        _page = page;
      });
    } catch (e) {
      if (!_current) return;
      setState(() {
        if (e is ApiException && e.statusCode == 409) {
          _conflict();
        } else {
          _error = _unsupported(e)
              ? '无法读取批次。若服务端不支持逐笔对账，请先升级。'
              : '对账明细读取失败，请重试。';
        }
      });
    } finally {
      if (_current) setState(() => _busy = false);
    }
  }

  bool _unsupported(Object e) =>
      e is ApiException && {404, 405, 501}.contains(e.statusCode);

  Future<void> _submit() async {
    if (!_current || _busy || !_confirm || _unknown || !_choices!.ready) return;
    setState(() => _busy = true);
    final refresh = ref.read(ledgerMutationRefreshProvider);
    try {
      final result = await _repository.commit(widget.batch, _choices!);
      refresh();
      if (mounted && _current && ModalRoute.of(context)?.isCurrent == true) {
        Navigator.pop(context, result);
      }
    } catch (e) {
      if (!_current) return;
      setState(() {
        _busy = false;
        _confirm = false;
        if (e is ApiException && e.statusCode == 409) {
          _conflict();
        } else if (_unsupported(e)) {
          _error = '批次不可用，请检查批次或升级服务端。';
        } else if (e is ApiException &&
            {400, 403, 422}.contains(e.statusCode)) {
          _error = '提交未通过，请重新核对。';
        } else {
          _unknown = true;
          _error = '提交结果未确认，请查询批次，避免重复导入。';
        }
      });
    }
  }

  Future<void> _check() async {
    if (!_current || _busy || !_unknown) return;
    setState(() => _busy = true);
    try {
      final result = await _repository.check(widget.batch);
      if (!mounted || !_current || ModalRoute.of(context)?.isCurrent != true) {
        return;
      }
      if (result.status == 'committed') {
        ref.invalidateLedgerMutationViews();
        Navigator.pop(context, result);
        return;
      }
      if (result.canCommit) {
        _unknown = false;
        _conflict();
        _error = '批次仍未提交，请重新核对。';
      }
    } catch (_) {
      if (_current) _error = '无法确认提交结果，请稍后再查。';
    } finally {
      if (_current) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(ledgerSessionRevisionProvider, (_, _) => _expire());
    ref.listen(ledgerDataRevisionProvider, (_, _) => _expire());
    ref.listen(reconciliationProvider, (_, _) => _expire());
    final page = _page;
    final choices = _choices;
    final batch = widget.batch;
    final ready = !_busy && _error == null && choices?.ready == true;
    if (_expired) {
      return Scaffold(
        appBar: AppBar(),
        body: const Center(child: Text('账本已切换，请重新打开对账。')),
      );
    }
    return PopScope<TransactionImportPreview>(
      canPop: !_confirm,
      onPopInvokedWithResult: (popped, _) {
        if (!popped && !_busy) setState(() => _confirm = false);
      },
      child: Scaffold(
        appBar: AppBar(title: Text(_confirm ? '确认入账' : '逐笔对账')),
        body: SafeArea(
          child: Column(
            children: [
              if (_busy) const LinearProgressIndicator(),
              Expanded(
                child: _error != null
                    ? Center(
                        child: SingleChildScrollView(
                          padding: const EdgeInsets.all(20),
                          child: Column(
                            children: [
                              Text(_error!),
                              TextButton.icon(
                                onPressed: _busy
                                    ? null
                                    : _unknown
                                    ? _check
                                    : () => _load(_requested),
                                icon: const Icon(Icons.refresh),
                                label: Text(_unknown ? '查询结果' : '重新读取'),
                              ),
                            ],
                          ),
                        ),
                      )
                    : page == null || choices == null
                    ? const SizedBox.shrink()
                    : _confirm
                    ? ListView(
                        padding: const EdgeInsets.all(20),
                        children: [
                          Text(
                            '${batch.channel} → ${batch.targetAccount}',
                            style: Theme.of(context).textTheme.titleLarge,
                          ),
                          const SizedBox(height: 16),
                          Text(
                            '新增 ${choices.created} 笔 · 关联 ${choices.linked} 笔',
                          ),
                          Text(
                            '本次跳过 ${choices.skipped} 笔 · 已重复 ${page.summary.duplicate} 笔',
                          ),
                          if (choices.linked > 0)
                            const Text('关联保留原交易，不改变余额。撤销新增交易时会保留关联。'),
                        ],
                      )
                    : ListView.builder(
                        key: ValueKey(page.offset),
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        itemCount: page.rows.length + 1,
                        itemBuilder: (context, i) {
                          if (i == 0) {
                            return Padding(
                              padding: const EdgeInsets.symmetric(vertical: 8),
                              child: Text(
                                '${batch.channel} → ${batch.targetAccount} · 共 ${page.summary.total} 笔',
                              ),
                            );
                          }
                          final row = page.rows[i - 1];
                          return _BillTile(
                            row: row,
                            choices: choices,
                            onChoose: (action, id) {
                              if (_current && !_busy && !_confirm) {
                                setState(() => choices.choose(row, action, id));
                              }
                            },
                          );
                        },
                      ),
              ),
              if (_error == null &&
                  !_confirm &&
                  page != null &&
                  page.summary.total > BillPage.limit)
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    IconButton(
                      tooltip: '上一页',
                      onPressed: _busy || page.offset == 0
                          ? null
                          : () => _load(page.offset - BillPage.limit),
                      icon: const Icon(Icons.chevron_left),
                    ),
                    Flexible(
                      child: Text(
                        '${page.offset ~/ BillPage.limit + 1} / ${(page.summary.total / BillPage.limit).ceil()}',
                      ),
                    ),
                    IconButton(
                      tooltip: '下一页',
                      onPressed:
                          _busy ||
                              page.offset + page.rows.length >=
                                  page.summary.total
                          ? null
                          : () => _load(page.offset + BillPage.limit),
                      icon: const Icon(Icons.chevron_right),
                    ),
                  ],
                ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                child: Row(
                  children: [
                    if (_confirm)
                      TextButton(
                        onPressed: _busy
                            ? null
                            : () => setState(() => _confirm = false),
                        child: const Text('返回修改'),
                      ),
                    Expanded(
                      child: FilledButton(
                        onPressed: !ready
                            ? null
                            : _confirm
                            ? _submit
                            : () => setState(() => _confirm = true),
                        child: Text(
                          _confirm
                              ? '提交入账'
                              : (choices?.remaining ?? 0) > 0
                              ? '还有 ${choices!.remaining} 笔待核对'
                              : '确认导入',
                        ),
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

class _BillTile extends StatelessWidget {
  const _BillTile({
    required this.row,
    required this.choices,
    required this.onChoose,
  });
  final BillRow row;
  final BillChoices choices;
  final void Function(BillAction, String?) onChoose;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final selected = choices[row];
    final label = switch (row.state) {
      BillState.invalid => '无效',
      BillState.duplicate => '重复 · 自动跳过',
      BillState.fresh => selected == null ? '新增' : '本次跳过',
      _ => switch (selected?.action) {
        BillAction.link => '已选关联',
        BillAction.skip => '本次跳过',
        BillAction.create => '另记一笔',
        null => row.state == BillState.different ? '金额不同' : '疑似重复',
      },
    };
    final pending = row.needsReview && selected == null;
    final title = Text(
      '第 ${row.row} 行 · $label',
      style: theme.textTheme.labelLarge?.copyWith(
        color: pending ? colors.tertiary : colors.primary,
      ),
    );
    final subtitle = Text(
      '${row.type == 'income' ? '收入' : '支出'} ${row.money} · ${row.remark.isEmpty ? row.account : row.remark}',
      maxLines: 2,
      overflow: TextOverflow.ellipsis,
    );
    if (!row.needsReview && row.state != BillState.fresh) {
      return ListTile(
        contentPadding: EdgeInsets.zero,
        title: title,
        subtitle: subtitle,
      );
    }
    return ExpansionTile(
      key: PageStorageKey(row.row),
      tilePadding: EdgeInsets.zero,
      initiallyExpanded: pending,
      title: title,
      subtitle: subtitle,
      expandedCrossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('${row.date} · ${row.account}'),
        for (final match in row.matches)
          Container(
            margin: const EdgeInsets.only(top: 8),
            padding: const EdgeInsets.all(12),
            width: double.infinity,
            decoration: BoxDecoration(
              color: colors.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '已有 ${match.money}',
                  style: theme.textTheme.titleMedium?.copyWith(
                    color: match.cents != row.cents
                        ? colors.error
                        : colors.onSurface,
                  ),
                ),
                Text(
                  [
                    match.date,
                    match.account,
                    if (match.remark.isNotEmpty) match.remark,
                  ].join(' · '),
                ),
                if (match.linkable)
                  ChoiceChip(
                    selected: selected?.id == match.id,
                    label: Text(
                      choices.available(row, match) ? '关联原交易' : '其他行已关联',
                    ),
                    onSelected: choices.available(row, match)
                        ? (_) => onChoose(BillAction.link, match.id)
                        : null,
                  )
                else
                  const Text('不可关联'),
              ],
            ),
          ),
        Wrap(
          spacing: 8,
          children: [
            ChoiceChip(
              label: Text(row.needsReview ? '另记一笔' : '新增'),
              selected:
                  selected?.action == BillAction.create ||
                  !row.needsReview && selected == null,
              onSelected: (_) => onChoose(BillAction.create, null),
            ),
            ChoiceChip(
              label: const Text('本次跳过'),
              selected: selected?.action == BillAction.skip,
              onSelected: (_) => onChoose(BillAction.skip, null),
            ),
          ],
        ),
      ],
    );
  }
}
