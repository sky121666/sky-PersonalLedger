import 'inventory_models.dart';

enum InventoryExpiryState { undated, invalid, expired, soon, later }

class InventoryExpiryRow {
  const InventoryExpiryRow({
    required this.item,
    required this.batch,
    required this.state,
  });

  final InventoryItem item;
  final StockBatch batch;
  final InventoryExpiryState state;
}

enum InventoryExpiryFilter { all, expired, soon, later }

String inventoryExpiryRowBadgeLabel(InventoryExpiryState state) =>
    switch (state) {
      InventoryExpiryState.expired => '已过期',
      InventoryExpiryState.soon => '临期',
      InventoryExpiryState.later => '以后到期',
      _ => '',
    };

StockStatus inventoryStockSummary(InventoryItem item) {
  for (final status in const [
    StockStatus.have,
    StockStatus.low,
    StockStatus.unknown,
  ]) {
    if (item.batches.any((batch) => batch.status == status)) {
      return status;
    }
  }
  return StockStatus.none;
}

InventoryExpiryState inventoryExpiryState(String date, String today) {
  if (date.trim().isEmpty) {
    return InventoryExpiryState.undated;
  }
  final target = parseInventoryDate(date);
  final base = parseInventoryDate(today);
  if (target == null || base == null) {
    return InventoryExpiryState.invalid;
  }
  final days = target.difference(base).inDays;
  if (days < 0) {
    return InventoryExpiryState.expired;
  }
  if (days <= 7) {
    return InventoryExpiryState.soon;
  }
  return InventoryExpiryState.later;
}

String inventoryBatchExpiryLabel(String expiresOn, String today) {
  final text = expiresOn.trim();
  final state = inventoryExpiryState(text, today);
  return switch (state) {
    InventoryExpiryState.undated => '未填到期日',
    InventoryExpiryState.invalid => '到期日无效',
    InventoryExpiryState.expired => '$text 已过期',
    InventoryExpiryState.soon => '$text 到期',
    InventoryExpiryState.later => text,
  };
}

/// 列表行只提示“已过期/临期”，不把未填日期当成异常。
class InventoryExpiryAlert {
  const InventoryExpiryAlert({required this.state, required this.label});

  final InventoryExpiryState state;
  final String label;
}

InventoryExpiryAlert? inventoryItemExpiryAlert(
  InventoryItem item,
  String today,
) {
  final candidates =
      item.batches
          .where((batch) => batch.status != StockStatus.none)
          .map((batch) => batch.expiresOn)
          .where(
            (date) => const [
              InventoryExpiryState.expired,
              InventoryExpiryState.soon,
            ].contains(inventoryExpiryState(date, today)),
          )
          .toList()
        ..sort();
  if (candidates.isEmpty) {
    return null;
  }
  final first = candidates.first;
  final state = inventoryExpiryState(first, today);
  final target = parseInventoryDate(first);
  final base = parseInventoryDate(today);
  if (target == null || base == null) {
    return null;
  }
  final days = target.difference(base).inDays;
  final label = switch (days) {
    < 0 => '已过期',
    0 => '今天到期',
    1 => '明天到期',
    _ => '$days天后到期',
  };
  return InventoryExpiryAlert(state: state, label: label);
}

String inventoryRowLocation(InventoryItem item) {
  final names = item.batches
      .map((batch) => batch.location.trim())
      .where((name) => name.isNotEmpty)
      .toSet()
      .toList();
  if (names.isEmpty) {
    return '未设位置';
  }
  if (names.length > 1) {
    return '${names.first}等${names.length}处';
  }
  return names.first;
}

String inventoryCategoryPath(
  List<InventoryCategory> categories,
  String? categoryId,
) {
  if (categoryId == null || categoryId.isEmpty) {
    return '未分类';
  }
  final category = categories
      .where((candidate) => candidate.id == categoryId)
      .firstOrNull;
  if (category == null) {
    return '未分类';
  }
  final parent = categories
      .where((candidate) => candidate.id == category.parentId)
      .firstOrNull;
  return parent == null ? category.name : '${parent.name} / ${category.name}';
}

List<InventoryCategory> inventorySelectableCategories(
  List<InventoryCategory> categories,
) {
  return categories.where((category) {
    if (category.archived) {
      return false;
    }
    final parentId = category.parentId;
    if (parentId == null) {
      return true;
    }
    return categories.any(
      (parent) => parent.id == parentId && !parent.archived,
    );
  }).toList();
}

Set<String>? inventoryCategoryScopeIds(
  List<InventoryCategory> categories,
  String? categoryId,
) {
  if (categoryId == null || categoryId.isEmpty) {
    return null;
  }
  final selected = categories
      .where((category) => category.id == categoryId)
      .firstOrNull;
  if (selected == null) {
    return <String>{};
  }
  return {
    selected.id,
    ...categories
        .where((category) => category.parentId == selected.id)
        .map((category) => category.id),
  };
}

const defaultInventoryAppearance = InventoryAppearance(
  kind: AppearanceKind.icon,
  value: 'box',
  color: '#007AFF',
);

