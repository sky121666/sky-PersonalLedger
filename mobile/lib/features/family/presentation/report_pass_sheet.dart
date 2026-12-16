import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/formatters/money_formatter.dart';
import '../data/family_repository.dart';
import '../data/report_pass.dart';

class ReportPassButton extends ConsumerWidget {
  const ReportPassButton({super.key, this.member, this.month})
    : assert((member == null) == (month == null));
  final FamilyMember? member;
  final String? month;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final client = ref.watch(reportPassProvider);
    if (client == null || !client.current || client.owner != (member != null)) {
      return const SizedBox.shrink();
    }
    return TextButton.icon(
      icon: const Icon(Icons.insert_chart_outlined),
      label: Text(client.owner ? '分享月报' : '查看成员月报'),
      onPressed: () {
        if (ModalRoute.of(context)?.isCurrent != true ||
            !client.current ||
            ref.read(reportPassProvider) != client ||
            WidgetsBinding.instance.lifecycleState !=
                AppLifecycleState.resumed) {
          return;
        }
        FocusScope.of(context).unfocus();
        showModalBottomSheet<void>(
          context: context,
          isScrollControlled: true,
          useSafeArea: true,
          builder: (_) => _ReportSheet(client, member, month),
        );
      },
    );
  }
}

class _ReportSheet extends ConsumerStatefulWidget {
  const _ReportSheet(this.client, this.member, this.month);
  final ReportPassClient client;
  final FamilyMember? member;
  final String? month;

  @override
  ConsumerState<_ReportSheet> createState() => _ReportSheetState();
}

