import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:go_router/go_router.dart';

import '../../../app/router/app_route_paths.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/storage/pending_write_store.dart';
import '../../ai/data/ai_report_repository.dart';
import '../data/ai_quick_entry.dart';

class AiQuickButton extends StatelessWidget {
  const AiQuickButton({super.key});

  @override
  Widget build(BuildContext context) => FilledButton.tonalIcon(
    icon: const Icon(Icons.document_scanner_outlined),
    label: const Text('AI 识别 · 文字、拍照或选图'),
    onPressed: () => showAiQuickSheet(context),
  );
}

Future<void> showAiQuickSheet(
  BuildContext context, {
  Uint8List? sharedImage,
  AiQuickEntry? owner,
}) {
  // Transfer ownership once so the route builder never retains a removed image.
  Uint8List? takeImage() {
    final image = sharedImage;
    sharedImage = null;
    return image;
  }

  return showModalBottomSheet<void>(
    context: context,
    useSafeArea: true,
    isScrollControlled: true,
    showDragHandle: true,
    constraints: const BoxConstraints(maxWidth: 620),
    sheetAnimationStyle: MediaQuery.disableAnimationsOf(context)
        ? AnimationStyle.noAnimation
        : const AnimationStyle(
            duration: Duration(milliseconds: 160),
            reverseDuration: Duration(milliseconds: 120),
          ),
    builder: (_) => _QuickSheet(takeImage, owner),
  );
}

Future<Uint8List> quickPng(Uint8List source) async {
  final codec = await ui.instantiateImageCodecWithSize(
    await ui.ImmutableBuffer.fromUint8List(source),
    getTargetSize: (w, h) {
      if (w > 1600 && w >= h) {
        return const ui.TargetImageSize(width: 1600, height: null);
      }
      if (h > 1600) return const ui.TargetImageSize(width: null, height: 1600);
      return const ui.TargetImageSize(width: null, height: null);
    },
  );
  try {
    final frame = await codec.getNextFrame();
    try {
      final data = await frame.image.toByteData(format: ui.ImageByteFormat.png);
      if (data == null || data.lengthInBytes > 4 * 1024 * 1024) {
        throw const FormatException('图片压缩后仍超过 4 MB，请裁剪后重试');
      }
      return data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes);
    } finally {
      frame.image.dispose();
    }
  } finally {
    codec.dispose();
  }
}

class _QuickSheet extends ConsumerStatefulWidget {
  const _QuickSheet(this.takeImage, this.owner);
  final Uint8List? Function() takeImage;
  final AiQuickEntry? owner;
  @override
  ConsumerState<_QuickSheet> createState() => _QuickSheetState();
}

class _QuickSheetState extends ConsumerState<_QuickSheet> {
  late final AiQuickEntry _repo;
  final _text = TextEditingController();
  final _limit = TextEditingController();
  final _amount = TextEditingController();
  final _remark = TextEditingController();
  final _day = TextEditingController();
  QuickChoices? _options;
  String? _provider, _account, _category, _type, _message;
  QuickCandidate? _candidate;
  Uint8List? _image;
  bool _remember = false, _forgotten = false;
  String? _targetAccount, _savedMessage;
  bool _auto = false;
  bool _busy = false;

  bool get _current =>
      mounted && identical(ref.read(aiQuickEntryProvider), _repo);
  AIProviderSummary? get _model =>
      _options?.models.where((m) => m.id == _provider).firstOrNull;

  @override
  void initState() {
    super.initState();
    _repo = widget.owner ?? ref.read(aiQuickEntryProvider);
    _image = widget.takeImage();
    if (!_current) return;
    _load();
  }

  @override
  void dispose() {
    _clearImage();
    for (final controller in [_text, _limit, _amount, _remark, _day]) {
      controller.dispose();
    }
    super.dispose();
  }

