part of 'inventory_page.dart';

class _BarcodeScanButton extends ConsumerStatefulWidget {
  const _BarcodeScanButton({
    required this.enabled,
    required this.onBarcodeDetected,
    required this.onStatus,
  });

  final bool enabled;
  final ValueChanged<String> onBarcodeDetected;
  final void Function(String message, {required bool isError}) onStatus;

  @override
  ConsumerState<_BarcodeScanButton> createState() => _BarcodeScanButtonState();
}

class _BarcodeScanButtonState extends ConsumerState<_BarcodeScanButton> {
  bool _scanning = false;

  Future<void> _scan() async {
    if (!widget.enabled || _scanning) return;
    final scanner = ref.read(inventoryBarcodeScannerProvider);
    if (!scanner.isSupported) {
      widget.onStatus('当前平台暂不支持本地图片扫码，请直接输入条码或使用 AI 识别', isError: false);
      return;
    }
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const ListTile(
              title: Text('本地扫码填条码'),
              subtitle: Text('仅在设备本地离线识别条码，无需 AI 与网络'),
            ),
            ListTile(
              key: const ValueKey('inventory-barcode-camera'),
              leading: const Icon(Icons.photo_camera_outlined),
              title: const Text('拍照扫码'),
              onTap: () => Navigator.of(context).pop(ImageSource.camera),
            ),
            ListTile(
              key: const ValueKey('inventory-barcode-gallery'),
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('从相册选图'),
              onTap: () => Navigator.of(context).pop(ImageSource.gallery),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (source == null || !mounted) return;
    setState(() => _scanning = true);
    try {
      final picked = await pickValidatedInventoryImage(
        ref.read(inventoryImagePickerProvider),
        source,
      );
      if (picked == null || !mounted) return;
      final barcode = await scanner.decodeImageBytes(picked.bytes);
      if (!mounted) return;
      if (barcode == null) {
        widget.onStatus('未在图片中识别到条码，请正对清晰条码重试', isError: true);
        return;
      }
      widget.onBarcodeDetected(barcode);
    } on FormatException catch (error) {
      if (mounted) {
        widget.onStatus(error.message, isError: true);
      }
    } catch (_) {
      if (mounted) {
        widget.onStatus('无法读取图片，请检查相机或相册权限。', isError: true);
      }
    } finally {
      if (mounted) setState(() => _scanning = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return IconButton(
      key: const ValueKey('inventory-barcode-scan'),
      tooltip: '本地扫码填条码',
      onPressed: widget.enabled && !_scanning ? _scan : null,
      icon: _scanning
          ? const SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : const Icon(Icons.qr_code_scanner_outlined),
    );
  }
}

class _RecognitionCard extends ConsumerStatefulWidget {
  const _RecognitionCard({required this.onRecognized, this.onBarcodeDetected});
  final ValueChanged<InventoryRecognizeCandidate> onRecognized;
  final ValueChanged<String>? onBarcodeDetected;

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
      final picked = await pickValidatedInventoryImage(
        ref.read(inventoryImagePickerProvider),
        source,
      );
      if (picked == null || !mounted) return;
      _image =
          'data:image/${picked.mimeSubtype};base64,${base64Encode(picked.bytes)}';
      final barcode = await ref
          .read(inventoryBarcodeScannerProvider)
          .decodeImageBytes(picked.bytes);
      if (!mounted) return;
      if (barcode != null) {
        widget.onBarcodeDetected?.call(barcode);
        _message = '已本地识别条码 $barcode（可直接保存，或点开始识别由 AI 补充）';
      }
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
