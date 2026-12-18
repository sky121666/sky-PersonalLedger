import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:image_picker/image_picker.dart';

import '../../ai/data/ai_report_repository.dart';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/adaptive_page_container.dart';
import '../../../app/widgets/app_state_views.dart';
import '../../../app/widgets/premium_surface.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/network/idempotency_key.dart';
import '../../../core/storage/pending_write_store.dart';
import '../data/inventory_attention.dart';
import 'inventory_attention_card.dart';
import '../data/inventory_models.dart';
import '../data/inventory_pending_write.dart';
import '../data/inventory_repository.dart';
import '../data/inventory_barcode_scanner.dart';
import '../data/inventory_rules.dart';

part 'inventory_editors.dart';
part 'inventory_recognition.dart';

/// 手机端物品管理：概览、搜索筛选、物品/批次/分类维护。
///
/// 只通过 [inventoryRepositoryProvider] 访问 `/inventory` 契约，不负责路由接入。
class InventoryPage extends ConsumerStatefulWidget {
  const InventoryPage({super.key, this.initialTab});
  final String? initialTab;

  @override
  ConsumerState<InventoryPage> createState() => _InventoryPageState();
}

enum _InventoryTab { all, medicines, restock, expiry, categories }

// Pending creates survive route changes and process restarts: the record is
// written before the first send and keyed by its original request ID.
class _InventorySession {
  _InventorySession(this.repository, this.store);
  final InventoryRepository repository;
  final PendingWriteStore store;
  InventoryPendingWrite? pending;
  bool pendingConfirmed = false;
  bool storageBlocked = false;
  String? storageIssue;
  bool restoring = false;
}

final _inventorySessionProvider = Provider<_InventorySession>((ref) {
  return _InventorySession(
    ref.watch(inventoryRepositoryProvider),
    ref.watch(pendingWriteStoreProvider('inventory')),
  );
});

class _InventoryPageState extends ConsumerState<InventoryPage> {
  InventorySnapshot _snapshot = InventorySnapshot.empty;
  bool _loading = true;
  bool _loaded = false;
  bool _busy = false;
  String? _error;
  String? _notice;
  bool _stale = false;
  _InventoryTab _tab = _InventoryTab.all;
  final TextEditingController _searchController = TextEditingController();
  String _query = '';
  String? _categoryFilter;
  String _locationFilter = '';
  bool _showArchived = false;
  InventoryExpiryFilter _expiryFilter = InventoryExpiryFilter.all;
  late final _InventorySession _session;
  InventoryPendingWrite? get _pending => _session.pending;
  bool get _pendingConfirmed => _session.pendingConfirmed;
  bool get _storageBlocked => _session.storageBlocked;

