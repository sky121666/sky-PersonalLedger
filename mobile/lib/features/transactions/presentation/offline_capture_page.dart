import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../data/transaction_draft_store.dart';
import '../data/transaction_models.dart';

final _captureProvider = FutureProvider.autoDispose((ref) {
  ref.watch(ledgerSessionRevisionProvider);
  ref.watch(ledgerDataRevisionProvider);
  final subscription = OfflineCapture.revoked.listen(
    (_) => ref.invalidateSelf(),
  );
  ref.onDispose(subscription.cancel);
  return OfflineCapture.open(ref.watch(apiClientProvider));
});

/// Mount on the offline startup / sign-in screen after client initialization.
class OfflineCaptureButton extends ConsumerWidget {
  const OfflineCaptureButton({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final capture = ref.watch(_captureProvider).asData?.value;
    if (capture == null) return const SizedBox.shrink();
    return OutlinedButton.icon(
      icon: const Icon(Icons.cloud_off_outlined),
      label: const Text('离线记账'),
      onPressed: () async {
        await Navigator.of(context).push<void>(
          MaterialPageRoute(
            builder: (_) => OfflineCapturePage(capture: capture),
          ),
        );
        if (context.mounted) ref.invalidate(_captureProvider);
      },
    );
  }
}

class OfflineCapturePage extends ConsumerStatefulWidget {
  const OfflineCapturePage({required this.capture, super.key});
  final OfflineCapture capture;
  @override
  ConsumerState<OfflineCapturePage> createState() => _OfflineCapturePageState();
}

class _OfflineCapturePageState extends ConsumerState<OfflineCapturePage> {
  final _amount = TextEditingController();
  final _remark = TextEditingController();
  OfflineCapture get _capture => widget.capture;
  late final _types = TransactionType.values
      .where(
        (type) => type == TransactionType.transfer
            ? _capture.accounts.length > 1
            : _capture.categories.any((c) => c.type == type.value),
      )
      .toList();
  late TransactionType _type = _types.first;
  late String _account = _capture.accounts.first.id;
  bool get _transfer => _type == TransactionType.transfer;
  List<(String, String)> get _options => _transfer
      ? [
          for (final a in _capture.accounts)
            if (a.id != _account) (a.id, a.name),
        ]
      : [
          for (final c in _capture.categories)
            if (c.type == _type.value) (c.id, c.name),
        ];
  late String _destination = _options.first.$1;
  int? _count;
  bool _busy = false;
  bool _expired = false;
  String? _error;
  String? _key;
  DateTime? _date;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final count = await _capture.count();
      if (mounted) setState(() => _count = count);
    } catch (_) {
      if (mounted) setState(() => _expired = true);
    }
  }

  @override
  void dispose() {
    _amount.dispose();
    _remark.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_busy || _expired || _count == null) return;
    final amount = _amount.text.trim();
    if (!validLedgerAmount(amount)) {
      setState(() => _error = '请输入正数金额，最多两位小数');
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    // A failed read-back can follow a successful write. Retry that exact entry.
    _key ??= newDraftId();
    _date ??= DateTime.now();
    try {
      final count = await _capture.append(
        type: _type,
        amount: amount,
        account: _account,
        destination: _destination,
        remark: _remark.text,
        date: _date!,
        key: _key!,
      );
      if (!mounted) return;
      _amount.clear();
      _remark.clear();
      _count = count;
      _key = null;
      _date = null;
    } on SessionChangedException {
      _expired = true;
    } catch (_) {
      _error = '未能确认保存，请重试或登录后核对待同步记录';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _selector(
    String label,
    String value,
    List<(String, String)> options,
    ValueChanged<String> select,
  ) => DropdownButtonFormField<String>(
    key: ValueKey((label, value)),
    initialValue: value,
    isExpanded: true,
    decoration: InputDecoration(labelText: label),
    items: [
      for (final option in options)
        DropdownMenuItem(
          value: option.$1,
          child: Text(option.$2, overflow: TextOverflow.ellipsis),
        ),
    ],
    onChanged: (id) {
      if (id != null) setState(() => select(id));
    },
  );

  @override
  Widget build(BuildContext context) {
    ref.listen(_captureProvider, (_, next) {
      if (next.asData?.value != _capture && !_expired) {
        setState(() => _expired = true);
      }
    });
    return Scaffold(
      appBar: AppBar(title: const Text('离线记账')),
      body: SafeArea(
        child: _expired
            ? const Center(child: Text('离线记录不可用，请返回并联网登录'))
            : _count == null
            ? const Center(child: CircularProgressIndicator())
            : ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  Text(
                    '$_count 笔待同步',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  const Text('仅保存在本机。联网后请登录原账号，核对后补传。'),
                  const SizedBox(height: 16),
                  AbsorbPointer(
                    absorbing: _busy || _key != null,
                    child: ExcludeFocus(
                      excluding: _busy || _key != null,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Wrap(
                            spacing: 8,
                            children: [
                              for (final type in _types)
                                ChoiceChip(
                                  label: Text(type.label),
                                  selected: _type == type,
                                  onSelected: (_) => setState(() {
                                    _type = type;
                                    _destination = _options.first.$1;
                                  }),
                                ),
                            ],
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _amount,
                            keyboardType: const TextInputType.numberWithOptions(
                              decimal: true,
                            ),
                            decoration: const InputDecoration(labelText: '金额'),
                          ),
                          const SizedBox(height: 12),
                          _selector(
                            _transfer ? '转出账户' : '账户',
                            _account,
                            [for (final a in _capture.accounts) (a.id, a.name)],
                            (id) {
                              _account = id;
                              if (_transfer && _destination == id) {
                                _destination = _options.first.$1;
                              }
                            },
                          ),
                          const SizedBox(height: 12),
                          _selector(
                            _transfer ? '转入账户' : '分类',
                            _destination,
                            _options,
                            (id) => _destination = id,
                          ),
                          const SizedBox(height: 12),
                          TextField(
                            controller: _remark,
                            decoration: const InputDecoration(
                              labelText: '备注（选填）',
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  if (_error != null)
                    Text(
                      _error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: _busy ? null : _save,
                    child: Text(
                      _busy
                          ? '保存中'
                          : _key == null
                          ? '保存到本机'
                          : '重试保存',
                    ),
                  ),
                ],
              ),
      ),
    );
  }
}
