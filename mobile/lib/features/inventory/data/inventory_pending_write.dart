/// 物品新增（物品 / 批次 / 分类）的跨进程待确认记录。
///
/// 记录顶层必须含 `request_id`，与首次发送使用的幂等键一致；
/// 解析不通过时抛 [FormatException]，由页面阻断新的写入而不是猜内容。
library;

import 'inventory_models.dart';

/// 记录结构版本；不兼容版本一律拒绝，避免把旧记录当成新命令重发。
const int inventoryPendingRecordVersion = 1;

enum InventoryPendingKind { item, batch, category }

extension InventoryPendingKindContract on InventoryPendingKind {
  String get wire {
    return switch (this) {
      InventoryPendingKind.item => 'item',
      InventoryPendingKind.batch => 'batch',
      InventoryPendingKind.category => 'category',
    };
  }

  String get action {
    return switch (this) {
      InventoryPendingKind.item => '新增物品',
      InventoryPendingKind.batch => '补货',
      InventoryPendingKind.category => '新增分类',
    };
  }

  static InventoryPendingKind parse(Object? value) {
    return switch (value) {
      'item' => InventoryPendingKind.item,
      'batch' => InventoryPendingKind.batch,
      'category' => InventoryPendingKind.category,
      _ => throw const FormatException('待确认记录类型未知'),
    };
  }
}

/// 首次发送前写入本地、结果未知时保留到核对完成的记录。
class InventoryPendingWrite {
  const InventoryPendingWrite({
    required this.kind,
    required this.requestId,
    required this.savedAt,
    this.itemInput,
    this.batchInput,
    this.itemId,
    this.itemName,
    this.categoryInput,
    this.confirmed = false,
  });

  factory InventoryPendingWrite.item({
    required String requestId,
    required InventoryItemInput itemInput,
    required InventoryBatchInput batchInput,
  }) {
    return InventoryPendingWrite(
      kind: InventoryPendingKind.item,
      requestId: requestId,
      savedAt: DateTime.now().toUtc().toIso8601String(),
      itemInput: itemInput,
      batchInput: batchInput,
    );
  }

  factory InventoryPendingWrite.batch({
    required String requestId,
    required String itemId,
    required String itemName,
    required InventoryBatchInput batchInput,
  }) {
    return InventoryPendingWrite(
      kind: InventoryPendingKind.batch,
      requestId: requestId,
      savedAt: DateTime.now().toUtc().toIso8601String(),
      itemId: itemId,
      itemName: itemName,
      batchInput: batchInput,
    );
  }

  factory InventoryPendingWrite.category({
    required String requestId,
    required InventoryCategoryInput categoryInput,
  }) {
    return InventoryPendingWrite(
      kind: InventoryPendingKind.category,
      requestId: requestId,
      savedAt: DateTime.now().toUtc().toIso8601String(),
      categoryInput: categoryInput,
    );
  }

  final InventoryPendingKind kind;
  final String requestId;
  final String savedAt;
  final InventoryItemInput? itemInput;
  final InventoryBatchInput? batchInput;
  final String? itemId;
  final String? itemName;
  final InventoryCategoryInput? categoryInput;

  /// 服务端已确认，但本地记录尚未清理成功。
  final bool confirmed;

  InventoryPendingWrite copyWith({bool? confirmed}) {
    return InventoryPendingWrite(
      kind: kind,
      requestId: requestId,
      savedAt: savedAt,
      itemInput: itemInput,
      batchInput: batchInput,
      itemId: itemId,
      itemName: itemName,
      categoryInput: categoryInput,
      confirmed: confirmed ?? this.confirmed,
    );
  }

  /// 只用于确认条展示的短编号，避免小屏被整段 UUID 撑开。
  String get shortRequestId {
    return requestId.length <= 8 ? requestId : requestId.substring(0, 8);
  }

  String get bannerTitle {
    if (confirmed) {
      return '已保存，本地记录待清理';
    }
    return '${kind.action}结果待确认';
  }

  /// 供用户核对“原始目标 + 内容”，已按小屏长度截断。
  String get bannerDetail {
    switch (kind) {
      case InventoryPendingKind.item:
        final input = itemInput!;
        final batch = batchInput!;
        final parts = <String>[
          '「${_shortText(input.name)}」',
          if (input.spec.trim().isNotEmpty) _shortText(input.spec, max: 8),
          if (batch.location.trim().isNotEmpty)
            _shortText(batch.location, max: 10),
          batch.status.label,
          if (batch.expiresOn.trim().isNotEmpty)
            _shortText(batch.expiresOn, max: 12),
        ];
        return parts.join(' · ');
      case InventoryPendingKind.batch:
        final batch = batchInput!;
        final rawName = (itemName ?? '').trim();
        final parts = <String>[
          '「${_shortText(rawName.isEmpty ? (itemId ?? '') : rawName)}」',
          if (batch.location.trim().isNotEmpty)
            _shortText(batch.location, max: 10),
          batch.status.label,
          if (batch.expiresOn.trim().isNotEmpty)
            _shortText(batch.expiresOn, max: 12),
        ];
        return parts.join(' · ');
      case InventoryPendingKind.category:
        final input = categoryInput!;
        return '「${_shortText(input.name)}」· ${input.kind.label}';
    }
  }

