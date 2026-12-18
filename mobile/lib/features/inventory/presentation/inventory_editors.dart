part of 'inventory_page.dart';

class _SheetFrame extends StatelessWidget {
  const _SheetFrame({
    required this.title,
    required this.child,
    this.subtitle,
    this.actions = const [],
    this.titleKey,
  });

  final String title;
  final String? subtitle;
  final Widget child;
  final List<Widget> actions;
  final Key? titleKey;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SafeArea(
        top: false,
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * 0.92,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 8, 4),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            title,
                            key: titleKey,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.titleLarge
                                ?.copyWith(fontWeight: FontWeight.w900),
                          ),
                          if (subtitle != null)
                            Padding(
                              padding: const EdgeInsets.only(top: 2),
                              child: Text(
                                subtitle!,
                                style: Theme.of(context).textTheme.bodySmall
                                    ?.copyWith(color: scheme.onSurfaceVariant),
                              ),
                            ),
                        ],
                      ),
                    ),
                    IconButton(
                      key: const ValueKey('inventory-sheet-close'),
                      tooltip: '关闭',
                      onPressed: () => Navigator.of(context).maybePop(),
                      icon: const Icon(Icons.close),
                    ),
                  ],
                ),
              ),
              Flexible(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
                  child: child,
                ),
              ),
              if (actions.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 4, 20, 14),
                  child: Wrap(
                    alignment: WrapAlignment.end,
                    spacing: 8,
                    runSpacing: 8,
                    children: actions,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ItemDetailsSheet extends StatelessWidget {
  const _ItemDetailsSheet({
    required this.item,
    required this.categories,
    required this.today,
    required this.busy,
  });

  final InventoryItem item;
  final List<InventoryCategory> categories;
  final String today;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final appearance = inventoryResolveAppearance(item, categories);
    final category = inventoryCategoryPath(categories, item.categoryId);
    return _SheetFrame(
      title: item.name,
      titleKey: const ValueKey('inventory-item-details'),
      subtitle:
          '${item.spec.trim().isEmpty ? category : '${item.spec} · $category'} · ${item.batches.length} 批',
      actions: [
        TextButton(
          key: const ValueKey('inventory-archive-item'),
          onPressed: busy
              ? null
              : () => Navigator.of(context).pop(_DetailAction.archive),
          child: Text(item.archived ? '恢复物品' : '归档物品'),
        ),
        if (!item.archived)
          FilledButton.icon(
            key: const ValueKey('inventory-restock'),
            onPressed: busy
                ? null
                : () => Navigator.of(context).pop(_DetailAction.restock),
            icon: const Icon(Icons.add_box_outlined),
            label: const Text('补一批'),
          ),
      ],
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              _AppearanceBadge(appearance: appearance, size: 48),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      category,
                      style: Theme.of(context).textTheme.titleSmall,
                    ),
                    const SizedBox(height: 2),
                    Text(
                      item.archived ? '已归档，库存只读' : '库存状态可随时更新',
                      style: Theme.of(context).textTheme.bodySmall
                          ?.copyWith(color: scheme.onSurfaceVariant),
                    ),
                  ],
                ),
              ),
              OutlinedButton(
                key: const ValueKey('inventory-edit-item'),
                onPressed: busy
                    ? null
                    : () => Navigator.of(context).pop(_DetailAction.edit),
                child: const Text('编辑'),
              ),
            ],
          ),
          if (item.barcode.isNotEmpty) SelectableText('条码 ${item.barcode}'),
          if (!item.archived)
            TextButton(
              onPressed: busy
                  ? null
                  : () => Navigator.pop(context, _DetailAction.toggleRestock),
              child: Text(item.needRestock ? '移出待买' : '加入待买'),
            ),
          const SizedBox(height: 16),
          Row(
            children: [
              Text(
                '存放与到期',
                style: Theme.of(context).textTheme.titleSmall
                    ?.copyWith(fontWeight: FontWeight.w800),
              ),
              const Spacer(),
              Text(
                '共 ${item.batches.length} 批',
                style: Theme.of(context).textTheme.bodySmall
                    ?.copyWith(color: scheme.onSurfaceVariant),
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (item.batches.isEmpty)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                color: scheme.surfaceContainerLow,
                borderRadius: BorderRadius.circular(12),
              ),
              child: const Text('还没有库存批次，可添加一批。'),
            ),
          for (final batch in item.batches) ...[
            _BatchDetailCard(
              batch: batch,
              today: today,
              enabled: !busy && !item.archived,
            ),
            if (!item.archived && batch.status != StockStatus.none)
              Wrap(
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  if ((batch.quantity ?? 0) > 0)
                    for (final delta in [-1, 1])
                      OutlinedButton(
                        onPressed: busy || batch.quantity! + delta > 1000000
                            ? null
                            : () => Navigator.pop(context, (
                                batch: batch,
                                delta: delta,
                              )),
                        child: Text(delta < 0 ? '-1' : '+1'),
                      ),
                  TextButton(
                    onPressed: busy
                        ? null
                        : () => Navigator.pop(context, (finish: batch)),
                    child: const Text('标记用完'),
                  ),
                ],
              ),
            const SizedBox(height: 8),
          ],
          if (!item.archived && item.batches.isNotEmpty)
            Text(
              '用完后可更新状态恢复。到期日可留空。',
              style: Theme.of(context).textTheme.bodySmall
                  ?.copyWith(color: scheme.onSurfaceVariant),
            ),
        ],
      ),
    );
  }
}