  @override
  void initState() {
    super.initState();
    _tab =
        _InventoryTab.values
            .where((t) => t.name == widget.initialTab)
            .firstOrNull ??
        _InventoryTab.all;
    _session = ref.read(_inventorySessionProvider);
    _restorePending();
    _load();
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  String get _today {
    return formatInventoryDate(DateTime.now());
  }

  List<InventoryCategory> get _categories => _snapshot.categories;

  String get _title {
    return switch (_tab) {
      _InventoryTab.all => '物品',
      _InventoryTab.medicines => '药箱',
      _InventoryTab.restock => '待买清单',
      _InventoryTab.expiry => '到期清单',
      _InventoryTab.categories => '物品分类',
    };
  }

  List<InventoryItem> get _visibleItems {
    return inventoryBrowseItems(
      items: _snapshot.items,
      categories: _categories,
      categoryId: _categoryFilter ?? '',
      location: _locationFilter,
      query: _query,
      includeArchived: _showArchived,
      medicinesOnly: _tab == _InventoryTab.medicines,
      restockOnly: _tab == _InventoryTab.restock,
    );
  }

  List<InventoryCategory> get _activeCategories {
    return inventorySelectableCategories(_categories);
  }

  List<InventoryCategory> get _rootCategories {
    final roots = _categories
        .where((category) => category.parentId == null)
        .where((category) => !category.archived || _showArchived)
        .toList();
    return inventorySortedCategories(roots);
  }

  List<String> get _locations {
    final names = _snapshot.items
        .expand((item) => item.batches)
        .map((batch) => batch.location.trim())
        .where((name) => name.isNotEmpty)
        .toSet()
        .toList();
    names.sort();
    return names;
  }

  Future<void> _load({bool spinner = true}) async {
    if (_busy) {
      return;
    }
    setState(() {
      if (spinner) {
        _loading = true;
      }
      _error = null;
    });
    try {
      final snapshot = await _session.repository.load();
      if (!mounted) {
        return;
      }
      setState(() {
        _snapshot = snapshot;
        _loaded = true;
        _stale = false;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() => _error = inventoryErrorMessage(error));
    } finally {
      if (mounted) {
        setState(() => _loading = false);
      }
    }
  }

  /// 启动时只读取本地待确认记录，绝不自动重发；读取失败保留只读浏览。
  Future<void> _restorePending() async {
    final session = _session;
    if (session.restoring) {
      return;
    }
    session.restoring = true;
    try {
      Map<String, dynamic>? record;
      try {
        record = await session.store.read();
      } catch (_) {
        if (!mounted) {
          return;
        }
        setState(() {
          session.storageBlocked = true;
          session.storageIssue = '无法读取待确认记录，已保留只读浏览';
        });
        return;
      }
      if (!mounted) {
        return;
      }
      if (record == null) {
        setState(() {
          session.pending = null;
          session.pendingConfirmed = false;
          session.storageBlocked = false;
          session.storageIssue = null;
        });
        return;
      }
      try {
        final restored = decodeInventoryPending(record);
        setState(() {
          session.pending = restored;
          session.pendingConfirmed = restored.confirmed;
          session.storageBlocked = false;
          session.storageIssue = null;
        });
      } catch (_) {
        // 损坏记录只能人工核对，不能被新写入覆盖，也不能静默清除。
        setState(() {
          session.storageBlocked = true;
          session.storageIssue = '待确认记录无法核对，已保留只读浏览';
        });
      }
    } finally {
      session.restoring = false;
    }
  }

  Future<void> _initialize() async {
    if (_busy || _guardWrite()) {
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final snapshot = await _session.repository.initialize();
      if (!mounted) {
        return;
      }
      setState(() {
        _snapshot = snapshot;
        _loaded = true;
        _notice = '已启用物品管理';
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() => _error = inventoryErrorMessage(error));
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  void _replaceItem(InventoryItem item) {
    ref.invalidate(inventoryOverviewProvider);
    final items = [..._snapshot.items];
    final index = items.indexWhere((candidate) => candidate.id == item.id);
    if (index == -1) {
      items.insert(0, item);
    } else {
      items[index] = item;
    }
    _snapshot = InventorySnapshot(categories: _categories, items: items);
  }

  void _replaceCategory(InventoryCategory category) {
    final categories = [..._snapshot.categories];
    final index = categories.indexWhere(
      (candidate) => candidate.id == category.id,
    );
    if (index == -1) {
      categories.add(category);
    } else {
      categories[index] = category;
    }
    _snapshot = InventorySnapshot(
      categories: categories,
      items: _snapshot.items,
    );
  }

  void _removeCategory(String id) {
    _snapshot = InventorySnapshot(
      categories: _categories.where((category) => category.id != id).toList(),
      items: _snapshot.items,
    );
  }

  void _markConflict(Object error) {
    if (error is ApiException && error.code == 40901 && mounted) {
      setState(() => _stale = true);
    }
  }

  void _notify(String message) {
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  /// 有待确认/无法核对记录时禁止新写入，避免覆盖未知结果。
  bool _guardWrite() {
    if (_session.restoring) {
      _notify('正在核对待确认记录，请稍后');
      return true;
    }
    if (_storageBlocked) {
      _notify('待确认记录未核对，暂不能写入，请先重读');
      return true;
    }
    if (_pending != null) {
      _notify('请先确认上次保存结果');
      return true;
    }
    return false;
  }

  Future<void> _openAdd() async {
    if (_busy) {
      return;
    }
    if (_guardWrite()) {
      return;
    }
    if (_tab == _InventoryTab.categories) {
      await _openCategoryEditor();
    } else {
      await _openItemEditor(
        presetCategoryId: _tab == _InventoryTab.medicines
            ? _activeCategories
                  .where((c) => c.kind == ItemKind.medicine)
                  .firstOrNull
                  ?.id
            : _categoryFilter,
        presetLocation: _locationFilter,
      );
    }
  }

  Future<void> _openItemDetails(InventoryItem item) async {
    final result = await showModalBottomSheet<Object>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Theme.of(context).colorScheme.surface,
      builder: (context) => _ItemDetailsSheet(
        item: item,
        categories: _categories,
        today: _today,
        busy: _busy || _pending != null || _storageBlocked,
      ),
    );
    if (!mounted || result == null) {
      return;
    }
    if (result == _DetailAction.edit) {
      await _openItemEditor(item: item);
    } else if (result == _DetailAction.restock) {
      await _openBatchEditor(item: item);
    } else if (result == _DetailAction.archive) {
      await _toggleItemArchive(item);
    } else if (result == _DetailAction.toggleRestock) {
      await _quickUpdate(item, null);
    } else if (result case (finish: StockBatch batch)) {
      await _quickUpdate(item, batch);
    } else if (result case (batch: StockBatch batch, delta: int delta)) {
      await _quickUpdate(item, batch, delta: delta);
    } else if (result is StockBatch) {
      await _openBatchEditor(item: item, batch: result);
    }
  }

  Future<void> _quickUpdate(
    InventoryItem item,
    StockBatch? batch, {
    int? delta,
  }) async {
    if (_busy || _guardWrite()) return;
    setState(() => _busy = true);
    try {
      final next = delta == null
          ? null
          : ((batch!.quantity! * 100).round() + delta * 100) / 100;
      final finished = next != null && next <= 0;
      final saved = batch == null
          ? await toggleInventoryRestock(_session.repository, item)
          : next == null
          ? await finishInventoryBatch(_session.repository, item, batch)
          : await _session.repository.updateBatch(
              item.id,
              batch.id,
              InventoryBatchInput(
                location: batch.location,
                status: finished ? StockStatus.none : batch.status,
                expiresOn: batch.expiresOn,
                quantity: finished ? null : next,
                clearQuantity: finished,
              ),
              version: batch.version,
            );
      if (mounted) {
        setState(() {
          _replaceItem(saved);
          _error = null;
          _notice = batch != null
              ? (next != null && !finished ? '数量已更新' : '已标记用完')
              : saved.needRestock
              ? '已加入待买'
              : '已移出待买';
        });
        if (finished && !saved.needRestock) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text('${saved.name} 已用完'),
              action: SnackBarAction(
                label: '加入待买',
                onPressed: () {
                  if (!mounted) return;
                  final current = _snapshot.items
                      .where((i) => i.id == saved.id)
                      .firstOrNull;
                  if (current != null &&
                      !current.archived &&
                      !current.needRestock) {
                    _quickUpdate(current, null);
                  }
                },
              ),
            ),
          );
        }
      }
    } catch (error) {
      _markConflict(error);
      if (mounted) setState(() => _error = inventoryErrorMessage(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openItemEditor({
    InventoryItem? item,
    String? presetCategoryId,
    String presetLocation = '',
  }) async {
    if (_guardWrite()) {
      return;
    }
    final result = await showModalBottomSheet<_SubmitResult>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Theme.of(context).colorScheme.surface,
      builder: (context) => _ItemEditorSheet(
        item: item,
        categories: _categories,
        existingItems: _snapshot.items,
        onRestock: _createBatch,
        today: _today,
        presetCategoryId: presetCategoryId,
        buying: item == null && _tab == _InventoryTab.restock,
        presetLocation: presetLocation,
        onError: _markConflict,
        onSave: (input, batch) async {
          if (item == null) {
            return _createItem(input, batch);
          }
          final saved = await _session.repository.updateItem(
            item.id,
            input,
            archived: item.archived,
            version: item.version,
          );
          if (!mounted) {
            return _SubmitResult.saved;
          }
          setState(() {
            _replaceItem(saved);
            _notice = '物品已保存';
          });
          return _SubmitResult.saved;
        },
      ),
    );
    if (!mounted) {
      return;
    }
    if (result == _SubmitResult.saved) {
      setState(() => _error = null);
    } else if (result == _SubmitResult.pending) {
      setState(() => _error = null);
    }
  }

  Future<void> _openBatchEditor({
    required InventoryItem item,
    StockBatch? batch,
  }) async {
    if (_guardWrite()) {
      return;
    }
    final result = await showModalBottomSheet<_SubmitResult>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Theme.of(context).colorScheme.surface,
      builder: (context) => _BatchEditorSheet(
        item: item,
        batch: batch,
        today: _today,
        presetLocation: _locationFilter,
        onError: _markConflict,
        onSave: (input) async {
          if (batch == null) {
            return _createBatch(item, input);
          }
          final saved = await _session.repository.updateBatch(
            item.id,
            batch.id,
            input,
            version: batch.version,
          );
          if (!mounted) {
            return _SubmitResult.saved;
          }
          setState(() {
            _replaceItem(saved);
            _notice = '库存状态已更新';
          });
          return _SubmitResult.saved;
        },
      ),
    );
    if (!mounted) {
      return;
    }
    if (result == _SubmitResult.saved) {
      setState(() => _error = null);
    } else if (result == _SubmitResult.pending) {
      setState(() => _error = null);
    }
  }

  /// 首次发送前必须先可靠保存同一 request_id，保存失败绝不发送。
  Future<void> _persistPending(InventoryPendingWrite pending) async {
    if (_pending != null) {
      throw const InventoryPendingWriteException('请先确认上次保存结果');
    }
    if (_storageBlocked) {
      throw const InventoryPendingWriteException('待确认记录未核对，尚未发送');
    }
    try {
      await _session.store.write(pending.toRecord());
    } catch (_) {
      if (mounted) {
        setState(() {
          _session.storageBlocked = true;
          _session.storageIssue = '无法保存待确认记录，已暂停写入';
        });
      }
      throw const InventoryPendingWriteException('无法安全保存待确认记录，尚未发送');
    }
    if (!mounted || !identical(ref.read(_inventorySessionProvider), _session)) {
      throw const SessionChangedException();
    }
    setState(() {
      _notice = null;
      _session.pending = pending;
      _session.pendingConfirmed = false;
    });
  }

  Future<bool> _clearRecord(String requestId) async {
    try {
      await _session.store.clear(requestId);
      return true;
    } catch (_) {
      return false;
    }
  }

  /// 服务端已确认：清理失败时保留原记录，只提示，不谎报彻底完成。
  Future<void> _settlePending(
    InventoryPendingWrite pending,
    String notice,
  ) async {
    final cleared = await _clearRecord(pending.requestId);
    if (!mounted) {
      return;
    }
    setState(() {
      if (cleared) {
        _session.pending = null;
        _session.pendingConfirmed = false;
        _notice = notice;
      } else {
        _session.pending = pending.copyWith(confirmed: true);
        _session.pendingConfirmed = true;
        _notice = '已保存，但本地确认记录未清理，可再次确认。';
      }
    });
  }

  /// 明确未生效时才能丢弃记录；清理失败则保留并暂停写入。
  Future<void> _discardPending(InventoryPendingWrite pending) async {
    final cleared = await _clearRecord(pending.requestId);
    if (!mounted) {
      return;
    }
    setState(() {
      if (cleared) {
        _session.pending = null;
        _session.pendingConfirmed = false;
      } else {
        _session.pending = pending;
        _session.pendingConfirmed = false;
        _session.storageBlocked = true;
        _session.storageIssue = '本地待确认记录尚未清理，请重读后再操作';
      }
    });
  }

  Future<_SubmitResult> _createItem(
    InventoryItemInput input,
    InventoryBatchInput batch,
  ) async {
    final pending = InventoryPendingWrite.item(
      requestId: newIdempotencyKey(),
      itemInput: input,
      batchInput: batch,
    );
    await _persistPending(pending);
    try {
      final created = await _session.repository.createItem(
        input,
        batch,
        requestId: pending.requestId,
      );
      if (!mounted) {
        return _SubmitResult.saved;
      }
      setState(() => _replaceItem(created));
      await _settlePending(pending, '物品已添加');
      return _SubmitResult.saved;
    } catch (error) {
      if (_isAmbiguousSave(error)) {
        return _SubmitResult.pending;
      }
      await _discardPending(pending);
      rethrow;
    }
  }

  Future<_SubmitResult> _createBatch(
    InventoryItem item,
    InventoryBatchInput input,
  ) async {
    final pending = InventoryPendingWrite.batch(
      requestId: newIdempotencyKey(),
      itemId: item.id,
      itemName: item.name,
      batchInput: input,
    );
    await _persistPending(pending);
    try {
      final saved = await _session.repository.addBatch(
        item.id,
        input,
        requestId: pending.requestId,
      );
      if (!mounted) {
        return _SubmitResult.saved;
      }
      setState(() => _replaceItem(saved));
      await _settlePending(pending, '已补一批库存');
      return _SubmitResult.saved;
    } catch (error) {
      if (_isAmbiguousSave(error)) {
        return _SubmitResult.pending;
      }
      await _discardPending(pending);
      rethrow;
    }
  }

  Future<_SubmitResult> _createCategory(InventoryCategoryInput input) async {
    final pending = InventoryPendingWrite.category(
      requestId: newIdempotencyKey(),
      categoryInput: input,
    );
    await _persistPending(pending);
    try {
      final created = await _session.repository.createCategory(
        input,
        requestId: pending.requestId,
      );
      if (!mounted) {
        return _SubmitResult.saved;
      }
      setState(() => _replaceCategory(created));
      await _settlePending(pending, '分类已添加');
      return _SubmitResult.saved;
    } catch (error) {
      if (_isAmbiguousSave(error)) {
        return _SubmitResult.pending;
      }
      await _discardPending(pending);
      rethrow;
    }
  }

  Future<void> _retryPending() async {
    final pending = _pending;
    if (pending == null || _busy || _session.restoring) {
      return;
    }
    if (_storageBlocked) {
      _notify('请先重读待确认记录');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      // 重新读取原记录，防止其他页面或新会话已更新该操作。
      try {
        final record = await _session.store.read();
        if (!mounted ||
            !identical(ref.read(_inventorySessionProvider), _session)) {
          return;
        }
        if (record == null ||
            jsonEncode(record) !=
                    jsonEncode(pending.copyWith(confirmed: false).toRecord()) &&
                jsonEncode(record) != jsonEncode(pending.toRecord())) {
          throw const PendingWriteException();
        }
      } catch (_) {
        if (mounted) {
          setState(() {
            _session.storageBlocked = true;
            _session.storageIssue = '待确认记录已变化或无法读取，请重读';
          });
        }
        return;
      }
      switch (pending.kind) {
        case InventoryPendingKind.item:
          final created = await _session.repository.createItem(
            pending.itemInput!,
            pending.batchInput!,
            requestId: pending.requestId,
          );
          if (!mounted) {
            return;
          }
          setState(() => _replaceItem(created));
          await _settlePending(pending, '物品已添加');
        case InventoryPendingKind.batch:
          final saved = await _session.repository.addBatch(
            pending.itemId!,
            pending.batchInput!,
            requestId: pending.requestId,
          );
          if (!mounted) {
            return;
          }
          setState(() => _replaceItem(saved));
          await _settlePending(pending, '已补一批库存');
        case InventoryPendingKind.category:
          final created = await _session.repository.createCategory(
            pending.categoryInput!,
            requestId: pending.requestId,
          );
          if (!mounted) {
            return;
          }
          setState(() => _replaceCategory(created));
          await _settlePending(pending, '分类已添加');
      }
    } catch (error) {
      if (!mounted) {
        return;
      }
      // 重试被拒绝也不能证明首次请求未生效，保留同一编号供核对。
      setState(
        () => _error = _isAmbiguousSave(error)
            ? '保存结果仍未确认，请稍后重试'
            : inventoryErrorMessage(error),
      );
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _toggleItemArchive(InventoryItem item) async {
    if (_busy || _guardWrite()) {
      return;
    }
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: item.archived ? '恢复物品' : '归档物品',
      message: item.archived ? '恢复后回到常用列表。' : '归档后隐藏，记录与引用保留。',
      confirmText: item.archived ? '恢复' : '归档',
    );
    if (!confirmed || !mounted) {
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final saved = await _session.repository.updateItem(
        item.id,
        InventoryItemInput(
          name: item.name,
          spec: item.spec,
          categoryId: item.categoryId,
          appearance: item.appearance,
        ),
        archived: !item.archived,
        version: item.version,
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _replaceItem(saved);
        _notice = item.archived ? '物品已恢复' : '物品已归档';
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      _markConflict(error);
      setState(() => _error = inventoryErrorMessage(error));
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _openCategoryEditor({
    InventoryCategory? category,
    String? presetParentId,
  }) async {
    if (_guardWrite()) {
      return;
    }
    final result = await showModalBottomSheet<_SubmitResult>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Theme.of(context).colorScheme.surface,
      builder: (context) => _CategoryEditorSheet(
        category: category,
        categories: _categories,
        presetParentId: presetParentId,
        onError: _markConflict,
        onSave: (input) async {
          if (category == null) {
            return _createCategory(input);
          }
          final saved = await _session.repository.updateCategory(
            category.id,
            input,
            archived: category.archived,
            version: category.version,
          );
          if (!mounted) {
            return _SubmitResult.saved;
          }
          setState(() {
            _replaceCategory(saved);
            _notice = '分类已保存';
          });
          return _SubmitResult.saved;
        },
      ),
    );
    if (!mounted) {
      return;
    }
    if (result == _SubmitResult.saved) {
      setState(() => _error = null);
    } else if (result == _SubmitResult.pending) {
      setState(() => _error = null);
    }
  }

  Future<void> _toggleCategoryArchive(InventoryCategory category) async {
    if (_busy || _guardWrite()) {
      return;
    }
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: category.archived ? '恢复分类' : '归档分类',
      message: category.archived ? '恢复后回到分类列表。' : '归档后隐藏，历史物品与子分类引用保留。',
      confirmText: category.archived ? '恢复' : '归档',
    );
    if (!confirmed || !mounted) {
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final saved = await _session.repository.updateCategory(
        category.id,
        InventoryCategoryInput(
          name: category.name,
          parentId: category.parentId,
          kind: category.kind,
          appearance: category.appearance,
          sortOrder: category.sortOrder,
        ),
        archived: !category.archived,
        version: category.version,
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _replaceCategory(saved);
        _notice = category.archived ? '分类已恢复' : '分类已归档';
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      _markConflict(error);
      setState(() => _error = inventoryErrorMessage(error));
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _deleteCategory(InventoryCategory category) async {
    if (_busy || _guardWrite()) {
      return;
    }
    final inUse =
        _snapshot.items.any((item) => item.categoryId == category.id) ||
        _categories.any((candidate) => candidate.parentId == category.id);
    if (inUse) {
      await showAppConfirmDialog(
        context: context,
        title: '不能删除',
        message: '仍有物品或子分类引用（含已归档），可先归档，或调整引用后再删除。',
        confirmText: '知道了',
      );
      return;
    }
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: '删除分类',
      message: '「${category.name}」删除后无法直接恢复。如果只是暂时不用，建议归档。',
      confirmText: '删除',
      isDanger: true,
    );
    if (!confirmed || !mounted) {
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _session.repository.deleteCategory(
        category.id,
        version: category.version,
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _removeCategory(category.id);
        _notice = '已删除「${category.name}」';
        if (_categoryFilter == category.id) {
          _categoryFilter = null;
        }
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      _markConflict(error);
      setState(() => _error = inventoryErrorMessage(error));
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _handleCategoryAction(
    InventoryCategory category,
    _CategoryAction action,
  ) async {
    switch (action) {
      case _CategoryAction.edit:
        await _openCategoryEditor(category: category);
      case _CategoryAction.addChild:
        await _openCategoryEditor(presetParentId: category.id);
      case _CategoryAction.archive:
        await _toggleCategoryArchive(category);
      case _CategoryAction.delete:
        await _deleteCategory(category);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!identical(ref.watch(_inventorySessionProvider), _session)) {
      return Scaffold(
        appBar: AppBar(title: const Text('物品')),
        body: const Center(child: Text('账本已切换，请重新打开物品。')),
      );
    }

    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      key: const ValueKey('inventory-page'),
      appBar: AppBar(
        title: Text(_title, maxLines: 1, overflow: TextOverflow.ellipsis),
        actions: [
          IconButton(
            key: const ValueKey('inventory-refresh'),
            onPressed: _busy ? null : () => _load(),
            tooltip: '刷新物品',
            icon: const Icon(Icons.refresh),
          ),
          IconButton(
            key: const ValueKey('inventory-add'),
            onPressed: _busy ? null : _openAdd,
            tooltip: _tab == _InventoryTab.categories ? '添加分类' : '添加物品',
            icon: const Icon(Icons.add),
          ),
        ],
      ),
      body: AdaptivePageContainer(
        child: RefreshIndicator(
          onRefresh: () => _load(spinner: false),
          child: _buildBody(scheme),
        ),
      ),
    );
  }

  Widget _buildBody(ColorScheme scheme) {
    if (_loading && !_loaded) {
      return const AppLoadingView(message: '物品加载中...');
    }
    if (_error != null &&
        _snapshot.items.isEmpty &&
        _snapshot.categories.isEmpty &&
        _pending == null &&
        !_storageBlocked) {
      return AppErrorView(message: _error!, onRetry: () => _load());
    }
    if (_loaded &&
        _snapshot.items.isEmpty &&
        _snapshot.categories.isEmpty &&
        _tab != _InventoryTab.categories &&
        _error == null &&
        _pending == null &&
        !_storageBlocked) {
      return ListView(
        children: [
          ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 420),
            child: AppEmptyView(
              key: const ValueKey('inventory-empty'),
              title: '家里有什么，一眼就知道',
              message: '记录物品和存放位置，需要时再添加到期日。',
              icon: Icons.inventory_2_outlined,
              action: FilledButton.icon(
                key: const ValueKey('inventory-initialize'),
                onPressed: _busy ? null : _initialize,
                icon: const Icon(Icons.playlist_add_check),
                label: const Text('启用物品管理'),
              ),
            ),
          ),
        ],
      );
    }

    final snoozes = _tab == _InventoryTab.all
        ? ref.watch(inventorySnoozesProvider)
        : null;
    final attention = snoozes?.value == null
        ? <InventoryItem>[]
        : inventoryAttentionItems(
            items: _snapshot.items,
            today: _today,
            snoozedKeys: snoozes!.requireValue,
          );
    final children = <Widget>[
      if (_storageBlocked || _pending != null) ...[
        if (_storageBlocked)
          _buildStorageBanner(scheme)
        else
          _buildPendingBanner(scheme),
        const SizedBox(height: 12),
      ],
      _buildStats(scheme),
      const SizedBox(height: 12),
      _buildTabs(scheme),
      const SizedBox(height: 12),
      if (attention.isNotEmpty) ...[
        InventoryAttentionCard(
          title: '今日待办',
          items: attention,
          onAction: _quickUpdate,
          busy: _busy || _storageBlocked || _pending != null,
        ),
        const SizedBox(height: 12),
      ],
      _buildSearch(),
      const SizedBox(height: 10),
      if (_tab != _InventoryTab.categories && _tab != _InventoryTab.medicines)
        _buildCategoryChips(scheme),
      if (_tab == _InventoryTab.categories) _buildCategoryArchiveFilter(),
      if (_tab != _InventoryTab.categories) _buildFilters(scheme),
      if (_tab == _InventoryTab.expiry) _buildExpiryFilters(scheme),
      if (_loading) ...[
        const SizedBox(height: 8),
        const LinearProgressIndicator(minHeight: 2),
      ],
      if (_error != null) ...[
        const SizedBox(height: 10),
        _buildErrorBanner(scheme),
      ],
      if (_stale && _error == null) ...[
        const SizedBox(height: 10),
        _buildStaleBanner(scheme),
      ],
      if (_notice != null) ...[
        const SizedBox(height: 8),
        Text(
          _notice!,
          key: const ValueKey('inventory-notice'),
          style: Theme.of(context).textTheme.bodySmall
              ?.copyWith(color: scheme.onSurfaceVariant),
        ),
      ],
      const SizedBox(height: 8),
      ..._buildContent(scheme),
      const SizedBox(height: 40),
    ];
    return ListView(
      key: const ValueKey('inventory-scroll'),
      physics: const AlwaysScrollableScrollPhysics(),
      children: children,
    );
  }

  Widget _buildStats(ColorScheme scheme) {
    final items = _snapshot.items.where((item) => !item.archived).length;
    final categories = _activeCategories.length;
    final alerts = _snapshot.items
        .where((item) => !item.archived)
        .expand((item) => item.batches)
        .where(
          (batch) =>
              batch.status != StockStatus.none &&
              const [
                InventoryExpiryState.expired,
                InventoryExpiryState.soon,
              ].contains(inventoryExpiryState(batch.expiresOn, _today)),
        )
        .length;
    return PremiumSurface(
      semanticLabel: '物品概览',
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      child: Row(
        children: [
          Expanded(
            child: _MiniStat(
              icon: Icons.inventory_2_outlined,
              label: '物品',
              value: '$items',
              color: scheme.primary,
            ),
          ),
          Expanded(
            child: _MiniStat(
              icon: Icons.category_outlined,
              label: '分类',
              value: '$categories',
              color: scheme.tertiary,
            ),
          ),
          Expanded(
            child: _MiniStat(
              icon: Icons.notifications_active_outlined,
              label: '到期',
              value: '$alerts',
              color: AppTheme.financeColors(context).warning,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildTabs(ColorScheme scheme) {
    final count = _snapshot.items
        .where((item) => !item.archived && item.needRestock)
        .length;
    return Wrap(
      spacing: 6,
      children: [
        _tabChip(_InventoryTab.all, '全部'),
        _tabChip(_InventoryTab.medicines, '药箱'),
        _tabChip(_InventoryTab.restock, count == 0 ? '待买' : '待买 $count'),
        _tabChip(_InventoryTab.expiry, '到期'),
        _tabChip(_InventoryTab.categories, '分类'),
      ],
    );
  }

  Widget _tabChip(_InventoryTab tab, String label) {
    return ChoiceChip(
      key: ValueKey('inventory-tab-${tab.name}'),
      selected: _tab == tab,
      showCheckmark: false,
      label: Text(label),
      onSelected: (_) => setState(() {
        _tab = tab;
        if (tab == _InventoryTab.medicines || tab == _InventoryTab.restock) {
          _categoryFilter = null;
          _showArchived = false;
        }
      }),
    );
  }

  Widget _buildSearch() {
    return TextField(
      key: const ValueKey('inventory-search'),
      controller: _searchController,
      onChanged: (value) => setState(() => _query = value),
      textInputAction: TextInputAction.search,
      decoration: InputDecoration(
        prefixIcon: const Icon(Icons.search),
        hintText: _tab == _InventoryTab.categories ? '搜索分类名称' : '搜索名称、规格或条码',
        suffixIcon: _query.isEmpty
            ? null
            : IconButton(
                key: const ValueKey('inventory-search-clear'),
                tooltip: '清除搜索',
                onPressed: () {
                  _searchController.clear();
                  setState(() => _query = '');
                },
                icon: const Icon(Icons.close),
              ),
        border: const OutlineInputBorder(),
        isDense: true,
      ),
    );
  }

  Widget _buildCategoryChips(ColorScheme scheme) {
    final roots = _rootCategories;
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: ChoiceChip(
              key: const ValueKey('inventory-category-chip-all'),
              selected: _categoryFilter == null,
              label: const Text('全部'),
              onSelected: (_) => setState(() => _categoryFilter = null),
            ),
          ),
          for (final category in roots)
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: ChoiceChip(
                key: ValueKey('inventory-category-chip-${category.id}'),
                selected: _categoryFilter == category.id,
                avatar: _AppearanceBadge(
                  appearance: _resolveCategoryAppearance(category),
                  size: 22,
                ),
                label: Text(category.name),
                onSelected: (_) => setState(() {
                  _categoryFilter = _categoryFilter == category.id
                      ? null
                      : category.id;
                }),
              ),
            ),
          if (_categoryFilter != null &&
              !roots.any((category) => category.id == _categoryFilter))
            ActionChip(
              key: const ValueKey('inventory-category-chip-unavailable'),
              avatar: Icon(Icons.link_off, size: 16, color: scheme.error),
              label: const Text('分类不可用'),
              onPressed: () => setState(() => _categoryFilter = null),
            ),
        ],
      ),
    );
  }

  Widget _buildCategoryArchiveFilter() {
    return Align(
      alignment: Alignment.centerLeft,
      child: FilterChip(
        key: const ValueKey('inventory-archived-toggle'),
        selected: _showArchived,
        label: Text(_showArchived ? '含归档分类' : '未归档分类'),
        onSelected: (value) => setState(() => _showArchived = value),
      ),
    );
  }

  Widget _buildFilters(ColorScheme scheme) {
    final locations = _locations;
    return Row(
      children: [
        Expanded(
          child: DropdownButtonFormField<String>(
            key: const ValueKey('inventory-location-filter'),
            initialValue: locations.contains(_locationFilter)
                ? _locationFilter
                : '',
            isExpanded: true,
            decoration: const InputDecoration(
              labelText: '存放位置',
              prefixIcon: Icon(Icons.place_outlined),
              border: OutlineInputBorder(),
              isDense: true,
            ),
            items: [
              const DropdownMenuItem(value: '', child: Text('全部位置')),
              for (final location in locations)
                DropdownMenuItem(value: location, child: Text(location)),
            ],
            onChanged: (value) => setState(() => _locationFilter = value ?? ''),
          ),
        ),
        const SizedBox(width: 8),
        if (_tab != _InventoryTab.restock)
          FilterChip(
            key: const ValueKey('inventory-show-archived'),
            selected: _showArchived,
            label: const Text('归档'),
            onSelected: (value) => setState(() => _showArchived = value),
          ),
      ],
    );
  }

  Widget _buildExpiryFilters(ColorScheme scheme) {
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Wrap(
        spacing: 8,
        children: [
          ChoiceChip(
            key: const ValueKey('inventory-expiry-filter-all'),
            selected: _expiryFilter == InventoryExpiryFilter.all,
            label: const Text('全部'),
            onSelected: (_) =>
                setState(() => _expiryFilter = InventoryExpiryFilter.all),
          ),
          ChoiceChip(
            key: const ValueKey('inventory-expiry-filter-expired'),
            selected: _expiryFilter == InventoryExpiryFilter.expired,
            avatar: Icon(Icons.error_outline, size: 16, color: scheme.error),
            label: const Text('已过期'),
            onSelected: (_) =>
                setState(() => _expiryFilter = InventoryExpiryFilter.expired),
          ),
          ChoiceChip(
            key: const ValueKey('inventory-expiry-filter-soon'),
            selected: _expiryFilter == InventoryExpiryFilter.soon,
            avatar: Icon(
              Icons.schedule,
              size: 16,
              color: AppTheme.financeColors(context).warning,
            ),
            label: const Text('7天内'),
            onSelected: (_) =>
                setState(() => _expiryFilter = InventoryExpiryFilter.soon),
          ),
          ChoiceChip(
            key: const ValueKey('inventory-expiry-filter-later'),
            selected: _expiryFilter == InventoryExpiryFilter.later,
            label: const Text('以后到期'),
            onSelected: (_) =>
                setState(() => _expiryFilter = InventoryExpiryFilter.later),
          ),
        ],
      ),
    );
  }

  Widget _buildErrorBanner(ColorScheme scheme) {
    return Container(
      key: const ValueKey('inventory-error'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: scheme.errorContainer.withValues(alpha: 0.5),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Icon(Icons.error_outline, size: 18, color: scheme.error),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              _error!,
              style: TextStyle(color: scheme.onErrorContainer),
            ),
          ),
          TextButton(
            key: const ValueKey('inventory-error-retry'),
            onPressed: _busy ? null : () => _load(),
            child: const Text('重试'),
          ),
        ],
      ),
    );
  }

  Widget _buildStaleBanner(ColorScheme scheme) {
    return Container(
      key: const ValueKey('inventory-stale'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppTheme.financeColors(context).warning.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Icon(
            Icons.sync_problem,
            size: 18,
            color: AppTheme.financeColors(context).warning,
          ),
          const SizedBox(width: 8),
          const Expanded(child: Text('数据已在别处变更，请刷新后重新操作')),
          TextButton(
            key: const ValueKey('inventory-stale-refresh'),
            onPressed: _busy ? null : () => _load(),
            child: const Text('刷新'),
          ),
        ],
      ),
    );
  }

  Widget _buildStorageBanner(ColorScheme scheme) {
    return Container(
      key: const ValueKey('inventory-storage-error'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: scheme.errorContainer.withValues(alpha: 0.5),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Icon(Icons.lock_outline, size: 18, color: scheme.error),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              _session.storageIssue ?? '待确认记录未核对，暂不能写入',
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: scheme.onErrorContainer),
            ),
          ),
          TextButton(
            key: const ValueKey('inventory-storage-reload'),
            onPressed: _busy ? null : _restorePending,
            child: const Text('重读'),
          ),
        ],
      ),
    );
  }