class _ReportSheetState extends ConsumerState<_ReportSheet>
    with WidgetsBindingObserver {
  final _input = TextEditingController();
  ReportPass? _issued;
  SharedReport? _report;
  Timer? _expiry;
  bool _busy = false;
  bool _closed = false;
  String? _message;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) _dismiss();
  }

  void _clear() {
    if (_closed) return;
    _closed = true;
    _expiry?.cancel();
    _issued = null;
    _report = null;
    _input.clear();
    widget.client.cancel();
  }

  void _dismiss() {
    if (_closed || !mounted) return;
    final route = ModalRoute.of(context);
    setState(_clear);
    if (route != null && route.isActive) route.navigator?.removeRoute(route);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _clear();
    _input.dispose();
    super.dispose();
  }

  bool get _active =>
      mounted &&
      !_closed &&
      widget.client.current &&
      ModalRoute.of(context)?.isCurrent == true &&
      ref.read(reportPassProvider) == widget.client;

  Future<void> _submit({bool revoke = false}) async {
    if (_busy || !_active) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _message = null;
      _expiry?.cancel();
      _issued = null;
    });
    try {
      final member = widget.member;
      if (member == null) {
        final request = widget.client.redeem(_input.text.trim());
        _input.clear();
        final report = await request;
        if (_active) _report = report;
      } else if (revoke) {
        await widget.client.revoke(member.id);
        if (_active) _message = '该成员的授权已作废';
      } else {
        final issued = await widget.client.issue(member.id, widget.month!);
        if (!_active) return;
        _issued = issued;
        _expiry = Timer(issued.expires.difference(DateTime.now()), _expire);
      }
    } catch (_) {
      if (_active) {
        _message = widget.member == null
            ? '请核对授权码或联系分享人'
            : revoke
            ? '未能确认授权已作废'
            : '未能确认生成结果，可作废该成员授权';
      }
    } finally {
      if (_active) setState(() => _busy = false);
    }
  }

  void _expire() {
    if (!mounted || _closed) return;
    setState(() {
      _issued = null;
      _message = '授权码已过期';
    });
  }

  Future<void> _copy() async {
    final issued = _issued;
    if (!_active || issued == null || _busy) return;
    if (!issued.expires.isAfter(DateTime.now())) return _expire();
    setState(() => _busy = true);
    try {
      await Clipboard.setData(ClipboardData(text: issued.pass));
      if (_active && _issued == issued) _message = '已复制，请仅交给指定成员';
    } catch (_) {
      if (_active && _issued == issued) _message = '复制失败';
    } finally {
      if (_active) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(reportPassProvider, (_, next) {
      if (next != widget.client) _dismiss();
    });
    if (_closed) return const SizedBox.shrink();
    if (!widget.client.current ||
        ref.read(reportPassProvider) != widget.client ||
        WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _dismiss());
      return const SizedBox.shrink();
    }
    final member = widget.member;
    final report = _report;
    final issued = _issued;
    final theme = Theme.of(context);
    return PopScope<void>(
      onPopInvokedWithResult: (popped, _) {
        if (popped) setState(_clear);
      },
      child: SafeArea(
        top: false,
        child: Padding(
          padding: EdgeInsets.only(
            bottom: MediaQuery.viewInsetsOf(context).bottom,
          ),
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        member == null ? '成员月报' : '分享月报',
                        style: theme.textTheme.titleLarge,
                      ),
                    ),
                    CloseButton(onPressed: _dismiss),
                  ],
                ),
                const SizedBox(height: 12),
                if (member != null) ...[
                  Text(
                    '${member.name} · ${widget.month}',
                    style: theme.textTheme.titleMedium,
                  ),
                  const SizedBox(height: 8),
                  const Text('仅分享分类支出汇总。持码者可在 10 分钟内查看一次，重新生成会作废该成员旧码。'),
                  if (issued != null) ...[
                    const SizedBox(height: 16),
                    Text(
                      issued.pass,
                      style: theme.textTheme.bodyLarge?.copyWith(
                        fontFamily: 'monospace',
                      ),
                    ),
                    Text(
                      '到期时间 ${TimeOfDay.fromDateTime(issued.expires.toLocal()).format(context)}',
                    ),
                    FilledButton.icon(
                      onPressed: _busy ? null : _copy,
                      icon: const Icon(Icons.copy),
                      label: const Text('复制授权码'),
                    ),
                  ],
                  const SizedBox(height: 12),
                  FilledButton.tonal(
                    onPressed: _busy ? null : _submit,
                    child: Text(issued == null ? '确认生成授权码' : '重新生成并作废旧码'),
                  ),
                  TextButton(
                    onPressed: _busy ? null : () => _submit(revoke: true),
                    child: const Text('作废该成员授权'),
                  ),
                ] else if (report == null) ...[
                  TextField(
                    controller: _input,
                    enabled: !_busy,
                    obscureText: true,
                    autocorrect: false,
                    enableSuggestions: false,
                    enableIMEPersonalizedLearning: false,
                    autofillHints: null,
                    keyboardType: TextInputType.visiblePassword,
                    textInputAction: TextInputAction.done,
                    onSubmitted: (_) => _submit(),
                    decoration: const InputDecoration(labelText: '一次性授权码'),
                  ),
                  const SizedBox(height: 12),
                  const Text('查看后授权码失效，关闭或切到后台将清空月报。'),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: _busy ? null : _submit,
                    child: const Text('查看一次'),
                  ),
                ] else ...[
                  Text(
                    '${report.name} · ${report.month}',
                    style: theme.textTheme.titleMedium,
                  ),
                  Text(
                    '支出 ${formatMoney(report.cents / 100)} · ${report.count} 笔',
                    style: theme.textTheme.titleLarge,
                  ),
                  for (final category in report.categories) ...[
                    const SizedBox(height: 16),
                    Text(
                      '${category.name} · ${formatMoney(category.cents / 100)} · ${category.count} 笔',
                    ),
                    const SizedBox(height: 6),
                    LinearProgressIndicator(
                      value: report.cents == 0
                          ? 0
                          : category.cents / report.cents,
                      semanticsLabel: category.name,
                    ),
                  ],
                ],
                if (_busy) const LinearProgressIndicator(),
                if (_message != null)
                  Semantics(liveRegion: true, child: Text(_message!)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