  void _clearImage() {
    final bytes = _image;
    if (bytes != null) {
      MemoryImage(bytes).evict();
    }
    _image = null;
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy || !_current) return;
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      await action();
    } catch (error) {
      if (_current) {
        if (_repo.pending != null) {
          _clearImage();
          _text.clear();
          _candidate = null;
          _options = null;
          _auto = false;
          _message = error is PendingWriteException && _repo.cleanup == null
              ? error.toString()
              : null;
        } else if (error is PendingWriteException) {
          _options = null;
          _message = error.toString();
        } else {
          _message = switch (error) {
            ApiException e => e.message,
            FormatException e => e.message,
            _ => '操作未完成，请重试',
          };
        }
      }
    } finally {
      if (_current) setState(() => _busy = false);
    }
  }

  void _load() => _run(() async {
    final sending = _repo.inFlight;
    if (sending != null) await sending;
    if (!_current) return;
    if (_repo.pending != null) {
      _clearImage();
      return;
    }
    _options = await _repo.choices();
  });

  void _finish(PendingWriteRecord pending) => _run(() async {
    await _repo.finishReview(pending);
    if (mounted && _current && ModalRoute.of(context)?.isCurrent == true) {
      Navigator.pop(context);
    }
  });

  void _pick(ImageSource source) => _run(() async {
    final file = await ImagePicker().pickImage(
      source: source,
      maxWidth: 1600,
      maxHeight: 1600,
      imageQuality: 86,
      requestFullMetadata: false,
    );
    if (file == null || !_current) return;
    _image = await quickPng(await file.readAsBytes());
  });

  void _probe(String kind) => _run(() async {
    final model = _model;
    if (model == null) throw const FormatException('请先选择模型');
    final supported = await _repo.probe(model, kind);
    _message =
        '${model.model} · ${kind == "image" ? "图片" : "文字"}${supported ? "测试通过" : "暂不支持"}';
  });

  void _recognize() => _run(() async {
    final model = _model;
    final account = _account;
    if (model == null || account == null) {
      throw const FormatException('请选择模型和账户');
    }
    final limit = _auto && widget.owner == null
        ? quickLimit(_limit.text)
        : null;
    if (_auto && limit == null) {
      throw const FormatException('单笔上限为 0.01–10000 元，最多两位小数');
    }
    final c = await _repo.recognize(
      model.id,
      account,
      expectedProviderUpdatedAt: model.updatedAt,
      text: _image == null ? _text.text.trim() : null,
      image: _image,
    );
    if (!mounted || !_current || ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    _candidate = c;
    _targetAccount = account;
    _remember = _forgotten = false;
    _amount.text = c.amount;
    _day.text = c.day;
    _remark.text = c.remark;
    _type = ['income', 'expense'].contains(c.type) ? c.type : null;
    _category = _options!.hasCategory(c.type, c.category) ? c.category : null;
    if (c.automatic(_options!, account, limit)) {
      await _submit(limit: limit);
    } else if (_auto) {
      _message = '未满足自动记账条件，请核对';
    }
  });

  Future<void> _submit({int? limit}) async {
    final c = _candidate!;
    final options = await _repo.choices();
    if (!mounted || !_current || ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    _options = options;
    if (!options.hasCategory(_type ?? '', _category)) _category = null;
    if (limit != null &&
        WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) {
      throw const FormatException('应用已切至后台，请手动核对');
    }
    if (limit != null && !c.automatic(options, _account!, limit)) {
      throw const FormatException('账户或分类已变化，请核对');
    }
    final body = c.transaction(
      options,
      _account!,
      targetAccount: limit == null ? _targetAccount : null,
      type: limit == null ? _type ?? '' : c.type,
      amount: limit == null ? _amount.text : c.amount,
      day: limit == null ? _day.text : c.day,
      category: limit == null ? _category : c.category,
      remark: limit == null ? _remark.text : c.remark,
    );
    await _save(
      body,
      automatic: limit != null,
      remember: limit == null && _remember && _type == c.type ? c : null,
    );
  }

  Future<void> _save(
    Map<String, dynamic> body, {
    QuickCandidate? remember,
    bool retry = false,
    bool automatic = false,
  }) async {
    if (_savedMessage != null) return;
    await _repo.save(
      body,
      retry: retry,
      canSend: () =>
          _current &&
          ModalRoute.of(context)?.isCurrent == true &&
          (!automatic ||
              WidgetsBinding.instance.lifecycleState ==
                  AppLifecycleState.resumed),
    );
    _savedMessage = '已记入账本 · ¥${body["amount"].toStringAsFixed(2)}';
    if (!mounted || !_current || ModalRoute.of(context)?.isCurrent != true) {
      return;
    }

    if (remember != null) {
      try {
        await _repo.setMerchant(remember, saved: body);
        _savedMessage = '$_savedMessage，已记住商户';
      } catch (_) {
        _savedMessage = '$_savedMessage，商户偏好未保存';
      }
      if (!mounted || !_current || ModalRoute.of(context)?.isCurrent != true) {
        return;
      }
    }
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(_savedMessage!)));
    Navigator.pop(context);
  }

  Widget _select(
    String label,
    String? value,
    Map<String, String> items,
    ValueChanged<String?> change,
  ) {
    return DropdownButtonFormField<String>(
      key: ValueKey((label, value)),
      initialValue: items.containsKey(value) ? value : null,
      isExpanded: true,
      decoration: InputDecoration(labelText: label),
      items: [
        for (final e in items.entries)
          DropdownMenuItem(
            value: e.key,
            child: Text(e.value, overflow: TextOverflow.ellipsis),
          ),
      ],
      onChanged: _busy
          ? null
          : (v) => setState(() {
              _message = null;
              change(v);
            }),
    );
  }

  Widget _money(TextEditingController controller, String label) => TextField(
    controller: controller,
    keyboardType: const TextInputType.numberWithOptions(decimal: true),
    style: Theme.of(context).textTheme.titleLarge,
    decoration: InputDecoration(labelText: label, prefixText: '¥ '),
  );

  List<Widget> _input(QuickChoices options) {
    final model = _model;
    if (options.models.isEmpty || options.accounts.isEmpty) {
      return [
        FilledButton.icon(
          onPressed: () async {
            await context.push<void>(
              options.models.isEmpty
                  ? '${AppRoutePaths.aiReports}?view=providers'
                  : AppRoutePaths.accounts,
            );
            if (_current) _load();
          },
          icon: Icon(
            options.models.isEmpty
                ? Icons.tune_rounded
                : Icons.account_balance_wallet_outlined,
          ),
          label: Text(options.models.isEmpty ? '添加或启用 AI 模型' : '添加账户'),
        ),
        TextButton(onPressed: _load, child: const Text('重新加载')),
      ];
    }
    return [
      _select('模型', _provider, {
        for (final m in options.models) m.id: '${m.name} · ${m.model}',
      }, (v) => _provider = v),
      _select('记入账户', _account, {
        for (final a in options.accounts) a.id: a.name,
      }, (v) => _account = v),
      if (_image == null) ...[
        TextField(
          controller: _text,
          minLines: 2,
          maxLines: 4,
          decoration: const InputDecoration(
            labelText: '交易文字',
            hintText: '例如，今天午餐 32 元',
          ),
        ),
        Wrap(
          alignment: WrapAlignment.spaceEvenly,
          children: [
            OutlinedButton.icon(
              onPressed: () => _pick(ImageSource.camera),
              icon: const Icon(Icons.camera_alt_outlined),
              label: const Text('拍照'),
            ),
            OutlinedButton.icon(
              onPressed: () => _pick(ImageSource.gallery),
              icon: const Icon(Icons.photo_outlined),
              label: const Text('选图'),
            ),
          ],
        ),
      ],
      if (widget.owner == null)
        SwitchListTile.adaptive(
          contentPadding: EdgeInsets.zero,
          title: Text('自动记一笔', style: Theme.of(context).textTheme.titleMedium),
          subtitle: _auto
              ? Text(
                  '仅本次开启，超限或识别存疑时需核对',
                  style: Theme.of(context).textTheme.bodySmall,
                )
              : null,
          value: _auto,
          onChanged: (v) => setState(() => _auto = v),
        ),
      if (_auto) _money(_limit, '单笔上限（最高 10000 元）'),
      if (model != null) ...[
        Text(
          '识别时发送${_image == null ? "文字" : "整张图片"}至 ${model.name} · ${model.model}。测试仅发样本，调用可能计费。',
          style: Theme.of(context).textTheme.bodySmall,
        ),
        Wrap(
          alignment: WrapAlignment.spaceEvenly,
          children: [
            TextButton(
              onPressed: () => _probe('text'),
              child: const Text('测试文字'),
            ),
            TextButton(
              onPressed: () => _probe('image'),
              child: const Text('测试识图'),
            ),
          ],
        ),
      ],
      FilledButton(
        onPressed: _busy ? null : _recognize,
        child: Text(_auto ? '识别并记账' : '识别并核对'),
      ),
    ];
  }

  List<Widget> _recommendation(QuickCandidate c, QuickChoices options) {
    final hint = c.suggestion;
    if (hint == null || _forgotten || !c.hasMerchant || _type != c.type) {
      return [];
    }
    final account = options.accounts
        .where((a) => a.id == hint.account && !a.isArchived)
        .firstOrNull;
    final category = options.categories
        .where((v) => v.id == hint.category && v.type == c.type)
        .firstOrNull;
    final applied =
        _targetAccount == hint.account && _category == hint.category;
    if ((account == null || category == null) && !hint.remembered) return [];
    return [
      Wrap(
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Text(
            account == null || category == null
                ? '已记住的账户或分类不可用'
                : '${hint.remembered ? "已记住" : "历史 ${hint.count} 笔"} · ${account.name} / ${category.name}',
          ),
          if (!applied && account != null && category != null)
            TextButton(
              onPressed: () => setState(() {
                _targetAccount = hint.account;
                _category = hint.category;
              }),
              child: const Text('采用推荐'),
            ),
          if (hint.remembered)
            TextButton(
              onPressed: () => _run(() async {
                await _repo.setMerchant(c);
                if (!_current) return;
                _forgotten = true;
                _remember = false;
                _message = '已忘记这家';
              }),
              child: const Text('忘记'),
            ),
        ],
      ),
    ];
  }

  List<Widget> _review(QuickCandidate c, QuickChoices options) {
    final blocked = c.blocked(_account!);
    final account = options.accounts.where((a) => a.id == _account).firstOrNull;
    return [
      if (blocked != null)
        Text(blocked)
      else ...[
        for (final warning in c.warnings) Text(warning),
        ..._recommendation(c, options),
        _select('记入账户', _targetAccount, {
          for (final a in options.accounts)
            if (!a.isArchived) a.id: a.name,
        }, (v) => _targetAccount = v),
        _money(_amount, '金额'),
        _select('方向', _type, const {'expense': '支出', 'income': '收入'}, (v) {
          if (v != _type) {
            _category = null;
            _remember = false;
          }
          _type = v;
        }),
        _select('分类', _category, {
          for (final item in options.categories)
            if (item.type == _type) item.id: item.name,
        }, (v) => _category = v),
        TextField(
          controller: _day,
          decoration: const InputDecoration(labelText: '日期（YYYY-MM-DD）'),
        ),
        TextField(
          controller: _remark,
          decoration: const InputDecoration(labelText: '备注'),
        ),
        if (c.hasMerchant && _type == c.type)
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            controlAffinity: ListTileControlAffinity.leading,
            title: const Text('记住这家'),
            subtitle: Text(c.remark),
            value: _remember,
            onChanged: (v) => setState(() => _remember = v == true),
          ),
        FilledButton(
          onPressed: _busy ? null : () => _run(() => _submit()),
          child: const Text('确认记账'),
        ),
      ],
      TextButton(
        onPressed: () => setState(() {
          _candidate = null;
          _auto = false;
          _limit.clear();
          _message = null;
          if (account == null) _account = null;
          if (_model == null) _provider = null;
        }),
        child: const Text('返回修改'),
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    if (!identical(ref.watch(aiQuickEntryProvider), _repo)) {
      _clearImage();
      return const SafeArea(child: Text('账本已变更，请重新打开'));
    }
    final pending = _repo.pending;
    return SafeArea(
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          20,
          0,
          20,
          16 + MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: IgnorePointer(
          ignoring: _busy,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: 12,
            children: [
              Text(
                pending != null
                    ? '核对上一笔'
                    : _candidate == null
                    ? 'AI 识别'
                    : '核对交易',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              if (_image != null &&
                  _options != null &&
                  _candidate == null &&
                  pending == null) ...[
                Image.memory(_image!, height: 140, semanticLabel: '待识别图片'),
                TextButton(
                  onPressed: () => setState(() {
                    _clearImage();
                    _message = null;
                  }),
                  child: const Text('移除图片，返回文字'),
                ),
              ],
              if (_savedMessage != null)
                Text(_savedMessage!)
              else if (pending != null && !_busy) ...[
                Text(
                  '${pending["type"] == "income" ? "收入" : "支出"} ¥${pending["amount"].toStringAsFixed(2)} · ${pending["transaction_date"]}',
                ),
                if (_repo.cleanup case final outcome?) ...[
                  Text('${outcome.label} · 本机记录待清理'),
                  FilledButton(
                    onPressed: () => _finish(pending),
                    child: const Text('重试清理'),
                  ),
                ] else ...[
                  const Text('提交结果未知，请先查账。重试将使用原内容和原记账标识。'),
                  FilledButton(
                    onPressed: _busy
                        ? null
                        : () => _run(() => _save(pending, retry: true)),
                    child: const Text('按原内容重试'),
                  ),
                  TextButton(
                    onPressed: () async {
                      final checked = await showDialog<bool>(
                        context: context,
                        builder: (dialogContext) => AlertDialog(
                          title: const Text('已核对明细？'),
                          content: const Text('结束本次核对后，无法再用原请求重试。账本内的记录会保留。'),
                          actions: [
                            TextButton(
                              onPressed: () =>
                                  Navigator.pop(dialogContext, false),
                              child: const Text('取消'),
                            ),
                            FilledButton(
                              onPressed: () =>
                                  Navigator.pop(dialogContext, true),
                              child: const Text('已核对，结束'),
                            ),
                          ],
                        ),
                      );
                      if (checked == true && _current) _finish(pending);
                    },
                    child: const Text('已查账，结束核对'),
                  ),
                ],
              ] else if (_options == null) ...[
                if (!_busy)
                  TextButton(onPressed: _load, child: const Text('重新加载')),
              ] else if (_candidate == null)
                ..._input(_options!)
              else
                ..._review(_candidate!, _options!),
              if (_busy) const LinearProgressIndicator(),
              if (_message != null)
                Semantics(liveRegion: true, child: Text(_message!)),
            ],
          ),
        ),
      ),
    );
  }
}