  Widget _buildPendingBanner(ColorScheme scheme) {
    final pending = _pending!;
    final confirmed = _pendingConfirmed;
    final icon = switch (pending.kind) {
      InventoryPendingKind.item => Icons.inventory_2_outlined,
      InventoryPendingKind.batch => Icons.add_box_outlined,
      InventoryPendingKind.category => Icons.account_tree_outlined,
    };
    return Container(
      key: const ValueKey('inventory-pending'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: scheme.secondaryContainer.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, size: 18, color: scheme.primary),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  pending.bannerTitle,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(color: scheme.onSecondaryContainer),
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            pending.bannerDetail,
            key: const ValueKey('inventory-pending-detail'),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.bodySmall
                ?.copyWith(color: scheme.onSurfaceVariant),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                '请求 ${pending.shortRequestId}',
                style: Theme.of(context).textTheme.bodySmall
                    ?.copyWith(color: scheme.onSurfaceVariant),
              ),
              FilledButton.tonal(
                key: const ValueKey('inventory-pending-retry'),
                onPressed: _busy ? null : _retryPending,
                child: Text(confirmed ? '再次确认' : '确认保存'),
              ),
            ],
          ),
          if (confirmed) ...[
            const SizedBox(height: 2),
            Text(
              '再次确认不会重复创建。',
              style: Theme.of(context).textTheme.bodySmall
                  ?.copyWith(color: scheme.onSurfaceVariant),
            ),
          ],
        ],
      ),
    );
  }

  List<Widget> _buildContent(ColorScheme scheme) {
    switch (_tab) {
      case _InventoryTab.all:
      case _InventoryTab.medicines:
      case _InventoryTab.restock:
        return _buildItemContent(scheme);
      case _InventoryTab.expiry:
        return _buildExpiryContent(scheme);
      case _InventoryTab.categories:
        return _buildCategoryContent(scheme);
    }
  }

  List<Widget> _buildItemContent(ColorScheme scheme) {
    final items = _visibleItems;
    if (items.isEmpty) {
      final filtered =
          _query.trim().isNotEmpty ||
          _categoryFilter != null ||
          _locationFilter.isNotEmpty;
      return [
        ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 260),
          child: AppEmptyView(
            key: const ValueKey('inventory-items-empty'),
            title: filtered ? '没有匹配的物品' : (_showArchived ? '没有归档物品' : '还没有物品'),
            message: filtered ? '调整关键词或筛选条件再试。' : '先添加一种家里常用的物品。',
            icon: Icons.inventory_2_outlined,
            action: filtered
                ? OutlinedButton(
                    onPressed: () => setState(() {
                      _query = '';
                      _searchController.clear();
                      _categoryFilter = null;
                      _locationFilter = '';
                    }),
                    child: const Text('清除筛选'),
                  )
                : FilledButton.icon(
                    key: const ValueKey('inventory-add-first'),
                    onPressed: _busy ? null : _openAdd,
                    icon: const Icon(Icons.add),
                    label: const Text('添加物品'),
                  ),
          ),
        ),
      ];
    }
    return [
      for (final item in items) ...[
        _buildItemTile(item, scheme),
        if (_tab == _InventoryTab.restock)
          Wrap(
            alignment: WrapAlignment.end,
            children: [
              TextButton(
                onPressed: _busy ? null : () => _openBatchEditor(item: item),
                child: const Text('已买补货'),
              ),
              TextButton(
                onPressed: _busy ? null : () => _quickUpdate(item, null),
                child: const Text('移出'),
              ),
            ],
          ),
        const SizedBox(height: 8),
      ],
    ];
  }

  Widget _buildItemTile(InventoryItem item, ColorScheme scheme) {
    final appearance = inventoryResolveAppearance(item, _categories);
    final summary = inventoryStockSummary(item);
    final alert = inventoryItemExpiryAlert(item, _today);
    final category = inventoryCategoryPath(_categories, item.categoryId);
    return PremiumSurface(
      key: ValueKey('inventory-item-${item.id}'),
      semanticLabel: '${item.name}，${summary.label}',
      onTap: () => _openItemDetails(item),
      padding: const EdgeInsets.all(14),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _AppearanceBadge(appearance: appearance, size: 44),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        item.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w800),
                      ),
                    ),
                    const SizedBox(width: 6),
                    _StockBadge(status: summary),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  item.spec.trim().isEmpty
                      ? category
                      : '${item.spec} · $category',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.bodySmall
                      ?.copyWith(color: scheme.onSurfaceVariant),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 10,
                  runSpacing: 2,
                  children: [
                    _MetaLine(
                      icon: Icons.place_outlined,
                      text: inventoryRowLocation(item),
                    ),
                    _MetaLine(
                      icon: Icons.layers_outlined,
                      text: '${item.batches.length} 批',
                    ),
                  ],
                ),
                if (alert != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    alert.label,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: alert.state == InventoryExpiryState.expired
                          ? scheme.error
                          : AppTheme.financeColors(context).warning,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
                if (item.archived) ...[
                  const SizedBox(height: 4),
                  Text(
                    '已归档',
                    style: Theme.of(context).textTheme.labelSmall
                        ?.copyWith(color: scheme.onSurfaceVariant),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 4),
          Icon(Icons.chevron_right, color: scheme.onSurfaceVariant),
        ],
      ),
    );
  }

  List<Widget> _buildExpiryContent(ColorScheme scheme) {
    final rows = inventoryExpiryRows(
      items: _visibleItems,
      today: _today,
      filter: _expiryFilter,
    );
    if (rows.isEmpty) {
      return [
        ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 240),
          child: AppEmptyView(
            key: const ValueKey('inventory-expiry-empty'),
            title: '暂无到期批次',
            message: '已填写到期日且尚未用完的批次会出现在这里。',
            icon: Icons.event_available_outlined,
          ),
        ),
      ];
    }
    return [
      for (final row in rows) ...[
        _buildExpiryTile(row, scheme),
        const SizedBox(height: 8),
      ],
    ];
  }

  Widget _buildExpiryTile(InventoryExpiryRow row, ColorScheme scheme) {
    final (color, icon) = switch (row.state) {
      InventoryExpiryState.expired => (scheme.error, Icons.error_outline),
      InventoryExpiryState.soon => (
        AppTheme.financeColors(context).warning,
        Icons.schedule,
      ),
      _ => (scheme.onSurfaceVariant, Icons.event_outlined),
    };
    return PremiumSurface(
      key: ValueKey('inventory-expiry-${row.batch.id}'),
      padding: const EdgeInsets.all(14),
      onTap: () => _openItemDetails(row.item),
      child: Row(
        children: [
          Icon(icon, color: color),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  row.item.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.titleSmall
                      ?.copyWith(fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 3),
                Text(
                  '${row.batch.location.trim().isEmpty ? '未设位置' : row.batch.location} · ${row.batch.expiresOn}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.bodySmall
                      ?.copyWith(color: scheme.onSurfaceVariant),
                ),
              ],
            ),
          ),
          Text(
            inventoryExpiryRowBadgeLabel(row.state),
            style: Theme.of(context).textTheme.labelMedium
                ?.copyWith(color: color, fontWeight: FontWeight.w800),
          ),
        ],
      ),
    );
  }

  List<Widget> _buildCategoryContent(ColorScheme scheme) {
    final term = _query.trim().toLowerCase();
    final roots = _rootCategories;
    final groups = <Widget>[];
    for (final root in roots) {
      final children = inventorySortedCategories(
        _categories.where((category) => category.parentId == root.id).toList(),
      );
      if (term.isNotEmpty &&
          !root.name.toLowerCase().contains(term) &&
          !children.any((child) => child.name.toLowerCase().contains(term))) {
        continue;
      }
      groups.add(_buildCategoryTile(root, scheme, isChild: false, term: term));
      for (final child in children) {
        if (term.isNotEmpty && !child.name.toLowerCase().contains(term)) {
          continue;
        }
        groups.add(
          _buildCategoryTile(child, scheme, isChild: true, term: term),
        );
      }
      groups.add(const SizedBox(height: 8));
    }
    if (groups.isEmpty) {
      return [
        ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 260),
          child: AppEmptyView(
            key: const ValueKey('inventory-categories-empty'),
            title: term.isNotEmpty ? '没有匹配的分类' : '还没有物品分类',
            message: term.isNotEmpty ? '试试其他关键词。' : '分类可用于按用途浏览物品。',
            icon: Icons.account_tree_outlined,
            action: FilledButton.icon(
              key: const ValueKey('inventory-add-first-category'),
              onPressed: _busy ? null : () => _openCategoryEditor(),
              icon: const Icon(Icons.add),
              label: const Text('添加分类'),
            ),
          ),
        ),
      ];
    }
    return [
      FilledButton.tonalIcon(
        key: const ValueKey('inventory-add-category'),
        onPressed: _busy ? null : () => _openCategoryEditor(),
        icon: const Icon(Icons.add),
        label: const Text('添加分类'),
      ),
      const SizedBox(height: 10),
      ...groups,
    ];
  }

  Widget _buildCategoryTile(
    InventoryCategory category,
    ColorScheme scheme, {
    required bool isChild,
    required String term,
  }) {
    final parent = _categories
        .where((candidate) => candidate.id == category.parentId)
        .firstOrNull;
    final appearance =
        category.appearance ??
        (parent == null
            ? defaultInventoryAppearance
            : _resolveCategoryAppearance(parent));
    return Padding(
      padding: EdgeInsets.only(left: isChild ? 22 : 0, bottom: 6),
      child: PremiumSurface(
        key: ValueKey('inventory-category-${category.id}'),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        child: Row(
          children: [
            _AppearanceBadge(appearance: appearance, size: 34),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          category.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.titleSmall
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                      ),
                      if (category.archived) ...[
                        const SizedBox(width: 6),
                        Text(
                          '已归档',
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(color: scheme.onSurfaceVariant),
                        ),
                      ],
                    ],
                  ),
                  if (!isChild)
                    Text(
                      '${category.kind.label} · 排序 ${category.sortOrder}',
                      style: Theme.of(context).textTheme.bodySmall
                          ?.copyWith(color: scheme.onSurfaceVariant),
                    ),
                ],
              ),
            ),
            PopupMenuButton<_CategoryAction>(
              key: ValueKey('inventory-category-menu-${category.id}'),
              tooltip: '分类操作 ${category.name}',
              enabled: !_busy && _pending == null && !_storageBlocked,
              onSelected: (action) => _handleCategoryAction(category, action),
              itemBuilder: (context) => [
                const PopupMenuItem(
                  value: _CategoryAction.edit,
                  child: Text('编辑'),
                ),
                if (!isChild)
                  const PopupMenuItem(
                    value: _CategoryAction.addChild,
                    child: Text('添加子分类'),
                  ),
                PopupMenuItem(
                  value: _CategoryAction.archive,
                  child: Text(category.archived ? '恢复' : '归档'),
                ),
                const PopupMenuItem(
                  value: _CategoryAction.delete,
                  child: Text('删除'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  InventoryAppearance _resolveCategoryAppearance(InventoryCategory category) {
    final own = category.appearance;
    if (own != null) {
      return own;
    }
    final parent = _categories
        .where((candidate) => candidate.id == category.parentId)
        .firstOrNull;
    if (parent != null) {
      return _resolveCategoryAppearance(parent);
    }
    return defaultInventoryAppearance;
  }
}

enum _SubmitResult { saved, pending }

bool _isAmbiguousSave(Object error) {
  if (error is FormatException) {
    return true;
  }
  if (error is ApiException) {
    if (error is SessionChangedException || error.code == 40901) {
      return true;
    }
    final status = error.statusCode;
    return status == null || status >= 500 || status == 408 || status == 429;
  }
  return true;
}

String inventoryErrorMessage(Object error) {
  if (error is InventoryPendingWriteException) {
    return error.message;
  }
  if (error is ApiException) {
    if (error.code == 40901) {
      return '数据已变更或重试内容不同，请刷新后重新操作';
    }
    if (error.code == 40902) {
      return '分类仍被物品或子分类引用，可改为归档';
    }
    if (error.statusCode == 404) {
      return '记录不存在，请刷新后重试';
    }
    final message = error.message.trim();
    if (message.isNotEmpty) {
      return message;
    }
  }
  if (error is FormatException) {
    return '服务器响应不完整，请稍后确认保存结果';
  }
  return '操作失败，请重试';
}

enum _DetailAction { edit, restock, archive, toggleRestock }

enum _CategoryAction { edit, addChild, archive, delete }

class _MiniStat extends StatelessWidget {
  const _MiniStat({
    required this.icon,
    required this.label,
    required this.value,
    required this.color,
  });

  final IconData icon;
  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, size: 15, color: color),
            const SizedBox(width: 4),
            Text(
              label,
              style: Theme.of(context).textTheme.labelSmall
                  ?.copyWith(color: scheme.onSurfaceVariant),
            ),
          ],
        ),
        const SizedBox(height: 2),
        Text(
          value,
          style: Theme.of(context).textTheme.titleMedium
              ?.copyWith(fontWeight: FontWeight.w900, color: color),
        ),
      ],
    );
  }
}