class _BatchDetailCard extends StatelessWidget {
  const _BatchDetailCard({
    required this.batch,
    required this.today,
    required this.enabled,
  });

  final StockBatch batch;
  final String today;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final warning =
        batch.status != StockStatus.none &&
        const [
          InventoryExpiryState.expired,
          InventoryExpiryState.soon,
        ].contains(inventoryExpiryState(batch.expiresOn, today));
    return Container(
      key: ValueKey('inventory-batch-${batch.id}'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerLow,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        batch.location.trim().isEmpty ? '未设位置' : batch.location,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleSmall,
                      ),
                    ),
                    const SizedBox(width: 8),
                    _StockBadge(status: batch.status),
                  ],
                ),
                const SizedBox(height: 3),
                Text(
                  inventoryBatchExpiryLabel(batch.expiresOn, today),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: warning ? scheme.error : scheme.onSurfaceVariant,
                    fontWeight: warning ? FontWeight.w700 : null,
                  ),
                ),
                for (final label in [
                  inventoryQuantityLabel(batch.quantity, batch.unit),
                  inventoryOpenedDaysLabel(batch.openedOn, today),
                ])
                  if (label.isNotEmpty) Text(label),
                if (batch.confirmedOn.isNotEmpty)
                  Text(
                    '上次确认 ${batch.confirmedOn}',
                    style: Theme.of(context).textTheme.labelSmall
                        ?.copyWith(color: scheme.onSurfaceVariant),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          OutlinedButton(
            key: ValueKey('inventory-batch-update-${batch.id}'),
            onPressed: enabled ? () => Navigator.of(context).pop(batch) : null,
            child: const Text('更新状态'),
          ),
        ],
      ),
    );
  }
}

class _ItemEditorSheet extends StatefulWidget {
  const _ItemEditorSheet({
    required this.item,
    required this.categories,
    required this.existingItems,
    required this.onRestock,
    required this.today,
    required this.onSave,
    required this.onError,
    required this.buying,
    this.presetCategoryId,
    this.presetLocation = '',
  });

  final InventoryItem? item;
  final List<InventoryCategory> categories;
  final List<InventoryItem> existingItems;
  final Future<_SubmitResult> Function(InventoryItem, InventoryBatchInput)
  onRestock;
  final String today;
  final bool buying;
  final String? presetCategoryId;
  final String presetLocation;
  final Future<_SubmitResult> Function(
    InventoryItemInput input,
    InventoryBatchInput batch,
  )
  onSave;
  final void Function(Object error) onError;

  @override
  State<_ItemEditorSheet> createState() => _ItemEditorSheetState();
}

