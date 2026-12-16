import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'inventory_models.dart';
import 'inventory_repository.dart';

const _prefix = 'inventory.snooze.';

Future<void> snoozeInventoryItem(String id, {DateTime? now}) async {
  final prefs = await SharedPreferences.getInstance();
  final until = (now ?? DateTime.now()).add(const Duration(hours: 24));
  if (!await prefs.setInt('$_prefix$id', until.millisecondsSinceEpoch)) {
    throw StateError('无法保存稍后提醒');
  }
}

Map<String, int> inventorySnoozes(SharedPreferences prefs, DateTime now) {
  final active = <String, int>{};
  for (final key in prefs.getKeys().where((key) => key.startsWith(_prefix))) {
    final until = prefs.get(key);
    if (until is int && until > now.millisecondsSinceEpoch) {
      active[key.substring(_prefix.length)] = until;
    }
  }
  return active;
}

// 到期后自动恢复待办，跨午夜时重新计算日期边界。
final inventorySnoozesProvider = FutureProvider.autoDispose<Set<String>>((
  ref,
) async {
  Timer? timer;
  var disposed = false;
  ref.onDispose(() {
    disposed = true;
    timer?.cancel();
  });
  final prefs = await SharedPreferences.getInstance();
  final now = DateTime.now();
  final active = inventorySnoozes(prefs, now);
  var next = DateTime(now.year, now.month, now.day + 1).millisecondsSinceEpoch;
  for (final until in active.values) {
    if (until < next) next = until;
  }
  if (!disposed) {
    timer = Timer(
      Duration(milliseconds: next - now.millisecondsSinceEpoch),
      ref.invalidateSelf,
    );
  }
  return active.keys.toSet();
});

final inventoryOverviewProvider = FutureProvider.autoDispose(
  (ref) => ref.watch(inventoryRepositoryProvider).load(),
);

Future<InventoryItem> toggleInventoryRestock(
  InventoryRepository repo,
  InventoryItem item,
) => repo.updateItem(
  item.id,
  InventoryItemInput(
    name: item.name,
    spec: item.spec,
    categoryId: item.categoryId,
    appearance: item.appearance,
    needRestock: !item.needRestock,
  ),
  archived: item.archived,
  version: item.version,
);

Future<InventoryItem> finishInventoryBatch(
  InventoryRepository repo,
  InventoryItem item,
  StockBatch batch,
) => repo.updateBatch(
  item.id,
  batch.id,
  InventoryBatchInput(
    location: batch.location,
    status: StockStatus.none,
    expiresOn: batch.expiresOn,
  ),
  version: batch.version,
);