  /// 落盘记录：`request_id` 置顶，其余字段只还原同一目标与内容。
  Map<String, dynamic> toRecord() {
    final record = <String, dynamic>{
      'request_id': requestId,
      'scope': 'inventory',
      'record_version': inventoryPendingRecordVersion,
      'kind': kind.wire,
      'phase': confirmed ? 'confirmed_cleanup' : 'result_unknown',
      'saved_at': savedAt,
      'target': _target,
    };
    if (itemInput != null) {
      record['item'] = itemInput!.toJson();
    }
    if (batchInput != null) {
      record['batch'] = batchInput!.toJson();
    }
    if (itemId != null) {
      record['item_id'] = itemId;
    }
    if (itemName != null) {
      record['item_name'] = itemName;
    }
    if (categoryInput != null) {
      record['category'] = categoryInput!.toJson();
    }
    return record;
  }

  String get _target {
    return switch (kind) {
      InventoryPendingKind.item => itemInput?.name.trim() ?? '',
      InventoryPendingKind.batch => itemName ?? '',
      InventoryPendingKind.category => categoryInput?.name.trim() ?? '',
    };
  }
}

/// 读取本地失败或内容损坏时由业务层保留只读浏览，不得覆盖原记录。
InventoryPendingWrite decodeInventoryPending(Map<String, dynamic> record) {
  final rawRequestId = record['request_id'];
  if (rawRequestId is! String || rawRequestId.trim().isEmpty) {
    throw const FormatException('待确认记录缺少请求编号');
  }
  if (record['record_version'] != inventoryPendingRecordVersion) {
    throw const FormatException('待确认记录版本不支持');
  }
  final kind = InventoryPendingKindContract.parse(record['kind']);
  final phase = record['phase'];
  if (phase != 'result_unknown' && phase != 'confirmed_cleanup') {
    throw const FormatException('待确认记录状态未知');
  }
  final savedAt = record['saved_at'];
  if (record['scope'] != 'inventory' ||
      savedAt is! String ||
      DateTime.tryParse(savedAt) == null) {
    throw const FormatException('待确认记录的来源或时间无效');
  }
  final rawItem = record['item'];
  final rawBatch = record['batch'];
  final rawCategory = record['category'];

  InventoryItemInput? itemInput;
  InventoryBatchInput? batchInput;
  String? itemId;
  String? itemName;
  InventoryCategoryInput? categoryInput;

  switch (kind) {
    case InventoryPendingKind.item:
      if (rawItem is! Map || rawBatch is! Map) {
        throw const FormatException('待确认物品记录缺少内容');
      }
      itemInput = _itemInputFromRecord(rawItem);
      batchInput = _batchInputFromRecord(rawBatch);
    case InventoryPendingKind.batch:
      final rawItemId = record['item_id'];
      if (rawItemId is! String || rawItemId.trim().isEmpty) {
        throw const FormatException('待确认补货记录缺少物品');
      }
      if (rawBatch is! Map) {
        throw const FormatException('待确认补货记录缺少批次内容');
      }
      itemId = rawItemId;
      final storedName = record['item_name'];
      itemName = storedName is String ? storedName.trim() : '';
      batchInput = _batchInputFromRecord(rawBatch);
    case InventoryPendingKind.category:
      if (rawCategory is! Map) {
        throw const FormatException('待确认分类记录缺少内容');
      }
      categoryInput = _categoryInputFromRecord(rawCategory);
  }

  final pending = InventoryPendingWrite(
    kind: kind,
    requestId: rawRequestId,
    savedAt: savedAt,
    itemInput: itemInput,
    batchInput: batchInput,
    itemId: itemId,
    itemName: itemName,
    categoryInput: categoryInput,
    confirmed: phase == 'confirmed_cleanup',
  );
  if (record['target'] != pending._target) {
    throw const FormatException('待确认记录目标不一致');
  }
  return pending;
}

