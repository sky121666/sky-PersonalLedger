/// 物品管理的客户端模型与输入校验。
///
/// 字段与 web/src/modules/inventory 及后端 /inventory 契约保持一致：
/// 数量、单位和开封日均可留空，兼容旧版批次。
library;

enum StockStatus { have, low, none, unknown }

extension StockStatusContract on StockStatus {
  String get wire {
    return switch (this) {
      StockStatus.have => 'have',
      StockStatus.low => 'low',
      StockStatus.none => 'none',
      StockStatus.unknown => 'unknown',
    };
  }

  String get label {
    return switch (this) {
      StockStatus.have => '有',
      StockStatus.low => '少量',
      StockStatus.none => '用完',
      StockStatus.unknown => '不确定',
    };
  }

  static StockStatus parse(Object? value) {
    return switch (value) {
      'have' => StockStatus.have,
      'low' => StockStatus.low,
      'none' => StockStatus.none,
      'unknown' => StockStatus.unknown,
      _ => throw const FormatException('库存状态无法识别'),
    };
  }
}

enum ItemKind { food, daily, maternal, medicine, durable, pet, other }

extension ItemKindContract on ItemKind {
  String get wire {
    return switch (this) {
      ItemKind.food => 'food',
      ItemKind.daily => 'daily',
      ItemKind.maternal => 'maternal',
      ItemKind.medicine => 'medicine',
      ItemKind.durable => 'durable',
      ItemKind.pet => 'pet',
      ItemKind.other => 'other',
    };
  }

  String get label {
    return switch (this) {
      ItemKind.food => '食品',
      ItemKind.daily => '日用品',
      ItemKind.maternal => '母婴',
      ItemKind.medicine => '药品与医疗用品',
      ItemKind.durable => '耐用品',
      ItemKind.pet => '宠物用品',
      ItemKind.other => '其他',
    };
  }

  static ItemKind parse(Object? value) {
    return switch (value) {
      'food' => ItemKind.food,
      'daily' => ItemKind.daily,
      'maternal' => ItemKind.maternal,
      'medicine' => ItemKind.medicine,
      'durable' => ItemKind.durable,
      'pet' => ItemKind.pet,
      'other' => ItemKind.other,
      _ => throw const FormatException('物品用途无法识别'),
    };
  }
}

enum AppearanceKind { emoji, icon }

extension AppearanceKindContract on AppearanceKind {
  String get wire => this == AppearanceKind.emoji ? 'emoji' : 'icon';

  static AppearanceKind parse(Object? value) {
    return switch (value) {
      'emoji' => AppearanceKind.emoji,
      'icon' => AppearanceKind.icon,
      _ => throw const FormatException('外观类型无法识别'),
    };
  }
}

final RegExp _colorPattern = RegExp(r'^#[0-9a-fA-F]{6}$');

class InventoryAppearance {
  const InventoryAppearance({
    required this.kind,
    required this.value,
    required this.color,
  });

  final AppearanceKind kind;
  final String value;
  final String color;

  Map<String, dynamic> toJson() {
    return {'kind': kind.wire, 'value': value, 'color': color};
  }

  factory InventoryAppearance.fromJson(Object? json) {
    final map = _expectMap(json, '物品外观');
    final value = map['value'];
    final color = map['color'];
    if (value is! String || color is! String) {
      throw const FormatException('物品外观格式不正确');
    }
    return InventoryAppearance(
      kind: AppearanceKindContract.parse(map['kind']),
      value: value,
      color: color,
    );
  }

  InventoryAppearance copy() {
    return InventoryAppearance(kind: kind, value: value, color: color);
  }
}

class StockBatch {
  const StockBatch({
    required this.id,
    required this.itemId,
    required this.location,
    required this.status,
    required this.expiresOn,
    this.quantity,
    this.unit = '',
    this.openedOn = '',
    required this.confirmedOn,
    required this.version,
  });

  final String id;
  final String itemId;
  final String location;
  final StockStatus status;
  final String expiresOn;
  final double? quantity;
  final String unit;
  final String openedOn;
  final String confirmedOn;
  final int version;