class _ItemEditorSheetState extends State<_ItemEditorSheet> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _name;
  late final TextEditingController _spec;
  late final TextEditingController _barcode;
  final _extra = _BatchFields();
  InventoryItem? _restock;
  String? _matchedId;
  List<String> _warnings = const [];
  late final TextEditingController _location;
  late final TextEditingController _expiry;
  String? _categoryId;
  StockStatus _status = StockStatus.have;
  InventoryAppearance? _appearance;
  String? _error;
  String? _barcodeMessage;
  bool _barcodeMessageIsError = false;
  bool _submitting = false;

  bool get _creating => widget.item == null;

  List<InventoryCategory> get _categoryOptions {
    final current = _categoryId;
    final options = widget.categories.where((category) {
      if (!category.archived) {
        return true;
      }
      return category.id == current || category.id == widget.item?.categoryId;
    }).toList();
    return inventorySortedCategories(options);
  }

  InventoryAppearance get _fallbackAppearance {
    final seen = <String>{};
    String? id = _categoryId;
    while (id != null && id.isNotEmpty && seen.add(id)) {
      final category = widget.categories
          .where((candidate) => candidate.id == id)
          .firstOrNull;
      final appearance = category?.appearance;
      if (appearance != null) {
        return appearance;
      }
      id = category?.parentId;
    }
    return defaultInventoryAppearance;
  }

  @override
  void initState() {
    super.initState();
    final item = widget.item;
    _name = TextEditingController(text: item?.name ?? '');
    _barcode = TextEditingController(text: item?.barcode);
    _spec = TextEditingController(text: item?.spec ?? '');
    _location = TextEditingController(
      text: item == null ? widget.presetLocation : '',
    );
    _expiry = TextEditingController();
    if (widget.buying) _status = StockStatus.none;
    final preset = widget.presetCategoryId;
    final presetExists = preset == null
        ? false
        : widget.categories.any((category) => category.id == preset);
    _categoryId = item?.categoryId ?? (presetExists ? preset : null);
    _appearance = item?.appearance?.copy();
    if (item != null) {
      _status = item.batches.isNotEmpty
          ? item.batches.first.status
          : StockStatus.have;
    }
  }

  @override
  void dispose() {
    _name.dispose();
    _barcode.dispose();
    _spec.dispose();
    _location.dispose();
    _extra.dispose();
    _expiry.dispose();
    super.dispose();
  }

  InventoryItem? get _duplicate {
    if (!_creating) return null;
    return widget.existingItems
            .where((i) => !i.archived && i.id == _matchedId)
            .firstOrNull ??
        inventoryMatchExistingItem(
          widget.existingItems,
          barcode: _barcode.text,
          name: _name.text,
        );
  }

  void _applyDetectedBarcode(String barcode) {
    if (!mounted || _submitting) return;
    setState(() {
      _barcode.text = barcode;
      _matchedId = null;
      _error = null;
      _barcodeMessage = '已本地识别条码 $barcode';
      _barcodeMessageIsError = false;
    });
  }

  void _applyCandidate(InventoryRecognizeCandidate candidate) {
    if (!mounted || _submitting) return;
    setState(() {
      for (final entry in {
        _name: candidate.name,
        _spec: candidate.spec,
        _barcode: candidate.barcode,
        _location: candidate.location,
        _expiry: candidate.expiresOn,
        _extra.opened: candidate.openedOn,
        _extra.unit: candidate.unit,
        _extra.quantity: inventoryQuantityLabel(candidate.quantity, ''),
      }.entries) {
        if (entry.value.trim().isNotEmpty) entry.key.text = entry.value;
      }
      if (widget.categories.any(
        (c) => !c.archived && c.id == candidate.categoryId,
      )) {
        _categoryId = candidate.categoryId;
      }
      _matchedId = candidate.matchedItemId;
      _warnings = candidate.warnings;
      _error = null;
    });
  }

  Future<void> _submit() async {
    if (_submitting || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    final input = InventoryItemInput(
      needRestock: widget.buying ? true : null,
      name: _name.text,
      spec: _spec.text,
      barcode: _barcode.text,
      categoryId: _categoryId,
      appearance: _appearance,
    );
    final batch = InventoryBatchInput(
      location: _location.text,
      status: _status,
      expiresOn: _expiry.text,
      quantity: double.tryParse(_extra.quantity.text.trim()),
      unit: _extra.unit.text,
      openedOn: _extra.opened.text,
    );
    try {
      final result = await widget.onSave(input, batch);
      if (!mounted) {
        return;
      }
      Navigator.of(context).pop(result);
    } catch (error) {
      if (!mounted) {
        return;
      }
      widget.onError(error);
      setState(() => _error = inventoryErrorMessage(error));
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final duplicate = _duplicate;
    final target = _restock;
    if (target != null) {
      return _BatchEditorSheet(
        item: target,
        batch: null,
        today: widget.today,
        onError: widget.onError,
        onSave: (input) => widget.onRestock(target, input),
        presetLocation: _location.text,
        draft: (
          expiry: _expiry.text,
          quantity: _extra.quantity.text,
          unit: _extra.unit.text,
          opened: _extra.opened.text,
          status: widget.buying ? StockStatus.have : _status,
        ),
      );
    }
    final scheme = Theme.of(context).colorScheme;
    return _SheetFrame(
      title: _creating ? '添加物品' : '编辑物品',
      subtitle: _creating ? '名称必填，库存与到期日可稍后补充' : '分类与外观可调整，库存状态在详情中更新',
      actions: [
        TextButton(
          key: const ValueKey('inventory-item-cancel'),
          onPressed: _submitting ? null : () => Navigator.of(context).pop(),
          child: const Text('取消'),
        ),
        FilledButton(
          key: const ValueKey('inventory-item-save'),
          onPressed: _submitting ? null : _submit,
          child: Text(_submitting ? '保存中…' : (_creating ? '添加物品' : '保存物品')),
        ),
      ],
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (_creating) ...[
              _RecognitionCard(
                onRecognized: _applyCandidate,
                onBarcodeDetected: _applyDetectedBarcode,
              ),
              for (final warning in _warnings) Text(warning),
              const SizedBox(height: 12),
            ],
            TextFormField(
              key: const ValueKey('inventory-item-name'),
              controller: _name,
              textInputAction: TextInputAction.next,
              onChanged: (_) => setState(() => _matchedId = null),
              decoration: const InputDecoration(
                labelText: '名称',
                border: OutlineInputBorder(),
              ),
              validator: (value) => validateRequiredInventoryText(
                value,
                maxLength: inventoryMaxTextLength,
              ),
            ),
            const SizedBox(height: 12),
            TextFormField(
              key: const ValueKey('inventory-item-spec'),
              controller: _spec,
              textInputAction: TextInputAction.next,
              decoration: const InputDecoration(
                labelText: '规格（可选）',
                border: OutlineInputBorder(),
              ),
              validator: (value) => validateOptionalInventoryText(
                value,
                maxLength: inventoryMaxTextLength,
              ),
            ),
            const SizedBox(height: 12),
            TextFormField(
              key: const ValueKey('inventory-item-barcode'),
              controller: _barcode,
              onChanged: (_) => setState(() {
                _matchedId = null;
                _barcodeMessage = null;
                _barcodeMessageIsError = false;
              }),
              decoration: InputDecoration(
                labelText: '条码（选填）',
                border: const OutlineInputBorder(),
                suffixIcon: _BarcodeScanButton(
                  enabled: !_submitting,
                  onBarcodeDetected: _applyDetectedBarcode,
                  onStatus: (message, {required bool isError}) {
                    if (!mounted) return;
                    setState(() {
                      _barcodeMessage = message;
                      _barcodeMessageIsError = isError;
                    });
                  },
                ),
              ),
              validator: (value) =>
                  validateOptionalInventoryText(value, maxLength: 64),
            ),
            if (_barcodeMessage != null) ...[
              const SizedBox(height: 6),
              Text(
                _barcodeMessage!,
                key: const ValueKey('inventory-barcode-message'),
                style: TextStyle(
                  fontSize: 12,
                  color: _barcodeMessageIsError
                      ? scheme.error
                      : scheme.onSurfaceVariant,
                ),
              ),
            ],
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              key: const ValueKey('inventory-item-category'),
              initialValue: _categoryId ?? '',
              isExpanded: true,
              decoration: const InputDecoration(
                labelText: '分类',
                border: OutlineInputBorder(),
              ),
              items: [
                const DropdownMenuItem(value: '', child: Text('未分类')),
                for (final category in _categoryOptions)
                  DropdownMenuItem(
                    value: category.id,
                    child: Text(
                      inventoryCategoryPath(widget.categories, category.id),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
              ],
              onChanged: (value) => setState(() {
                _categoryId = value == null || value.isEmpty ? null : value;
              }),
            ),
            if (duplicate != null)
              Card(
                key: const ValueKey('inventory-item-duplicate-hint'),
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    children: [
                      Text('已有物品「${duplicate.name}」，可继续另建或补货。'),
                      TextButton(
                        onPressed: _submitting
                            ? null
                            : () => setState(() => _restock = duplicate),
                        child: const Text('给该物品补一批'),
                      ),
                    ],
                  ),
                ),
              ),
            const SizedBox(height: 14),
            _AppearanceField(
              value: _appearance,
              fallback: _fallbackAppearance,
              onChanged: (value) => setState(() => _appearance = value),
            ),
            if (_creating) ...[
              const Divider(height: 28),
              Text(
                '第一批库存',
                style: Theme.of(context).textTheme.titleSmall
                    ?.copyWith(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 10),
              TextFormField(
                key: const ValueKey('inventory-item-location'),
                controller: _location,
                textInputAction: TextInputAction.next,
                decoration: const InputDecoration(
                  labelText: '存放位置（可选）',
                  hintText: '如：厨房抽屉',
                  border: OutlineInputBorder(),
                ),
                validator: (value) => validateOptionalInventoryText(
                  value,
                  maxLength: inventoryMaxLocationLength,
                ),
              ),
              const SizedBox(height: 12),
              _StatusChips(
                keyPrefix: 'inventory-item-status',
                value: _status,
                onChanged: (status) => setState(() => _status = status),
              ),
              const SizedBox(height: 12),
              _ExpiryField(
                key: const ValueKey('inventory-item-expiry'),
                controller: _expiry,
              ),
              _extra.build('inventory-item'),
            ],
            if (_error != null) ...[
              const SizedBox(height: 12),
              Text(
                _error!,
                key: const ValueKey('inventory-form-error'),
                style: TextStyle(color: scheme.error),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _BatchEditorSheet extends StatefulWidget {
  const _BatchEditorSheet({
    required this.item,
    required this.batch,
    required this.today,
    required this.onSave,
    required this.onError,
    this.presetLocation = '',
    this.draft,
  });

  final InventoryItem item;
  final StockBatch? batch;
  final String today;
  final String presetLocation;
  final ({
    String expiry,
    String quantity,
    String unit,
    String opened,
    StockStatus status,
  })?
  draft;
  final Future<_SubmitResult> Function(InventoryBatchInput input) onSave;
  final void Function(Object error) onError;

  @override
  State<_BatchEditorSheet> createState() => _BatchEditorSheetState();
}

class _BatchEditorSheetState extends State<_BatchEditorSheet> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _location;
  late final TextEditingController _expiry;
  late StockStatus _status;
  final _extra = _BatchFields();
  String? _error;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    final batch = widget.batch;
    _location = TextEditingController(
      text: batch?.location ?? widget.presetLocation,
    );
    _expiry = TextEditingController(
      text: batch?.expiresOn ?? widget.draft?.expiry,
    );
    _status = batch?.status ?? widget.draft?.status ?? StockStatus.have;
    _extra.quantity.text =
        widget.draft?.quantity ?? inventoryQuantityLabel(batch?.quantity, '');
    _extra.unit.text = batch?.unit ?? widget.draft?.unit ?? '';
    _extra.opened.text = batch?.openedOn ?? widget.draft?.opened ?? '';
  }

  @override
  void dispose() {
    _location.dispose();
    _extra.dispose();
    _expiry.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_submitting || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final result = await widget.onSave(
        InventoryBatchInput(
          location: _location.text,
          status: _status,
          expiresOn: _expiry.text,
          quantity: double.tryParse(_extra.quantity.text.trim()),
          clearQuantity:
              widget.batch?.quantity != null &&
              _extra.quantity.text.trim().isEmpty,
          unit: _extra.unit.text,
          openedOn: _extra.opened.text,
        ),
      );
      if (!mounted) {
        return;
      }
      Navigator.of(context).pop(result);
    } catch (error) {
      if (!mounted) {
        return;
      }
      widget.onError(error);
      setState(() => _error = inventoryErrorMessage(error));
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final updating = widget.batch != null;
    return _SheetFrame(
      title: updating ? '更新库存' : '补一批',
      subtitle: widget.item.name,
      actions: [
        TextButton(
          key: const ValueKey('inventory-batch-cancel'),
          onPressed: _submitting ? null : () => Navigator.of(context).pop(),
          child: const Text('取消'),
        ),
        FilledButton(
          key: const ValueKey('inventory-batch-save'),
          onPressed: _submitting ? null : _submit,
          child: Text(_submitting ? '保存中…' : (updating ? '保存状态' : '添加批次')),
        ),
      ],
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextFormField(
              key: const ValueKey('inventory-batch-location'),
              controller: _location,
              textInputAction: TextInputAction.next,
              decoration: const InputDecoration(
                labelText: '存放位置（可选）',
                hintText: '如：冰箱冷藏',
                border: OutlineInputBorder(),
              ),
              validator: (value) => validateOptionalInventoryText(
                value,
                maxLength: inventoryMaxLocationLength,
              ),
            ),
            const SizedBox(height: 14),
            _StatusChips(
              keyPrefix: 'inventory-batch-status',
              value: _status,
              onChanged: (status) => setState(() => _status = status),
            ),
            const SizedBox(height: 12),
            _ExpiryField(
              key: const ValueKey('inventory-batch-expiry'),
              controller: _expiry,
            ),
            _extra.build('inventory-batch'),
            const SizedBox(height: 6),
            Text(
              '到期日只接受真实日期，可留空；状态与日期会带上原版本提交。',
              style: Theme.of(context).textTheme.bodySmall
                  ?.copyWith(color: scheme.onSurfaceVariant),
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              Text(
                _error!,
                key: const ValueKey('inventory-form-error'),
                style: TextStyle(color: scheme.error),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _StatusChips extends StatelessWidget {
  const _StatusChips({
    required this.keyPrefix,
    required this.value,
    required this.onChanged,
  });

  final String keyPrefix;
  final StockStatus value;
  final ValueChanged<StockStatus> onChanged;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('库存状态', style: Theme.of(context).textTheme.labelMedium),
        const SizedBox(height: 6),
        Wrap(
          spacing: 8,
          runSpacing: 6,
          children: [
            for (final status in StockStatus.values)
              ChoiceChip(
                key: ValueKey('$keyPrefix-${status.wire}'),
                selected: value == status,
                avatar: Icon(_statusIcon(status), size: 16),
                label: Text(status.label),
                onSelected: (_) => onChanged(status),
              ),
          ],
        ),
      ],
    );
  }
}

class _BatchFields {
  final quantity = TextEditingController();
  final unit = TextEditingController();
  final opened = TextEditingController();
  void dispose() {
    quantity.dispose();
    unit.dispose();
    opened.dispose();
  }

  Widget build(String prefix) => Column(
    children: [
      const SizedBox(height: 12),
      TextFormField(
        key: ValueKey('$prefix-quantity'),
        controller: quantity,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        validator: validateOptionalInventoryQuantity,
        decoration: const InputDecoration(
          labelText: '数量（选填）',
          errorMaxLines: 2,
          border: OutlineInputBorder(),
        ),
      ),
      const SizedBox(height: 12),
      TextFormField(
        key: ValueKey('$prefix-unit'),
        controller: unit,
        validator: (value) =>
            validateOptionalInventoryText(value, maxLength: 20),
        decoration: const InputDecoration(
          labelText: '单位（选填）',
          border: OutlineInputBorder(),
        ),
      ),
      const SizedBox(height: 12),
      _ExpiryField(
        key: ValueKey('$prefix-opened'),
        controller: opened,
        opening: true,
      ),
    ],
  );
}

class _ExpiryField extends StatelessWidget {
  final bool opening;
  const _ExpiryField({
    required this.controller,
    this.opening = false,
    super.key,
  });

  final TextEditingController controller;

  @override
  Widget build(BuildContext context) {
    return TextFormField(
      controller: controller,
      keyboardType: TextInputType.datetime,
      decoration: InputDecoration(
        labelText: opening ? '开封日期（选填）' : '到期日（可选）',
        hintText: 'YYYY-MM-DD',
        border: const OutlineInputBorder(),
        suffixIcon: IconButton(
          key: ValueKey(
            opening ? 'inventory-opened-pick' : 'inventory-expiry-pick',
          ),
          tooltip: opening ? '选择开封日期' : '选择到期日',
          onPressed: () => _pickInventoryDate(context, controller),
          icon: const Icon(Icons.calendar_month_outlined),
        ),
      ),
      validator: validateOptionalInventoryDate,
    );
  }
}

Future<void> _pickInventoryDate(
  BuildContext context,
  TextEditingController controller,
) async {
  final initial = parseInventoryDate(controller.text);
  final picked = await showDatePicker(
    context: context,
    initialDate: initial ?? DateTime.now(),
    firstDate: DateTime(
      initial != null && initial.year < 2000 ? initial.year : 2000,
    ),
    lastDate: DateTime(
      initial != null && initial.year > 2100 ? initial.year : 2100,
      12,
      31,
    ),
  );
  if (context.mounted && picked != null) {
    controller.text = formatInventoryDate(picked);
  }
}

class _CategoryEditorSheet extends StatefulWidget {
  const _CategoryEditorSheet({
    required this.category,
    required this.categories,
    required this.onSave,
    required this.onError,
    this.presetParentId,
  });

  final InventoryCategory? category;
  final List<InventoryCategory> categories;
  final String? presetParentId;
  final Future<_SubmitResult> Function(InventoryCategoryInput input) onSave;
  final void Function(Object error) onError;

  @override
  State<_CategoryEditorSheet> createState() => _CategoryEditorSheetState();
}

class _CategoryEditorSheetState extends State<_CategoryEditorSheet> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _name;
  late final TextEditingController _sortOrder;
  String? _parentId;
  late ItemKind _kind;
  InventoryAppearance? _appearance;
  String? _error;
  bool _submitting = false;

  bool get _creating => widget.category == null;

  bool get _hasChildren {
    final category = widget.category;
    return category != null &&
        widget.categories.any((child) => child.parentId == category.id);
  }

  Set<String> get _descendantIds {
    final category = widget.category;
    if (category == null) {
      return const {};
    }
    final result = <String>{};
    var frontier = {category.id};
    while (frontier.isNotEmpty) {
      final next = <String>{};
      for (final candidate in widget.categories) {
        final parentId = candidate.parentId;
        if (parentId != null && frontier.contains(parentId)) {
          if (result.add(candidate.id)) {
            next.add(candidate.id);
          }
        }
      }
      frontier = next;
    }
    return result;
  }

  List<InventoryCategory> get _parentOptions {
    final category = widget.category;
    final descendants = _descendantIds;
    final options = widget.categories.where((candidate) {
      if (candidate.parentId != null ||
          candidate.id == category?.id ||
          descendants.contains(candidate.id)) {
        return false;
      }
      if (candidate.archived && candidate.id != category?.parentId) {
        return false;
      }
      if (category != null && candidate.kind != category.kind) {
        return false;
      }
      return true;
    }).toList();
    return inventorySortedCategories(options);
  }

  InventoryCategory? get _selectedParent {
    return widget.categories
        .where((category) => category.id == _parentId)
        .firstOrNull;
  }

  ItemKind get _effectiveKind => _selectedParent?.kind ?? _kind;

  InventoryCategory? get _duplicate {
    final term = _name.text.trim().toLowerCase();
    if (term.isEmpty) {
      return null;
    }
    final parent = _parentId ?? '';
    return widget.categories
        .where(
          (category) =>
              category.id != widget.category?.id &&
              (category.parentId ?? '') == parent &&
              category.name.trim().toLowerCase() == term,
        )
        .firstOrNull;
  }

  InventoryAppearance get _fallbackAppearance {
    final parent = _selectedParent;
    if (parent != null) {
      return parent.appearance ?? defaultInventoryAppearance;
    }
    return defaultInventoryAppearance;
  }

  @override
  void initState() {
    super.initState();
    final category = widget.category;
    _name = TextEditingController(text: category?.name ?? '');
    _sortOrder = TextEditingController(text: '${category?.sortOrder ?? 0}');
    final preset = widget.presetParentId;
    final presetCategory = preset == null
        ? null
        : widget.categories
              .where((candidate) => candidate.id == preset)
              .firstOrNull;
    _parentId =
        category?.parentId ??
        (presetCategory != null && presetCategory.parentId == null
            ? presetCategory.id
            : null);
    _kind = category?.kind ?? presetCategory?.kind ?? ItemKind.other;
    _appearance = category?.appearance?.copy();
  }

  @override
  void dispose() {
    _name.dispose();
    _sortOrder.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_submitting || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final result = await widget.onSave(
        InventoryCategoryInput(
          name: _name.text,
          parentId: _parentId,
          kind: _effectiveKind,
          appearance: _appearance,
          sortOrder: int.parse(_sortOrder.text.trim()),
        ),
      );
      if (!mounted) {
        return;
      }
      Navigator.of(context).pop(result);
    } catch (error) {
      if (!mounted) {
        return;
      }
      widget.onError(error);
      setState(() => _error = inventoryErrorMessage(error));
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final duplicate = _duplicate;
    return _SheetFrame(
      title: _creating ? '添加分类' : '编辑分类',
      subtitle: _parentId == null ? '一级分类' : '子分类，继承上级用途',
      actions: [
        TextButton(
          key: const ValueKey('inventory-category-cancel'),
          onPressed: _submitting ? null : () => Navigator.of(context).pop(),
          child: const Text('取消'),
        ),
        FilledButton(
          key: const ValueKey('inventory-category-save'),
          onPressed: _submitting ? null : _submit,
          child: Text(_submitting ? '保存中…' : (_creating ? '添加分类' : '保存分类')),
        ),
      ],
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextFormField(
              key: const ValueKey('inventory-category-name'),
              controller: _name,
              textInputAction: TextInputAction.next,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(
                labelText: '分类名称',
                border: OutlineInputBorder(),
              ),
              validator: (value) => validateRequiredInventoryText(
                value,
                maxLength: inventoryMaxCategoryNameLength,
              ),
            ),
            if (duplicate != null) ...[
              const SizedBox(height: 6),
              Text(
                '同级已有「${duplicate.name}」${duplicate.archived ? '（已归档）' : ''}，请确认是否需要另建。',
                key: const ValueKey('inventory-category-duplicate-hint'),
                style: Theme.of(context).textTheme.bodySmall
                    ?.copyWith(color: scheme.onSurfaceVariant),
              ),
            ],
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              key: const ValueKey('inventory-category-parent'),
              initialValue: _parentId ?? '',
              isExpanded: true,
              decoration: InputDecoration(
                labelText: '上级分类',
                helperText: _hasChildren ? '含子分类，不能移动到其他分类下' : '只支持放在一级分类下',
                border: const OutlineInputBorder(),
              ),
              items: [
                const DropdownMenuItem(value: '', child: Text('一级分类')),
                for (final parent in _parentOptions)
                  DropdownMenuItem(
                    value: parent.id,
                    child: Text(parent.name, overflow: TextOverflow.ellipsis),
                  ),
              ],
              onChanged: _hasChildren
                  ? null
                  : (value) => setState(() {
                      _parentId = value == null || value.isEmpty ? null : value;
                    }),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<ItemKind>(
              key: const ValueKey('inventory-category-kind'),
              initialValue: _effectiveKind,
              isExpanded: true,
              decoration: const InputDecoration(
                labelText: '用途',
                border: OutlineInputBorder(),
              ),
              items: [
                for (final kind in ItemKind.values)
                  DropdownMenuItem(value: kind, child: Text(kind.label)),
              ],
              onChanged: (!_creating || _parentId != null)
                  ? null
                  : (value) => setState(() => _kind = value ?? ItemKind.other),
            ),
            const SizedBox(height: 12),
            TextFormField(
              key: const ValueKey('inventory-category-sort'),
              controller: _sortOrder,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(
                labelText: '排序',
                helperText: '数字越小越靠前',
                border: OutlineInputBorder(),
              ),
              validator: validateInventorySortOrder,
            ),
            const SizedBox(height: 14),
            _AppearanceField(
              value: _appearance,
              fallback: _fallbackAppearance,
              onChanged: (value) => setState(() => _appearance = value),
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              Text(
                _error!,
                key: const ValueKey('inventory-form-error'),
                style: TextStyle(color: scheme.error),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _AppearanceField extends StatelessWidget {
  const _AppearanceField({
    required this.value,
    required this.fallback,
    required this.onChanged,
  });

  final InventoryAppearance? value;
  final InventoryAppearance fallback;
  final ValueChanged<InventoryAppearance?> onChanged;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final preview = value ?? fallback;
    return InkWell(
      key: const ValueKey('inventory-appearance-field'),
      borderRadius: BorderRadius.circular(12),
      onTap: () async {
        final choice = await showDialog<_AppearanceChoice>(
          context: context,
          builder: (context) =>
              _AppearanceDialog(current: value?.copy(), fallback: fallback),
        );
        if (choice != null) {
          onChanged(choice.appearance);
        }
      },
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          border: Border.all(color: scheme.outlineVariant),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          children: [
            _AppearanceBadge(appearance: preview, size: 38),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('外观', style: Theme.of(context).textTheme.titleSmall),
                  Text(
                    value == null ? '跟随分类' : '自定义外观',
                    style: Theme.of(context).textTheme.bodySmall
                        ?.copyWith(color: scheme.onSurfaceVariant),
                  ),
                ],
              ),
            ),
            Icon(Icons.chevron_right, color: scheme.onSurfaceVariant),
          ],
        ),
      ),
    );
  }
}

class _AppearanceChoice {
  const _AppearanceChoice(this.appearance);

  final InventoryAppearance? appearance;
}

class _AppearanceDialog extends StatefulWidget {
  const _AppearanceDialog({required this.current, required this.fallback});

  final InventoryAppearance? current;
  final InventoryAppearance fallback;

  @override
  State<_AppearanceDialog> createState() => _AppearanceDialogState();
}

class _AppearanceDialogState extends State<_AppearanceDialog> {
  static const _colors = [
    '#0F766E',
    '#2563EB',
    '#7C3AED',
    '#EA580C',
    '#DC2626',
    '#64748B',
  ];

  late final TextEditingController _value;
  late AppearanceKind _kind;
  late String _color;
  String? _error;

  @override
  void initState() {
    super.initState();
    final current = widget.current;
    _value = TextEditingController(
      text: current?.value ?? widget.fallback.value,
    );
    _kind = current?.kind ?? AppearanceKind.emoji;
    _color = current?.color ?? widget.fallback.color;
  }

  @override
  void dispose() {
    _value.dispose();
    super.dispose();
  }

  void _save() {
    final appearance = InventoryAppearance(
      kind: _kind,
      value: _value.text.trim(),
      color: _color,
    );
    final error = validateInventoryAppearance(appearance);
    if (error != null) {
      setState(() => _error = error);
      return;
    }
    Navigator.of(context).pop(_AppearanceChoice(appearance));
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('选择外观'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SegmentedButton<AppearanceKind>(
              segments: const [
                ButtonSegment(
                  value: AppearanceKind.emoji,
                  icon: Icon(Icons.emoji_emotions_outlined),
                  label: Text('表情'),
                ),
                ButtonSegment(
                  value: AppearanceKind.icon,
                  icon: Icon(Icons.widgets_outlined),
                  label: Text('图标'),
                ),
              ],
              selected: {_kind},
              onSelectionChanged: (selection) =>
                  setState(() => _kind = selection.first),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('inventory-appearance-value'),
              controller: _value,
              maxLength: 120,
              decoration: InputDecoration(
                labelText: _kind == AppearanceKind.emoji ? '表情符号' : '图标名称',
                hintText: _kind == AppearanceKind.emoji ? '如：🧴' : '如：medicine',
                border: const OutlineInputBorder(),
                counterText: '',
              ),
            ),
            const SizedBox(height: 12),
            Text('颜色', style: Theme.of(context).textTheme.labelMedium),
            const SizedBox(height: 8),
            Wrap(
              spacing: 10,
              runSpacing: 8,
              children: [
                for (final color in _colors)
                  InkWell(
                    key: ValueKey(
                      'inventory-appearance-color-${color.substring(1)}',
                    ),
                    borderRadius: BorderRadius.circular(999),
                    onTap: () => setState(() => _color = color),
                    child: Container(
                      width: 32,
                      height: 32,
                      decoration: BoxDecoration(
                        color: _appearanceColor(
                          color,
                          Theme.of(context).colorScheme.primary,
                        ),
                        shape: BoxShape.circle,
                        border: Border.all(
                          color: _color == color
                              ? Theme.of(context).colorScheme.onSurface
                              : Colors.transparent,
                          width: 2,
                        ),
                      ),
                      child: _color == color
                          ? const Icon(
                              Icons.check,
                              size: 18,
                              color: Colors.white,
                            )
                          : null,
                    ),
                  ),
              ],
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(
                _error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          key: const ValueKey('inventory-appearance-follow'),
          onPressed: () =>
              Navigator.of(context).pop(const _AppearanceChoice(null)),
          child: const Text('跟随分类'),
        ),
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('取消'),
        ),
        FilledButton(
          key: const ValueKey('inventory-appearance-save'),
          onPressed: _save,
          child: const Text('保存'),
        ),
      ],
    );
  }
}
