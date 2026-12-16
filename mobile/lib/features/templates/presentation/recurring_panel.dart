import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/widgets/premium_surface.dart';
import '../../../core/network/api_exception.dart';
import '../../transactions/data/transaction_models.dart';
import '../data/recurring_repository.dart';
import '../data/recurring_attempts.dart';
import 'recurring_form.dart';

class RecurringPanel extends ConsumerStatefulWidget {
  const RecurringPanel({
    required this.accounts,
    required this.categories,
    super.key,
  });
  final List<LedgerAccount> accounts;
  final List<LedgerCategory> categories;
  @override
  ConsumerState<RecurringPanel> createState() => _RecurringState();
}

class _RecurringState extends ConsumerState<RecurringPanel> {
  late final _repository = ref.read(recurringRepositoryProvider);
  bool get _current =>
      mounted && ref.read(recurringRepositoryProvider) == _repository;
  RecurringList? _data;
  var _busy = false;
  var _message = '';
  var _adding = false;
  String? _error;
  ({RecurringRule rule, RecurringAction action})? _review;
  List<LedgerAccount> get _accounts =>
      widget.accounts.where((a) => !a.isArchived).toList();

  @override
  void initState() {
    super.initState();
    Future<void>.microtask(_load);
  }

  Future<void> _load([String notice = '']) async {
    if (!_current || _busy) return;
    setState(() {
      _busy = true;
      _adding = false;
      _review = null;
      _data = null;
      _message = notice;
      _error = null;
    });
    try {
      final data = await _repository.list();
      if (_current) setState(() => _data = data);
    } catch (e) {
      if (_current) {
        setState(
          () => _error = e is ApiException && [404, 405].contains(e.statusCode)
              ? '当前服务暂不支持周期账单'
              : '周期账单加载失败，请刷新',
        );
      }
    } finally {
      if (_current) setState(() => _busy = false);
    }
  }

  Future<void> _save(Future<void> Function() write, String notice) async {
    if (!_current || _busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await write();
    } catch (e) {
      if (!_current) return;
      final status = e is ApiException ? e.statusCode : null;
      if (_adding && status != 409) {
        setState(
          () => _error = e is RecurringStorageException
              ? '无法核对用户或保存重试记录，尚未发送，请稍后重试'
              : [400, 422].contains(status)
              ? '请核对账单信息'
              : '保存结果未确认，可重试原账单或返回刷新核对',
        );
        return;
      }
      notice = status == 409 ? '账单已变化，请重新核对' : '操作结果未确认，请核对账单';
    } finally {
      if (_current) setState(() => _busy = false);
    }
    if (_current) await _load(notice);
  }

  Widget _details(RecurringRule r) {
    final account =
        widget.accounts.where((a) => a.id == r.accountId).firstOrNull?.name ??
        '账户不可用';
    final category = r.categoryId == null
        ? '未分类'
        : widget.categories
                  .where((c) => c.id == r.categoryId)
                  .firstOrNull
                  ?.name ??
              '分类不可用';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(r.name, style: Theme.of(context).textTheme.titleMedium),
        Text(
          '${r.type == "income" ? "收入" : "支出"} ¥${r.amount.toStringAsFixed(2)}',
          style: Theme.of(context).textTheme.titleLarge,
        ),
        Text(
          '${!r.active
              ? "已暂停"
              : r.due
              ? "待处理"
              : "下次"} · ${r.next} · ${frequencies[r.frequency]}',
        ),
        Text('$account · $category'),
        if (r.remark.isNotEmpty) Text(r.remark),
      ],
    );
  }

  Widget _card(RecurringRule r) {
    void review(RecurringAction a) =>
        setState(() => _review = (rule: r, action: a));
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: PremiumSurface(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _details(r),
            Wrap(
              alignment: WrapAlignment.end,
              spacing: 6,
              children: [
                for (final a in [
                  r.active ? RecurringAction.pause : RecurringAction.resume,
                  if (r.due) RecurringAction.skip,
                ])
                  TextButton(
                    onPressed: _busy ? null : () => review(a),
                    child: Text(a.label),
                  ),
                if (r.due)
                  FilledButton(
                    onPressed: _busy
                        ? null
                        : () => review(RecurringAction.confirm),
                    child: const Text('确认入账'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (ref.watch(recurringRepositoryProvider) != _repository) {
      return const SizedBox.shrink();
    }
    final data = _data;
    final review = _review;
    if (review != null) {
      return ListView(
        key: const ValueKey('review'),
        children: [
          PremiumSurface(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _details(review.rule),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: _busy
                      ? null
                      : () => _save(
                          () => _repository.act(review.rule, review.action),
                          switch (review.action) {
                            RecurringAction.confirm => '已入账',
                            RecurringAction.skip => '已跳过本期',
                            RecurringAction.pause => '已暂停',
                            RecurringAction.resume => '已恢复',
                          },
                        ),
                  child: Text(
                    review.action == RecurringAction.confirm
                        ? '确认记入账本'
                        : '确定${review.action.label}',
                  ),
                ),
                TextButton(
                  onPressed: _busy
                      ? null
                      : () => setState(() => _review = null),
                  child: const Text('取消'),
                ),
              ],
            ),
          ),
        ],
      );
    }
    if (_adding && data != null) {
      return RecurringForm(
        accounts: _accounts,
        categories: widget.categories,
        today: data.today,
        busy: _busy,
        error: _error,
        onCancel: () => _load(),
        onSave: (draft) => _save(() => _repository.create(draft), '已创建周期账单'),
      );
    }
    return ListView.builder(
      key: const ValueKey('rules'),
      itemCount: 1 + (data?.rules.length ?? 0),
      itemBuilder: (context, index) {
        if (index > 0) return _card(data!.rules[index - 1]);
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              children: [
                if (data != null)
                  Text('待处理 ${data.rules.where((r) => r.due).length}'),
                IconButton(
                  tooltip: '刷新周期账单',
                  onPressed: _busy ? null : () => _load(),
                  icon: const Icon(Icons.refresh),
                ),
                if (data != null)
                  FilledButton.icon(
                    onPressed: _busy || _accounts.isEmpty
                        ? null
                        : () => setState(() => _adding = true),
                    icon: const Icon(Icons.add),
                    label: const Text('新增账单'),
                  ),
              ],
            ),
            if (_busy) const LinearProgressIndicator(),
            if (_message.isNotEmpty)
              Semantics(liveRegion: true, child: Text(_message)),
            if (_error != null)
              Text(
                _error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            if (data != null && _accounts.isEmpty)
              const Text('需要可用账户才能新增账单')
            else if (data != null && data.rules.isEmpty)
              const Text('到期后逐笔确认，不会自动入账。'),
            const SizedBox(height: 12),
          ],
        );
      },
    );
  }
}