class _MetaLine extends StatelessWidget {
  const _MetaLine({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 13, color: scheme.onSurfaceVariant),
        const SizedBox(width: 3),
        Text(
          text,
          style: Theme.of(context).textTheme.bodySmall
              ?.copyWith(color: scheme.onSurfaceVariant),
        ),
      ],
    );
  }
}

class _StockBadge extends StatelessWidget {
  const _StockBadge({required this.status});

  final StockStatus status;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final color = switch (status) {
      StockStatus.have => scheme.primary,
      StockStatus.low => AppTheme.financeColors(context).warning,
      StockStatus.none => scheme.outline,
      StockStatus.unknown => scheme.tertiary,
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        status.label,
        style: Theme.of(context).textTheme.labelSmall
            ?.copyWith(color: color, fontWeight: FontWeight.w800),
      ),
    );
  }
}

class _AppearanceBadge extends StatelessWidget {
  const _AppearanceBadge({required this.appearance, this.size = 40});

  final InventoryAppearance appearance;
  final double size;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final color = _appearanceColor(appearance.color, scheme.primary);
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(size / 3),
        border: Border.all(color: color.withValues(alpha: 0.2)),
      ),
      child: appearance.kind == AppearanceKind.emoji
          ? Text(
              appearance.value,
              maxLines: 1,
              overflow: TextOverflow.clip,
              style: TextStyle(fontSize: size * 0.46),
            )
          : Icon(
              _appearanceIcon(appearance.value),
              size: size * 0.52,
              color: color,
            ),
    );
  }
}

Color _appearanceColor(String value, Color fallback) {
  final match = RegExp(r'^#([0-9a-fA-F]{6})$').firstMatch(value);
  if (match == null) {
    return fallback;
  }
  return Color(int.parse('FF${match.group(1)}', radix: 16));
}

IconData _appearanceIcon(String value) {
  return switch (value) {
    'food' || 'restaurant' => Icons.restaurant_outlined,
    'medicine' || 'medical' => Icons.medical_services_outlined,
    'clean' || 'daily' => Icons.cleaning_services_outlined,
    'pet' => Icons.pets_outlined,
    'baby' || 'maternal' => Icons.child_friendly_outlined,
    'tool' || 'durable' => Icons.handyman_outlined,
    'box' || 'package' => Icons.inventory_2_outlined,
    _ => Icons.inventory_2_outlined,
  };
}

IconData _statusIcon(StockStatus status) {
  return switch (status) {
    StockStatus.have => Icons.check_circle_outline,
    StockStatus.low => Icons.remove_circle_outline,
    StockStatus.none => Icons.cancel_outlined,
    StockStatus.unknown => Icons.help_outline,
  };
}