InventoryItemInput _itemInputFromRecord(Map raw) {
  final json = Map<String, dynamic>.from(raw);
  final name = json['name'];
  if (name is! String) {
    throw const FormatException('待确认记录缺少物品名称');
  }
  final nameError = validateRequiredInventoryText(
    name,
    maxLength: inventoryMaxTextLength,
  );
  if (nameError != null) {
    throw FormatException(nameError);
  }
  final spec = json['spec'];
  if (spec != null && spec is! String) {
    throw const FormatException('待确认记录规格格式不正确');
  }
  final specError = validateOptionalInventoryText(
    spec as String?,
    maxLength: inventoryMaxTextLength,
  );
  if (specError != null) {
    throw FormatException(specError);
  }
  final categoryId = json['category_id'];
  if (categoryId != null && categoryId is! String) {
    throw const FormatException('待确认记录分类格式不正确');
  }
  final appearance = json['appearance'] == null
      ? null
      : InventoryAppearance.fromJson(json['appearance']);
  final appearanceError = validateInventoryAppearance(appearance);
  if (appearanceError != null) {
    throw FormatException(appearanceError);
  }
  final needRestock = json['need_restock'];
  if (needRestock != null && needRestock is! bool) {
    throw const FormatException('待买标记无效');
  }
  final barcode = json['barcode'];
  if (barcode != null &&
      (barcode is! String ||
          validateOptionalInventoryText(barcode, maxLength: 64) != null)) {
    throw const FormatException('待确认记录条码无效');
  }
  return InventoryItemInput(
    barcode: barcode as String?,
    needRestock: needRestock as bool?,
    name: name,
    spec: spec ?? '',
    categoryId: categoryId is String && categoryId.isNotEmpty
        ? categoryId
        : null,
    appearance: appearance,
  );
}

InventoryBatchInput _batchInputFromRecord(Map raw) {
  final json = Map<String, dynamic>.from(raw);
  final location = json['location'];
  final expiresOn = json['expires_on'];
  if (location != null && location is! String) {
    throw const FormatException('待确认记录位置格式不正确');
  }
  if (expiresOn != null && expiresOn is! String) {
    throw const FormatException('待确认记录到期日格式不正确');
  }
  final locationError = validateOptionalInventoryText(
    location as String?,
    maxLength: inventoryMaxLocationLength,
  );
  if (locationError != null) {
    throw FormatException(locationError);
  }
  final dateError = validateOptionalInventoryDate(expiresOn as String?);
  if (dateError != null) {
    throw FormatException(dateError);
  }
  final quantity = json['quantity'];
  final unit = json['unit'];
  final opened = json['opened_on'];
  if ((quantity != null &&
          (quantity is! num ||
              validateOptionalInventoryQuantity(quantity.toString()) !=
                  null)) ||
      (unit != null &&
          (unit is! String ||
              validateOptionalInventoryText(unit, maxLength: 20) != null)) ||
      (opened != null &&
          (opened is! String ||
              validateOptionalInventoryDate(opened) != null))) {
    throw const FormatException('待确认记录数量、单位或开封日期无效');
  }
  return InventoryBatchInput(
    quantity: (quantity as num?)?.toDouble(),
    clearQuantity: json.containsKey('quantity') && quantity == null,
    unit: unit as String?,
    openedOn: opened as String?,
    location: location ?? '',
    status: StockStatusContract.parse(json['status']),
    expiresOn: expiresOn ?? '',
  );
}

InventoryCategoryInput _categoryInputFromRecord(Map raw) {
  final json = Map<String, dynamic>.from(raw);
  final name = json['name'];
  if (name is! String) {
    throw const FormatException('待确认记录缺少分类名称');
  }
  final nameError = validateRequiredInventoryText(
    name,
    maxLength: inventoryMaxCategoryNameLength,
  );
  if (nameError != null) {
    throw FormatException(nameError);
  }
  final parentId = json['parent_id'];
  if (parentId != null && parentId is! String) {
    throw const FormatException('待确认记录上级分类格式不正确');
  }
  final sortOrder = json['sort_order'];
  if (sortOrder is! int || sortOrder < 0 || sortOrder > inventoryMaxSortOrder) {
    throw const FormatException('待确认记录排序格式不正确');
  }
  final appearance = json['appearance'] == null
      ? null
      : InventoryAppearance.fromJson(json['appearance']);
  final appearanceError = validateInventoryAppearance(appearance);
  if (appearanceError != null) {
    throw FormatException(appearanceError);
  }
  return InventoryCategoryInput(
    name: name,
    parentId: parentId is String && parentId.isNotEmpty ? parentId : null,
    kind: ItemKindContract.parse(json['kind']),
    appearance: appearance,
    sortOrder: sortOrder,
  );
}

String _shortText(String value, {int max = 16}) {
  final text = value.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (text.runes.length <= max) {
    return text;
  }
  return '${String.fromCharCodes(text.runes.take(max))}…';
}

/// 本地记录无法安全保存时抛出，页面据此在发送前中止并提示。
class InventoryPendingWriteException implements Exception {
  const InventoryPendingWriteException(this.message);

  final String message;

  @override
  String toString() => message;
}
