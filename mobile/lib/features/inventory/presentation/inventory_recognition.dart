part of 'inventory_page.dart';

class _RecognitionCard extends ConsumerStatefulWidget {
  const _RecognitionCard({required this.onRecognized});
  final ValueChanged<InventoryRecognizeCandidate> onRecognized;

  @override
  ConsumerState<_RecognitionCard> createState() => _RecognitionCardState();
}

class _RecognitionCardState extends ConsumerState<_RecognitionCard> {
  final _text = TextEditingController();
  List<AIProviderSummary> _models = const [];
  AIProviderSummary? _selected;
  String? _image;
  String? _message;
  bool _busy = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (_busy || _models.isNotEmpty) return;
    setState(() => _busy = true);
    try {
      final models = await ref.read(aiReportRepositoryProvider).listProviders();
      if (!mounted) return;
      _models = models.where((p) => p.enabled && p.id.isNotEmpty).toList();
      _selected = _models.firstOrNull;
      _message = _selected == null ? '没有可用模型，请去 AI 设置启用模型，也可继续手填。' : null;
    } catch (_) {
      _message = '读取模型失败，请检查 AI 设置，也可继续手填。';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pick(ImageSource source) async {
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      final file = await ImagePicker().pickImage(source: source);
      if (file == null || !mounted) return;
      const limit = 4 * 1024 * 1024;
      if (await file.length() > limit) {
        throw const FormatException('图片不能超过 4 MiB');
      }
      final bytes = await file.readAsBytes();
      if (bytes.length > limit) throw const FormatException('图片不能超过 4 MiB');
      bool startsWith(List<int> header) {
        if (bytes.length < header.length) return false;
        for (var i = 0; i < header.length; i++) {
          if (header[i] != bytes[i]) return false;
        }
        return true;
      }

      final type = startsWith(const [0xff, 0xd8, 0xff])
          ? 'jpeg'
          : startsWith(const [137, 80, 78, 71, 13, 10, 26, 10])
          ? 'png'
          : null;
      if (type == null) throw const FormatException('请选择 PNG 或 JPEG 图片');
      if (mounted) _image = 'data:image/$type;base64,${base64Encode(bytes)}';
    } on FormatException catch (error) {
      _image = null;
      _message = error.message;
    } catch (_) {
      _image = null;
      _message = '无法读取图片，请检查相机或相册权限，也可使用文字识别。';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _recognize() async {
    final model = _selected;
    if (_busy || model == null) return;
    if (_image == null && _text.text.trim().isEmpty) {
      setState(() => _message = '请填写识别文字或选择图片');
      return;
    }
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      final candidate = await ref
          .read(inventoryRepositoryProvider)
          .recognizeItem(
            providerId: model.id,
            expectedProviderUpdatedAt: model.updatedAt,
            text: _image == null ? _text.text.trim() : null,
            imageDataUrl: _image,
          );
      if (!mounted) return;
      widget.onRecognized(candidate);
      _message = '已回填草稿，请核对后保存。';
    } catch (_) {
      _message = '识别失败，请检查网络和 AI 设置。原有输入已保留，可继续手填。';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Card(
    child: ExpansionTile(
      title: const Text('拍照 / 选图 / 文字 AI 识别'),
      onExpansionChanged: (expanded) {
        if (expanded) _load();
      },
      childrenPadding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
      children: [
        if (_selected != null) ...[
          DropdownButtonFormField<AIProviderSummary>(
            initialValue: _selected,
            isExpanded: true,
            items: [
              for (final model in _models)
                DropdownMenuItem(
                  value: model,
                  child: Text(
                    '${model.name} · ${model.model}',
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
            ],
            onChanged: _busy
                ? null
                : (model) => setState(() => _selected = model),
          ),
          const Text('开始识别会把本次文字或图片发送至所选模型，请避免包含隐私信息。'),
          if (_image == null)
            TextField(
              key: const ValueKey('inventory-ai-text'),
              controller: _text,
              enabled: !_busy,
              maxLength: 2048,
              maxLines: 2,
              decoration: const InputDecoration(
                labelText: '识别文字',
                hintText: '如：牛奶 2 盒，冷藏',
              ),
            )
          else
            TextButton(
              onPressed: _busy ? null : () => setState(() => _image = null),
              child: const Text('已选图片 · 移除并改用文字'),
            ),
          Wrap(
            spacing: 8,
            children: [
              TextButton(
                onPressed: _busy ? null : () => _pick(ImageSource.camera),
                child: const Text('拍照'),
              ),
              TextButton(
                onPressed: _busy ? null : () => _pick(ImageSource.gallery),
                child: const Text('选图'),
              ),
              FilledButton(
                onPressed: _busy ? null : _recognize,
                child: const Text('开始识别'),
              ),
            ],
          ),
        ],
        if (_busy) const LinearProgressIndicator(),
        if (_message != null) Text(_message!),
        if (!_busy && _selected == null)
          TextButton(onPressed: _load, child: const Text('重新读取模型')),
      ],
    ),
  );
}