InventoryAppearance inventoryResolveAppearance(
  InventoryItem item,
  List<InventoryCategory> categories,
) {
  final own = item.appearance;
  if (own != null) {
    return own;
  }
  String? id = item.categoryId;
  final seen = <String>{};
  while (id != null && id.isNotEmpty && seen.add(id)) {
    final category = categories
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

List<InventoryItem> inventoryBrowseItems({
  required List<InventoryItem> items,
  required List<InventoryCategory> categories,
  String categoryId = '',
  String location = '',
  String query = '',
  bool includeArchived = false,
  bool medicinesOnly = false,
  bool restockOnly = false,
}) {
  final scope = medicinesOnly
      ? categories
            .where((c) => c.kind == ItemKind.medicine)
            .map((c) => c.id)
            .toSet()
      : inventoryCategoryScopeIds(categories, categoryId);
  if (scope != null && scope.isEmpty) {
    return const [];
  }
  final term = query.trim().toLowerCase();
  final place = location.trim();
  return items.where((item) {
    if (restockOnly
        ? item.archived || !item.needRestock
        : item.archived != includeArchived) {
      return false;
    }
    if (scope != null) {
      final itemCategory = item.categoryId;
      if (itemCategory == null || !scope.contains(itemCategory)) {
        return false;
      }
    }
    if (term.isNotEmpty) {
      final haystack = '${item.name} ${item.spec} ${item.barcode}'
          .toLowerCase();
      if (!haystack.contains(term)) {
        return false;
      }
    }
    if (place.isNotEmpty &&
        !item.batches.any((batch) => batch.location.trim() == place)) {
      return false;
    }
    return true;
  }).toList();
}

List<InventoryExpiryRow> inventoryExpiryRows({
  required List<InventoryItem> items,
  required String today,
  InventoryExpiryFilter filter = InventoryExpiryFilter.all,
}) {
  final rows = <InventoryExpiryRow>[];
  for (final item in items) {
    for (final batch in item.batches) {
      if (batch.status == StockStatus.none) {
        continue;
      }
      final state = inventoryExpiryState(batch.expiresOn, today);
      if (state == InventoryExpiryState.undated ||
          state == InventoryExpiryState.invalid) {
        continue;
      }
      if (filter == InventoryExpiryFilter.expired &&
          state != InventoryExpiryState.expired) {
        continue;
      }
      if (filter == InventoryExpiryFilter.soon &&
          state != InventoryExpiryState.soon) {
        continue;
      }
      if (filter == InventoryExpiryFilter.later &&
          state != InventoryExpiryState.later) {
        continue;
      }
      rows.add(InventoryExpiryRow(item: item, batch: batch, state: state));
    }
  }
  rows.sort((left, right) {
    final byDate = left.batch.expiresOn.compareTo(right.batch.expiresOn);
    return byDate != 0 ? byDate : left.item.name.compareTo(right.item.name);
  });
  return rows;
}

List<InventoryCategory> inventorySortedCategories(
  List<InventoryCategory> categories,
) {
  final sorted = [...categories];
  sorted.sort((left, right) {
    final byOrder = left.sortOrder.compareTo(right.sortOrder);
    return byOrder != 0 ? byOrder : left.name.compareTo(right.name);
  });
  return sorted;
}

List<InventoryItem> inventoryAttentionItems({
  required List<InventoryItem> items,
  required String today,
  Set<String> snoozedKeys = const {},
}) {
  final active = items
      .where((item) => !item.archived && !snoozedKeys.contains(item.id))
      .toList();
  // 按批次到期日优先，同一物品只展示一次。
  final result = <String, InventoryItem>{};
  for (final row in inventoryExpiryRows(items: active, today: today)) {
    if (row.state != InventoryExpiryState.later) result[row.item.id] = row.item;
  }
  for (final item in active.where((item) => item.needRestock)) {
    result[item.id] = item;
  }
  for (final status in [StockStatus.none, StockStatus.low]) {
    for (final item in active) {
      if (inventoryStockSummary(item) == status) result[item.id] = item;
    }
  }
  return result.values.toList();
}

InventoryItem? inventoryMatchExistingItem(
  List<InventoryItem> items, {
  String barcode = '',
  String name = '',
}) {
  final active = items.where((item) => !item.archived);
  final code = barcode.trim();
  if (code.isNotEmpty) {
    final match = active
        .where((item) => item.barcode.trim() == code)
        .firstOrNull;
    if (match != null) return match;
  }
  final target = name.trim().toLowerCase();
  return target.isEmpty
      ? null
      : active
            .where((item) => item.name.trim().toLowerCase() == target)
            .firstOrNull;
}

String inventoryQuantityLabel(double? quantity, String unit) {
  if (quantity == null || !quantity.isFinite || quantity <= 0) return '';
  final value = quantity.toString().replaceFirst(RegExp(r'\.0$'), '');
  return '$value ${unit.trim()}'.trim();
}

String inventoryOpenedDaysLabel(String openedOn, String today) {
  final opened = parseInventoryDate(openedOn);
  final base = parseInventoryDate(today);
  if (opened == null || base == null) return '';
  final days = base.difference(opened).inDays;
  if (days < 0) return openedOn.trim();
  return days == 0 ? '今天开封' : '已开封 $days 天';
}