  factory StockBatch.fromJson(Object? json) {
    final map = _expectMap(json, '库存批次');
    return StockBatch(
      id: _expectString(map['id'], '批次编号'),
      itemId: _optionalString(map['item_id']),
      location: _optionalString(map['location']),
      status: StockStatusContract.parse(map['status']),
      quantity: (map['quantity'] as num?)?.toDouble(),
      unit: _optionalString(map['unit']),
      openedOn: _optionalString(map['opened_on']),
      expiresOn: _optionalString(map['expires_on']),
      confirmedOn: _optionalString(map['confirmed_on']),
      version: _expectVersion(map['version'], '批次版本'),
    );
  }
}

class InventoryItem {
  const InventoryItem({
    required this.id,
    required this.name,
    required this.spec,
    this.barcode = '',
    required this.categoryId,
    required this.appearance,
    required this.archived,
    required this.version,
    required this.batches,
    this.needRestock = false,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String name;
  final String spec;
  final String barcode;
  final String? categoryId;
  final InventoryAppearance? appearance;
  final bool archived;
  final int version;
  final List<StockBatch> batches;
  final bool needRestock;
  final String createdAt;
  final String updatedAt;

  factory InventoryItem.fromJson(Object? json) {
    final map = _expectMap(json, '物品');
    final rawBatches = map['batches'];
    if (rawBatches is! List) {
      throw const FormatException('物品批次格式不正确');
    }
    return InventoryItem(
      id: _expectString(map['id'], '物品编号'),
      name: _expectString(map['name'], '物品名称'),
      barcode: _optionalString(map['barcode']),
      spec: _optionalString(map['spec']),
      categoryId: _optionalStringOrNull(map['category_id']),
      appearance: map['appearance'] == null
          ? null
          : InventoryAppearance.fromJson(map['appearance']),
      archived: map['archived'] == true,
      needRestock: map['need_restock'] == true,
      version: _expectVersion(map['version'], '物品版本'),
      batches: List<StockBatch>.unmodifiable(
        rawBatches.map(StockBatch.fromJson),
      ),
      createdAt: _optionalString(map['created_at']),
      updatedAt: _optionalString(map['updated_at']),
    );
  }
}

class InventoryCategory {
  const InventoryCategory({
    required this.id,
    required this.name,
    required this.parentId,
    required this.kind,
    required this.appearance,
    required this.sortOrder,
    required this.archived,
    required this.version,
  });

  final String id;
  final String name;
  final String? parentId;
  final ItemKind kind;
  final InventoryAppearance? appearance;
  final int sortOrder;
  final bool archived;
  final int version;

  factory InventoryCategory.fromJson(Object? json) {
    final map = _expectMap(json, '物品分类');
    final sortOrder = map['sort_order'];
    if (sortOrder is! int) {
      throw const FormatException('分类排序格式不正确');
    }
    return InventoryCategory(
      id: _expectString(map['id'], '分类编号'),
      name: _expectString(map['name'], '分类名称'),
      parentId: _optionalStringOrNull(map['parent_id']),
      kind: ItemKindContract.parse(map['kind']),
      appearance: map['appearance'] == null
          ? null
          : InventoryAppearance.fromJson(map['appearance']),
      sortOrder: sortOrder,
      archived: map['archived'] == true,
      version: _expectVersion(map['version'], '分类版本'),
    );
  }
}

class InventorySnapshot {
  const InventorySnapshot({required this.categories, required this.items});

  final List<InventoryCategory> categories;
  final List<InventoryItem> items;

  static const empty = InventorySnapshot(
    categories: <InventoryCategory>[],
    items: <InventoryItem>[],
  );

  factory InventorySnapshot.fromJson(Object? json) {
    final map = _expectMap(json, '物品概览');
    final rawItems = map['items'];
    final rawCategories = map['categories'];
    if (rawItems is! List || rawCategories is! List) {
      throw const FormatException('物品概览格式不正确');
    }
    return InventorySnapshot(
      items: List<InventoryItem>.unmodifiable(
        rawItems.map(InventoryItem.fromJson),
      ),
      categories: List<InventoryCategory>.unmodifiable(
        rawCategories.map(InventoryCategory.fromJson),
      ),
    );
  }
}

class InventoryBatchInput {
  const InventoryBatchInput({
    required this.location,
    required this.status,
    required this.expiresOn,
    this.quantity,
    this.clearQuantity = false,
    this.unit,
    this.openedOn,
  });

  final String location;
  final StockStatus status;
  final String expiresOn;
  final double? quantity;
  final bool clearQuantity;
  final String? unit;
  final String? openedOn;

  Map<String, dynamic> toJson() {
    return {
      'location': location.trim(),
      'status': status.wire,
      'expires_on': expiresOn.trim(),
      if (clearQuantity)
        'quantity': null
      else if (quantity != null)
        'quantity': quantity,
      if (unit != null) 'unit': unit!.trim(),
      if (openedOn != null) 'opened_on': openedOn!.trim(),
    };
  }
}

class InventoryItemInput {
  const InventoryItemInput({
    this.needRestock,
    required this.name,
    required this.spec,
    this.barcode,
    required this.categoryId,
    required this.appearance,
  });

  final bool? needRestock;
  final String name;
  final String spec;
  final String? barcode;
  final String? categoryId;
  final InventoryAppearance? appearance;

  Map<String, dynamic> toJson() {
    return {
      'name': name.trim(),
      'spec': spec.trim(),
      if (barcode != null) 'barcode': barcode!.trim(),
      if (needRestock != null) 'need_restock': needRestock,
      'category_id': categoryId,
      'appearance': appearance?.toJson(),
    };
  }
}

class InventoryCategoryInput {
  const InventoryCategoryInput({
    required this.name,
    required this.parentId,
    required this.kind,
    required this.appearance,
    required this.sortOrder,
  });

  final String name;
  final String? parentId;
  final ItemKind kind;
  final InventoryAppearance? appearance;
  final int sortOrder;

  Map<String, dynamic> toJson() {
    return {
      'name': name.trim(),
      'parent_id': parentId,
      'kind': kind.wire,
      'appearance': appearance?.toJson(),
      'sort_order': sortOrder,
    };
  }
}

const int inventoryMaxTextLength = 200;
const int inventoryMaxCategoryNameLength = 100;
const int inventoryMaxLocationLength = 100;
const int inventoryMaxSortOrder = 1000000;

Map<String, dynamic> _expectMap(Object? json, String label) {
  if (json is! Map) {
    throw FormatException('$label格式不正确');
  }
  return json.cast<String, dynamic>();
}

String _expectString(Object? value, String label) {
  if (value is! String || value.isEmpty) {
    throw FormatException('$label缺失');
  }
  return value;
}

String _optionalString(Object? value) {
  return value is String ? value : '';
}

String? _optionalStringOrNull(Object? value) {
  if (value is String && value.isNotEmpty) {
    return value;
  }
  return null;
}

int _expectVersion(Object? value, String label) {
  if (value is! int || value < 1 || value >= 9007199254740991) {
    throw FormatException('$label缺失或无效');
  }
  return value;
}

/// 严格解析 `YYYY-MM-DD`，拒绝 2026-02-30 这类“看似合法”的日期。
DateTime? parseInventoryDate(String? value) {
  final text = value?.trim() ?? '';
  final match = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$').firstMatch(text);
  if (match == null) {
    return null;
  }
  final year = int.parse(match.group(1)!);
  final month = int.parse(match.group(2)!);
  final day = int.parse(match.group(3)!);
  final parsed = DateTime.utc(year, month, day);
  if (parsed.year != year || parsed.month != month || parsed.day != day) {
    return null;
  }
  return parsed;
}

String formatInventoryDate(DateTime date) {
  final month = date.month.toString().padLeft(2, '0');
  final day = date.day.toString().padLeft(2, '0');
  return '${date.year}-$month-$day';
}

String? validateRequiredInventoryText(String? value, {int maxLength = 200}) {
  final text = value?.trim() ?? '';
  if (text.isEmpty) {
    return '请填写内容';
  }
  if (text.length > maxLength) {
    return '最多 $maxLength 个字';
  }
  return null;
}

String? validateOptionalInventoryText(String? value, {int maxLength = 200}) {
  final text = value?.trim() ?? '';
  if (text.length > maxLength) {
    return '最多 $maxLength 个字';
  }
  return null;
}

String? validateOptionalInventoryDate(String? value) {
  final text = value?.trim() ?? '';
  if (text.isEmpty) {
    return null;
  }
  if (parseInventoryDate(text) == null) {
    return '请使用 YYYY-MM-DD 的真实日期';
  }
  return null;
}

String? validateInventoryAppearance(InventoryAppearance? appearance) {
  if (appearance == null) {
    return null;
  }
  final value = appearance.value.trim();
  if (value.isEmpty) {
    return '外观内容不能为空';
  }
  if (value.length > 120) {
    return '外观内容最多 120 个字';
  }
  if (!_colorPattern.hasMatch(appearance.color)) {
    return '外观颜色需为 #RRGGBB';
  }
  return null;
}

String? validateInventorySortOrder(String? value) {
  final text = value?.trim() ?? '';
  if (text.isEmpty) {
    return '请填写排序值';
  }
  final number = int.tryParse(text);
  if (number == null || number < 0 || number > inventoryMaxSortOrder) {
    return '排序需为 0 到 $inventoryMaxSortOrder 的整数';
  }
  return null;
}

class InventoryRecognizeCandidate {
  const InventoryRecognizeCandidate({
    this.name = '',
    this.spec = '',
    this.barcode = '',
    this.kind = '',
    this.categoryId = '',
    this.categoryName = '',
    this.location = '',
    this.unit = '',
    this.expiresOn = '',
    this.openedOn = '',
    this.matchedItemId = '',
    this.matchedItemName = '',
    this.matchReason = '',
    this.quantity,
    this.confidence = 0,
    this.warnings = const [],
  });
  final String name;
  final String spec;
  final String barcode;
  final String kind;
  final String categoryId;
  final String categoryName;
  final String location;
  final String unit;
  final String expiresOn;
  final String openedOn;
  final String matchedItemId;
  final String matchedItemName;
  final String matchReason;
  final double? quantity;
  final double confidence;
  final List<String> warnings;
  factory InventoryRecognizeCandidate.fromJson(Object? json) {
    final map = _expectMap(json, '物品识别结果');
    return InventoryRecognizeCandidate(
      name: _optionalString(map['name']),
      spec: _optionalString(map['spec']),
      barcode: _optionalString(map['barcode']),
      kind: _optionalString(map['kind']),
      categoryId: _optionalString(map['category_id']),
      categoryName: _optionalString(map['category_name']),
      location: _optionalString(map['location']),
      unit: _optionalString(map['unit']),
      expiresOn: _optionalString(map['expires_on']),
      openedOn: _optionalString(map['opened_on']),
      matchedItemId: _optionalString(map['matched_item_id']),
      matchedItemName: _optionalString(map['matched_item_name']),
      matchReason: _optionalString(map['match_reason']),
      quantity: (map['quantity'] as num?)?.toDouble(),
      confidence: (map['confidence'] as num?)?.toDouble() ?? 0,
      warnings:
          (map['warnings'] as List?)?.whereType<String>().toList() ?? const [],
    );
  }
}

String? validateOptionalInventoryQuantity(String? value) {
  final text = value?.trim() ?? '';
  if (text.isEmpty) return null;
  final number = double.tryParse(text);
  if (number == null ||
      number <= 0 ||
      number > 1000000 ||
      !RegExp(r'^\d+(?:\.\d{1,2})?$').hasMatch(text)) {
    return '数量需大于 0 且不超过 1000000，最多两位小数';
  }
  return null;
}
