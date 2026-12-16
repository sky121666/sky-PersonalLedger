import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/storage/pending_write_store.dart';
import 'package:personal_ledger/features/ai/data/ai_report_repository.dart';
import 'package:personal_ledger/features/inventory/data/inventory_models.dart';
import 'package:personal_ledger/features/inventory/data/inventory_pending_write.dart';
import 'package:personal_ledger/features/inventory/data/inventory_repository.dart';
import 'package:personal_ledger/features/inventory/presentation/inventory_page.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  Finder key(String id) => find.byKey(ValueKey('inventory-$id'));
  Future<void> tap(WidgetTester t, Finder f) async {
    await t.ensureVisible(f);
    await t.pumpAndSettle();
    await t.tap(f);
    await t.pumpAndSettle();
  }

  _FakeInventoryRepository milk() => _FakeInventoryRepository(
    InventorySnapshot(
      categories: [_category(id: 'c', name: '食品')],
      items: [
        _item(
          id: 'milk',
          name: '牛奶',
          barcode: '001',
          batches: [_batch(id: 'b', itemId: 'milk', quantity: 1)],
        ),
      ],
    ),
  );
  testWidgets('条码命中可直接转补批，数量非法保留修改', (t) async {
    final repo = milk();
    await _pumpPage(t, repo);
    await tap(t, key('add'));
    await t.enterText(key('item-quantity'), '1.234');
    await t.enterText(key('item-barcode'), '001');
    await t.pumpAndSettle();
    await tap(t, find.text('给该物品补一批'));
    await tap(t, key('batch-save'));
    expect(find.textContaining('最多两位小数'), findsOneWidget);
    expect(repo.added, isEmpty);
    await t.enterText(key('batch-quantity'), '2');
    await tap(t, key('batch-save'));
    expect(repo.added.single.quantity, 2);
    expect(repo.createdItemCalls, isEmpty);
  });
  testWidgets('加一沿用批次状态，随后手工清空数量使用最新版本', (t) async {
    final repo = milk();
    await _pumpPage(t, repo);
    await tap(t, key('item-milk'));
    await tap(t, find.text('+1'));
    expect(repo.updatedBatchCalls.single.input.quantity, 2);
    expect(repo.updatedBatchCalls.single.input.status, StockStatus.have);
    await tap(t, key('item-milk'));
    await tap(t, key('batch-update-b'));
    await t.enterText(key('batch-quantity'), '');
    await tap(t, key('batch-save'));
    expect(repo.updatedBatchCalls.last.version, 2);
    expect(
      repo.updatedBatchCalls.last.input.toJson(),
      containsPair('quantity', null),
    );
  });
  testWidgets('详情减至零自动用完清空，并可加入待买', (t) async {
    final repo = milk();
    await _pumpPage(t, repo);
    await tap(t, key('item-milk'));
    expect(find.text('条码 001'), findsOneWidget);
    await tap(t, find.text('-1'));
    final update = repo.updatedBatchCalls.single;
    expect(update.version, 1);
    expect(update.input.status, StockStatus.none);
    expect(update.input.toJson(), containsPair('quantity', null));
    expect(repo.snapshot.items.single.batches.single.quantity, isNull);
    await tap(
      t,
      find.descendant(of: find.byType(SnackBar), matching: find.text('加入待买')),
    );
    expect(repo.updatedItemCalls.single.input.needRestock, isTrue);
  });
  Future<void> recognize(WidgetTester t) async {
    await tap(t, find.text('拍照 / 选图 / 文字 AI 识别'));
    await t.enterText(key('ai-text'), '包装文字');
    await tap(t, find.text('开始识别'));
  }

  testWidgets('AI 仅回填，服务端命中后转补批保留草稿', (t) async {
    final repo = milk()
      ..recognition = const InventoryRecognizeCandidate(
        name: '鲜奶',
        spec: '250ml',
        barcode: '002',
        categoryId: 'c',
        matchedItemId: 'milk',
        location: '冷藏',
        quantity: 2,
        unit: '盒',
        expiresOn: '2026-12-23',
        openedOn: '2026-12-13',
        warnings: ['请核对包装'],
      );
    await _pumpPage(t, repo);
    await tap(t, key('add'));
    await recognize(t);
    expect(repo.recognizedText, '包装文字');
    for (final value in ['鲜奶', '250ml', '002', '请核对包装']) {
      expect(find.text(value), findsOneWidget);
    }
    expect(repo.createdItemCalls, isEmpty);
    expect(repo.added, isEmpty);
    await tap(t, find.text('给该物品补一批'));
    expect(repo.added, isEmpty);
    await tap(t, key('batch-save'));
    expect(repo.added.single.toJson(), {
      'location': '冷藏',
      'quantity': 2,
      'unit': '盒',
      'expires_on': '2026-12-23',
      'opened_on': '2026-12-13',
      'status': 'have',
    });
  });
  testWidgets('无启用模型时提示配置且不阻塞手填', (t) async {
    final repo = milk();
    await _pumpPage(t, repo, modelsEnabled: false);
    await tap(t, key('add'));
    await tap(t, find.text('拍照 / 选图 / 文字 AI 识别'));
    expect(find.textContaining('没有可用模型'), findsOneWidget);
    expect(find.text('开始识别'), findsNothing);
    await t.enterText(key('item-name'), '手填');
    await tap(t, key('item-save'));
    expect(repo.createdItemCalls.single.input.name, '手填');
  });
  testWidgets('AI 失败保留手工输入并继续保存', (t) async {
    final repo = milk();
    await _pumpPage(t, repo);
    await tap(t, key('add'));
    await t.enterText(key('item-name'), '手填');
    await t.enterText(key('item-barcode'), '012');
    await recognize(t);
    expect(find.textContaining('识别失败'), findsOneWidget);
    expect(repo.createdItemCalls, isEmpty);
    await tap(t, key('item-save'));
    expect(repo.createdItemCalls.single.input.name, '手填');
    expect(repo.createdItemCalls.single.input.barcode, '012');
  });

  testWidgets('8 天与 30 天批次只标以后到期', (tester) async {
    final repo = _FakeInventoryRepository(
      InventorySnapshot(
        categories: [],
        items: [
          _item(
            id: 'milk',
            name: '牛奶',
            batches: [
              for (final days in [8, 30])
                _batch(id: 'b$days', itemId: 'milk', expiresOn: _day(days)),
            ],
          ),
        ],
      ),
    );
    await _pumpPage(tester, repo);
    expect(find.text('今日待办'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('inventory-tab-expiry')));
    await tester.pumpAndSettle();
    expect(find.text('临期'), findsNothing);
    await tester.tap(
      find.byKey(const ValueKey('inventory-expiry-filter-later')),
    );
    await tester.pumpAndSettle();
    for (final days in [8, 30]) {
      expect(
        find.descendant(
          of: find.byKey(ValueKey('inventory-expiry-b$days')),
          matching: find.text('以后到期'),
        ),
        findsOneWidget,
      );
    }
  });

  testWidgets('药箱汇集不同药品分类，待买补货使用服务端返回状态', (tester) async {
    final repo = _FakeInventoryRepository(
      InventorySnapshot(
        categories: [
          for (final id in ['a', 'b'])
            _category(id: id, name: id, kind: ItemKind.medicine),
          _category(id: 'c', name: '食品'),
        ],
        items: [
          for (final id in ['a', 'b', 'c'])
            _item(
              id: id,
              name: '物品$id',
              categoryId: id,
              batches: [_batch(id: 'batch$id', itemId: id)],
            ),
        ],
      ),
    );
    await _pumpPage(tester, repo);
    Future<void> tap(Finder finder) async {
      await tester.ensureVisible(finder);
      await tester.tap(finder);
      await tester.pumpAndSettle();
    }

    await tap(find.byKey(const ValueKey('inventory-tab-medicines')));
    expect(find.text('物品a'), findsOneWidget);
    expect(find.text('物品b'), findsOneWidget);
    expect(find.text('物品c'), findsNothing);
    await tap(find.text('物品a'));
    await tap(find.text('加入待买'));
    expect(repo.updatedItemCalls.single.input.needRestock, isTrue);
    await tap(find.byKey(const ValueKey('inventory-tab-restock')));
    await tap(find.text('已买补货'));
    await tap(find.byKey(const ValueKey('inventory-batch-save')));
    expect(repo.snapshot.items.first.batches.last.status, StockStatus.have);
    expect(repo.updatedItemCalls, hasLength(1));
    expect(find.text('已买补货'), findsNothing);
    expect(find.text('物品a'), findsNothing);
  });

  testWidgets('药箱深链添加预选可用药品分类，详情用完后可加入再移出待买', (tester) async {
    final repo = _FakeInventoryRepository(
      InventorySnapshot(
        categories: [
          _category(
            id: 'old',
            name: '旧分类',
            kind: ItemKind.medicine,
            archived: true,
          ),
          _category(id: 'daily', name: '日用'),
          _category(id: 'med', name: '常备药', kind: ItemKind.medicine),
        ],
        items: [],
      ),
    );
    await _pumpPage(tester, repo, initialTab: 'medicines');
    Future<void> tap(Finder finder) async {
      await tester.ensureVisible(finder);
      await tester.tap(finder);
      await tester.pumpAndSettle();
    }

    await tap(find.byKey(const ValueKey('inventory-add')));
    await tester.enterText(
      find.byKey(const ValueKey('inventory-item-name')),
      '药品甲',
    );
    await tap(find.byKey(const ValueKey('inventory-item-save')));
    expect(repo.createdItemCalls.single.input.categoryId, 'med');
    await tap(find.text('药品甲'));
    await tap(find.text('标记用完'));
    expect(repo.updatedBatchCalls.single.input.status, StockStatus.none);
    await tap(find.byKey(const ValueKey('inventory-tab-all')));
    await tap(find.text('加入待买'));
    await tap(find.byKey(const ValueKey('inventory-tab-restock')));
    await tap(find.text('移出'));
    expect(repo.updatedItemCalls.last.input.toJson()['need_restock'], isFalse);
    expect(find.text('已买补货'), findsNothing);
  });

  testWidgets('待买新增预设用完，稍后跨页面重开仍隐藏', (tester) async {
    final repo = _FakeInventoryRepository(
      InventorySnapshot(
        categories: [_category(id: 'c', name: '食品')],
        items: [],
      ),
    );
    await _pumpPage(tester, repo);
    await tester.tap(find.byKey(const ValueKey('inventory-tab-restock')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('inventory-add')));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('inventory-item-name')),
      '牛奶',
    );
    await tester.tap(find.byKey(const ValueKey('inventory-item-save')));
    await tester.pumpAndSettle();
    expect(repo.createdItemCalls.single.batch.status, StockStatus.none);
    expect(repo.createdItemCalls.single.input.needRestock, isTrue);
    await tester.tap(find.byKey(const ValueKey('inventory-tab-all')));
    await tester.pumpAndSettle();
    expect(find.text('今日待办'), findsOneWidget);
    await tester.tap(find.text('稍后'));
    await tester.pumpAndSettle();
    expect(find.text('今日待办'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    await _pumpPage(tester, repo);
    expect(find.text('今日待办'), findsNothing);
  });

  group('InventoryPage', () {
    testWidgets('空账本引导启用物品管理', (tester) async {
      final repository = _FakeInventoryRepository(InventorySnapshot.empty);
      await _pumpPage(tester, repository);

      expect(find.byKey(const ValueKey('inventory-empty')), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('inventory-initialize')));
      await tester.pumpAndSettle();

      expect(repository.initializeCalls, 1);
      expect(find.text('已启用物品管理'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('inventory-category-chip-c-kitchen')),
        findsOneWidget,
      );
    });

    testWidgets('搜索、分类筛选与到期清单使用真实库存', (tester) async {
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [
            _category(id: 'c-kitchen', name: '厨房'),
            _category(id: 'c-bath', name: '浴室'),
          ],
          items: [
            _item(
              id: 'i-milk',
              name: '牛奶',
              spec: '250ml',
              categoryId: 'c-kitchen',
              batches: [
                _batch(
                  id: 'b-milk',
                  itemId: 'i-milk',
                  location: '冰箱',
                  expiresOn: _day(3),
                ),
              ],
            ),
            _item(
              id: 'i-soap',
              name: '香皂',
              categoryId: 'c-bath',
              batches: [_batch(id: 'b-soap', itemId: 'i-soap', location: '浴室')],
            ),
          ],
        ),
      );
      await _pumpPage(tester, repository);

      expect(
        find.byKey(const ValueKey('inventory-item-i-milk')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('inventory-item-i-soap')),
        findsOneWidget,
      );

      await tester.enterText(
        find.byKey(const ValueKey('inventory-search')),
        '牛奶',
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('inventory-item-i-milk')),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('inventory-item-i-soap')), findsNothing);

      await tester.tap(find.byKey(const ValueKey('inventory-search-clear')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const ValueKey('inventory-category-chip-c-kitchen')),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('inventory-item-i-soap')), findsNothing);

      await tester.tap(
        find.byKey(const ValueKey('inventory-category-chip-c-kitchen')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('inventory-tab-expiry')));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const ValueKey('inventory-expiry-b-milk')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('inventory-expiry-b-soap')),
        findsNothing,
      );
      expect(find.text('临期'), findsWidgets);

      await tester.tap(
        find.byKey(const ValueKey('inventory-expiry-filter-expired')),
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('inventory-expiry-empty')),
        findsOneWidget,
      );
    });

    testWidgets('新增物品提交名称、位置、状态与稳定 request_id', (tester) async {
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: const [],
        ),
      );
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('inventory-add')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-name')),
        ' 牛奶 ',
      );
      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-spec')),
        ' 250ml ',
      );
      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-location')),
        ' 冰箱 ',
      );
      await tester.tap(find.byKey(const ValueKey('inventory-item-status-low')));
      await tester.ensureVisible(
        find.byKey(const ValueKey('inventory-item-save')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('inventory-item-save')));
      await tester.pumpAndSettle();

      expect(repository.createdItemCalls, hasLength(1));
      final call = repository.createdItemCalls.single;
      expect(call.input.name, ' 牛奶 ');
      expect(call.batch.location, ' 冰箱 ');
      expect(call.batch.status, StockStatus.low);
      expect(call.requestId, isNotEmpty);
      expect(find.text('牛奶'), findsOneWidget);
      expect(find.text('物品已添加'), findsOneWidget);
    });

    testWidgets('表单拦截空名称与不存在的日期', (tester) async {
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: const [],
        ),
      );
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('inventory-add')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('inventory-item-save')));
      await tester.pumpAndSettle();
      expect(find.text('请填写内容'), findsOneWidget);

      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-name')),
        '牛奶',
      );
      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-expiry')),
        '2026-02-30',
      );
      await tester.tap(find.byKey(const ValueKey('inventory-item-save')));
      await tester.pumpAndSettle();
      expect(find.text('请使用 YYYY-MM-DD 的真实日期'), findsOneWidget);
      expect(repository.createdItemCalls, isEmpty);
    });

    testWidgets('详情更新批次携带批次原版本', (tester) async {
      final batch = _batch(
        id: 'b-1',
        itemId: 'i-1',
        location: '冰箱',
        status: StockStatus.have,
        version: 4,
      );
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: const [],
          items: [
            _item(id: 'i-1', name: '牛奶', version: 5, batches: [batch]),
          ],
        ),
      );
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('inventory-item-i-1')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const ValueKey('inventory-batch-update-b-1')),
      );
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const ValueKey('inventory-batch-status-low')),
      );
      await tester.tap(find.byKey(const ValueKey('inventory-batch-save')));
      await tester.pumpAndSettle();

      expect(repository.updatedBatchCalls, hasLength(1));
      final call = repository.updatedBatchCalls.single;
      expect(call.batchId, 'b-1');
      expect(call.version, 4);
      expect(call.input.status, StockStatus.low);
      expect(
        repository.snapshot.items.single.batches.single.status,
        StockStatus.low,
      );
    });

    testWidgets('网络结果不明时保留同一 request_id 供重试确认', (tester) async {
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: const [],
        ),
      )..failCreateItems = 1;
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('inventory-add')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-name')),
        '牛奶',
      );
      await tester.tap(find.byKey(const ValueKey('inventory-item-save')));
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('inventory-pending')), findsOneWidget);
      expect(repository.createdItemCalls, hasLength(1));
      final firstRequestId = repository.createdItemCalls.first.requestId;

      final navigator = tester.state<NavigatorState>(find.byType(Navigator));
      navigator.pushReplacement<void, void>(
        MaterialPageRoute(builder: (_) => const Scaffold()),
      );
      await tester.pumpAndSettle();
      navigator.pushReplacement<void, void>(
        MaterialPageRoute(builder: (_) => const InventoryPage()),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('inventory-pending')), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('inventory-pending-retry')));
      await tester.pumpAndSettle();

      expect(repository.createdItemCalls, hasLength(2));
      expect(repository.createdItemCalls.last.requestId, firstRequestId);
      expect(find.byKey(const ValueKey('inventory-pending')), findsNothing);
      expect(find.text('牛奶'), findsOneWidget);
    });

    testWidgets('版本冲突提示刷新且不静默覆盖', (tester) async {
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: const [],
          items: [_item(id: 'i-1', name: '牛奶', version: 5)],
        ),
      )..conflictUpdateItemOnce = true;
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('inventory-item-i-1')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('inventory-edit-item')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-name')),
        '新牛奶',
      );
      await tester.tap(find.byKey(const ValueKey('inventory-item-save')));
      await tester.pumpAndSettle();

      expect(find.textContaining('数据已变更或重试内容不同'), findsOneWidget);
      expect(repository.updatedItemCalls.single.version, 5);

      await tester.tap(find.byKey(const ValueKey('inventory-sheet-close')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('inventory-stale')), findsOneWidget);
      expect(find.text('新牛奶'), findsNothing);
    });

    testWidgets('分类可新增和删除，被引用时拒绝删除', (tester) async {
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: [_item(id: 'i-1', name: '牛奶', categoryId: 'c-kitchen')],
        ),
      );
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('inventory-tab-categories')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('inventory-add-category')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('inventory-category-name')),
        '药品',
      );
      await tester.tap(find.byKey(const ValueKey('inventory-category-save')));
      await tester.pumpAndSettle();

      expect(repository.createdCategoryCalls, hasLength(1));
      expect(find.text('药品'), findsOneWidget);

      final createdId = repository.snapshot.categories
          .firstWhere((category) => category.name == '药品')
          .id;
      await tester.tap(
        find.byKey(ValueKey('inventory-category-menu-$createdId')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('删除'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, '删除'));
      await tester.pumpAndSettle();

      expect(repository.deletedCategories, hasLength(1));
      expect(find.text('药品'), findsNothing);

      await tester.tap(
        find.byKey(const ValueKey('inventory-category-menu-c-kitchen')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('删除'));
      await tester.pumpAndSettle();
      expect(find.text('不能删除'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, '知道了'));
      await tester.pumpAndSettle();
      expect(repository.deletedCategories, hasLength(1));
    });

    testWidgets('编辑分类保留版本并可归档', (tester) async {
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: const [],
        ),
      );
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('inventory-tab-categories')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const ValueKey('inventory-category-menu-c-kitchen')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('编辑'));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('inventory-category-name')),
        '厨房用品',
      );
      await tester.tap(find.byKey(const ValueKey('inventory-category-save')));
      await tester.pumpAndSettle();

      expect(repository.updatedCategoryCalls, hasLength(1));
      expect(repository.updatedCategoryCalls.single.version, 1);
      expect(repository.updatedCategoryCalls.single.archived, false);
      expect(find.text('厨房用品'), findsOneWidget);

      await tester.tap(
        find.byKey(const ValueKey('inventory-category-menu-c-kitchen')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('归档'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, '归档'));
      await tester.pumpAndSettle();

      expect(repository.updatedCategoryCalls, hasLength(2));
      expect(repository.updatedCategoryCalls.last.archived, true);
      expect(repository.updatedCategoryCalls.last.version, 2);
      expect(find.text('厨房用品'), findsNothing);
    });

    testWidgets('暗色窄屏下表单可滚动且无溢出', (tester) async {
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: const [],
        ),
      );
      await _pumpPage(
        tester,
        repository,
        size: const Size(320, 640),
        dark: true,
      );

      final context = tester.element(
        find.byKey(const ValueKey('inventory-page')),
      );
      expect(Theme.of(context).brightness, Brightness.dark);

      await tester.tap(find.byKey(const ValueKey('inventory-add')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);

      await tester.ensureVisible(
        find.byKey(const ValueKey('inventory-appearance-field')),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);

      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-name')),
        '洗衣液',
      );
      await tester.tap(find.byKey(const ValueKey('inventory-item-save')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(repository.createdItemCalls, hasLength(1));
    });

    testWidgets('新增先写入待确认记录，重启后按原请求和内容重试', (tester) async {
      final store = MemoryPendingWriteStore();
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: const [],
        ),
      )..failCreateItems = 1;
      await _pumpPage(tester, repository, store: store);

      await tester.tap(find.byKey(const ValueKey('inventory-add')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-name')),
        ' 牛奶 ',
      );
      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-location')),
        ' 冰箱 ',
      );
      await tester.tap(find.byKey(const ValueKey('inventory-item-status-low')));
      await tester.ensureVisible(
        find.byKey(const ValueKey('inventory-item-save')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('inventory-item-save')));
      await tester.pumpAndSettle();

      // 首次发送前已落盘同一请求编号。
      expect(store.record, isNotNull);
      final requestId = store.record!['request_id'] as String;
      expect(repository.createdItemCalls, hasLength(1));
      expect(repository.createdItemCalls.single.requestId, requestId);
      expect(find.byKey(const ValueKey('inventory-pending')), findsOneWidget);
      expect(find.textContaining('「牛奶」'), findsOneWidget);
      expect(find.text('请求 ${requestId.substring(0, 8)}'), findsOneWidget);

      // 模拟进程重启：新的 ProviderScope 只从本地记录恢复，不自动重发。
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
      await _pumpPage(tester, repository, store: store);

      expect(repository.createdItemCalls, hasLength(1));
      expect(find.byKey(const ValueKey('inventory-pending')), findsOneWidget);
      expect(find.textContaining('「牛奶」'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('inventory-pending-retry')));
      await tester.pumpAndSettle();

      expect(repository.createdItemCalls, hasLength(2));
      final retried = repository.createdItemCalls.last;
      expect(retried.requestId, requestId);
      expect(retried.input.name, '牛奶');
      expect(retried.batch.location, '冰箱');
      expect(retried.batch.status, StockStatus.low);
      expect(store.record, isNull);
      expect(find.byKey(const ValueKey('inventory-pending')), findsNothing);
      expect(find.text('物品已添加'), findsOneWidget);
    });

    testWidgets('恢复后遇到拒绝仍保留原记录，存储变化时不重发', (tester) async {
      final record = InventoryPendingWrite.item(
        requestId: 'offline-item',
        itemInput: const InventoryItemInput(
          name: '牛奶',
          spec: '',
          categoryId: null,
          appearance: null,
        ),
        batchInput: const InventoryBatchInput(
          location: '冷藏',
          status: StockStatus.have,
          expiresOn: '',
        ),
      ).toRecord();
      final store = _ScriptedPendingWriteStore(record: record);
      final repository = _FakeInventoryRepository(InventorySnapshot.empty)
        ..rejectCreate = true;
      await _pumpPage(tester, repository, store: store);
      final retry = find.byKey(const ValueKey('inventory-pending-retry'));
      await tester.tap(retry);
      await tester.pumpAndSettle();
      expect(store.record, record);
      expect(repository.createdItemCalls.single.requestId, 'offline-item');
      store.record = {...record, 'request_id': 'new-item'};
      repository.rejectCreate = false;
      await tester.tap(retry);
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('inventory-storage-error')),
        findsOneWidget,
      );
      expect(repository.createdItemCalls, hasLength(1));
      expect(store.record!['request_id'], 'new-item');
    });

    testWidgets('本地记录保存失败时不发送网络请求', (tester) async {
      final store = _ScriptedPendingWriteStore()..writeThrows = true;
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: const [],
        ),
      );
      await _pumpPage(tester, repository, store: store);

      await tester.tap(find.byKey(const ValueKey('inventory-add')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-name')),
        '牛奶',
      );
      await tester.tap(find.byKey(const ValueKey('inventory-item-save')));
      await tester.pumpAndSettle();

      expect(repository.createdItemCalls, isEmpty);
      expect(store.record, isNull);
      expect(find.text('无法安全保存待确认记录，尚未发送'), findsOneWidget);
      expect(find.byKey(const ValueKey('inventory-pending')), findsNothing);
    });

    testWidgets('待确认记录损坏时只读浏览，修复后可手动重读', (tester) async {
      final store = _ScriptedPendingWriteStore(
        record: {
          'request_id': 'broken-0001',
          'record_version': 1,
          'kind': 'item',
        },
      );
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: [_item(id: 'i-1', name: '牛奶')],
        ),
      );
      await _pumpPage(tester, repository, store: store);

      expect(
        find.byKey(const ValueKey('inventory-storage-error')),
        findsOneWidget,
      );
      expect(find.textContaining('待确认记录无法核对'), findsOneWidget);
      expect(find.byKey(const ValueKey('inventory-pending')), findsNothing);
      // 损坏记录不能被新写入覆盖。
      expect(store.record, isNotNull);

      await tester.tap(find.byKey(const ValueKey('inventory-add')));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('inventory-item-name')), findsNothing);
      expect(repository.createdItemCalls, isEmpty);

      // 人工修复记录后，手动重读即可恢复确认条，仍不自动发送。
      store.record = InventoryPendingWrite.category(
        requestId: 'fixed-0002',
        categoryInput: const InventoryCategoryInput(
          name: '药品',
          parentId: null,
          kind: ItemKind.medicine,
          appearance: null,
          sortOrder: 3,
        ),
      ).toRecord();
      await tester.tap(find.byKey(const ValueKey('inventory-storage-reload')));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const ValueKey('inventory-storage-error')),
        findsNothing,
      );
      expect(find.byKey(const ValueKey('inventory-pending')), findsOneWidget);
      expect(find.textContaining('「药品」'), findsOneWidget);
      expect(repository.createdCategoryCalls, isEmpty);
    });

    testWidgets('读取本地记录失败时暂停写入并可手动重读', (tester) async {
      final store = _ScriptedPendingWriteStore()..readThrows = true;
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: const [],
        ),
      );
      await _pumpPage(tester, repository, store: store);

      expect(
        find.byKey(const ValueKey('inventory-storage-error')),
        findsOneWidget,
      );
      expect(find.textContaining('无法读取待确认记录'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('inventory-add')));
      await tester.pumpAndSettle();
      expect(find.text('待确认记录未核对，暂不能写入，请先重读'), findsOneWidget);
      expect(repository.createdItemCalls, isEmpty);

      store.readThrows = false;
      await store.write(
        InventoryPendingWrite.batch(
          requestId: 'batch-0003',
          itemId: 'i-1',
          itemName: '牛奶',
          batchInput: const InventoryBatchInput(
            location: '冰箱',
            status: StockStatus.low,
            expiresOn: '',
          ),
        ).toRecord(),
      );
      await tester.tap(find.byKey(const ValueKey('inventory-storage-reload')));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const ValueKey('inventory-storage-error')),
        findsNothing,
      );
      expect(find.byKey(const ValueKey('inventory-pending')), findsOneWidget);
      expect(find.textContaining('补货结果待确认'), findsOneWidget);
      expect(repository.createdItemCalls, isEmpty);
    });

    testWidgets('服务端已确认但清理失败时不谎报完成，记录仍可再次确认', (tester) async {
      final store = _ScriptedPendingWriteStore()..clearThrows = true;
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: const [],
        ),
      );
      await _pumpPage(tester, repository, store: store);

      await tester.tap(find.byKey(const ValueKey('inventory-add')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('inventory-item-name')),
        '牛奶',
      );
      await tester.tap(find.byKey(const ValueKey('inventory-item-save')));
      await tester.pumpAndSettle();

      final requestId = repository.createdItemCalls.single.requestId;
      expect(store.record, isNotNull);
      expect(store.record!['request_id'], requestId);
      expect(
        find.byKey(const ValueKey('inventory-item-item-1')),
        findsOneWidget,
      );
      expect(find.text('物品已添加'), findsNothing);
      expect(find.byKey(const ValueKey('inventory-pending')), findsOneWidget);
      expect(find.text('再次确认'), findsOneWidget);
      expect(find.text('已保存，但本地确认记录未清理，可再次确认。'), findsOneWidget);

      store.clearThrows = false;
      await tester.tap(find.byKey(const ValueKey('inventory-pending-retry')));
      await tester.pumpAndSettle();

      expect(repository.createdItemCalls, hasLength(2));
      expect(repository.createdItemCalls.last.requestId, requestId);
      expect(store.record, isNull);
      expect(find.byKey(const ValueKey('inventory-pending')), findsNothing);
      expect(find.text('物品已添加'), findsOneWidget);
    });

    testWidgets('不同待确认记录存储互不串用', (tester) async {
      final storeA = MemoryPendingWriteStore(
        InventoryPendingWrite.item(
          requestId: 'store-a-0004',
          itemInput: const InventoryItemInput(
            name: '牛奶',
            spec: '',
            categoryId: null,
            appearance: null,
          ),
          batchInput: const InventoryBatchInput(
            location: '冰箱',
            status: StockStatus.have,
            expiresOn: '',
          ),
        ).toRecord(),
      );
      final storeB = MemoryPendingWriteStore(
        InventoryPendingWrite.category(
          requestId: 'store-b-0005',
          categoryInput: const InventoryCategoryInput(
            name: '药品',
            parentId: null,
            kind: ItemKind.medicine,
            appearance: null,
            sortOrder: 0,
          ),
        ).toRecord(),
      );
      final repository = _FakeInventoryRepository(InventorySnapshot.empty);

      await _pumpPage(tester, repository, store: storeA);
      expect(find.textContaining('「牛奶」'), findsOneWidget);
      expect(find.textContaining('药品'), findsNothing);

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
      await _pumpPage(tester, repository, store: storeB);

      expect(find.textContaining('「药品」'), findsOneWidget);
      expect(find.textContaining('牛奶'), findsNothing);
      // 各自记录保持独立，互不清理。
      expect(storeA.record, isNotNull);
      expect(storeB.record, isNotNull);
    });

    testWidgets('窄屏大字下确认条、顶部、切换和新建表单不溢出', (tester) async {
      final store = MemoryPendingWriteStore(
        InventoryPendingWrite.item(
          requestId: 'wide-text-0006',
          itemInput: InventoryItemInput(
            name: '超长物品名称' * 30,
            spec: '',
            categoryId: null,
            appearance: null,
          ),
          batchInput: const InventoryBatchInput(
            location: '一个非常非常长的存放位置名称',
            status: StockStatus.low,
            expiresOn: '',
          ),
        ).toRecord(),
      );
      final repository = _FakeInventoryRepository(
        InventorySnapshot(
          categories: [_category(id: 'c-kitchen', name: '厨房')],
          items: const [],
        ),
      );
      await _pumpPage(
        tester,
        repository,
        size: const Size(320, 560),
        dark: true,
        store: store,
        textScale: 1.8,
      );

      expect(tester.takeException(), isNull);
      expect(find.byKey(const ValueKey('inventory-pending')), findsOneWidget);
      expect(
        find.byKey(const ValueKey('inventory-pending-detail')),
        findsOneWidget,
      );

      await tester.tap(find.byKey(const ValueKey('inventory-tab-expiry')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.tap(find.byKey(const ValueKey('inventory-tab-categories')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);

      // 新建表单：窄屏大字下可滚动，保存按钮可见且无溢出。
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
      await _pumpPage(
        tester,
        repository,
        size: const Size(320, 560),
        dark: true,
        textScale: 1.8,
      );
      await tester.tap(find.byKey(const ValueKey('inventory-add')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.ensureVisible(
        find.byKey(const ValueKey('inventory-appearance-field')),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.ensureVisible(
        find.byKey(const ValueKey('inventory-item-save')),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    });
  });
}

Future<void> _pumpPage(
  WidgetTester tester,
  _FakeInventoryRepository repository, {
  String? initialTab,
  bool modelsEnabled = true,
  Size size = const Size(420, 900),
  bool dark = false,
  PendingWriteStore? store,
  double textScale = 1.0,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        inventoryRepositoryProvider.overrideWithValue(repository),
        aiReportRepositoryProvider.overrideWithValue(_Models(modelsEnabled)),
        pendingWriteStoreProvider('inventory')
            .overrideWithValue(store ?? MemoryPendingWriteStore()),
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme(),
        darkTheme: AppTheme.darkTheme(),
        themeMode: dark ? ThemeMode.dark : ThemeMode.light,
        builder: textScale == 1.0
            ? null
            : (context, child) {
                final media = MediaQuery.of(context);
                return MediaQuery(
                  data: media.copyWith(
                    textScaler: TextScaler.linear(textScale),
                  ),
                  child: child!,
                );
              },
        home: InventoryPage(initialTab: initialTab),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

String _day(int offset) {
  return formatInventoryDate(DateTime.now().add(Duration(days: offset)));
}

InventoryCategory _category({
  required String id,
  required String name,
  String? parentId,
  ItemKind kind = ItemKind.food,
  int sortOrder = 0,
  bool archived = false,
  int version = 1,
}) {
  return InventoryCategory(
    id: id,
    name: name,
    parentId: parentId,
    kind: kind,
    appearance: null,
    sortOrder: sortOrder,
    archived: archived,
    version: version,
  );
}

StockBatch _batch({
  double? quantity,
  required String id,
  required String itemId,
  String location = '',
  StockStatus status = StockStatus.have,
  String expiresOn = '',
  int version = 1,
}) {
  return StockBatch(
    quantity: quantity,
    id: id,
    itemId: itemId,
    location: location,
    status: status,
    expiresOn: expiresOn,
    confirmedOn: '',
    version: version,
  );
}

InventoryItem _item({
  String barcode = '',
  required String id,
  required String name,
  String spec = '',
  String? categoryId,
  int version = 1,
  List<StockBatch> batches = const [],
  bool archived = false,
  bool needRestock = false,
}) {
  return InventoryItem(
    barcode: barcode,
    needRestock: needRestock,
    id: id,
    name: name,
    spec: spec,
    categoryId: categoryId,
    appearance: null,
    archived: archived,
    version: version,
    batches: batches,
    createdAt: '',
    updatedAt: '',
  );
}

class _CreateItemCall {
  const _CreateItemCall({
    required this.input,
    required this.batch,
    required this.requestId,
  });

  final InventoryItemInput input;
  final InventoryBatchInput batch;
  final String requestId;
}

class _UpdateBatchCall {
  const _UpdateBatchCall({
    required this.itemId,
    required this.batchId,
    required this.input,
    required this.version,
  });

  final String itemId;
  final String batchId;
  final InventoryBatchInput input;
  final int version;
}

class _UpdateItemCall {
  const _UpdateItemCall({
    required this.itemId,
    required this.input,
    required this.version,
  });

  final String itemId;
  final InventoryItemInput input;
  final int version;
}

class _UpdateCategoryCall {
  const _UpdateCategoryCall({
    required this.categoryId,
    required this.input,
    required this.version,
    required this.archived,
  });

  final String categoryId;
  final InventoryCategoryInput input;
  final int version;
  final bool archived;
}

class _Models extends Fake implements AIReportRepository {
  _Models(this.enabled);
  final bool enabled;
  @override
  Future<List<AIProviderSummary>> listProviders() async => [
    const AIProviderSummary(
      id: 'off',
      name: '关闭',
      providerType: '',
      baseUrl: '',
      model: '',
      enabled: false,
    ),
    AIProviderSummary(
      id: 'p',
      name: '测试',
      providerType: '',
      baseUrl: '',
      model: '模型',
      enabled: enabled,
      updatedAt: 'v',
    ),
  ];
}

class _FakeInventoryRepository implements InventoryRepository {
  InventoryRecognizeCandidate? recognition;
  final added = <InventoryBatchInput>[];
  String? recognizedText;
  @override
  Future<InventoryRecognizeCandidate> recognizeItem({
    required String providerId,
    String? text,
    String? imageDataUrl,
    String? expectedProviderUpdatedAt,
  }) async {
    recognizedText = text;
    if (providerId != 'p' ||
        expectedProviderUpdatedAt != 'v' ||
        imageDataUrl != null ||
        recognition == null) {
      throw const ApiException(message: '识别失败');
    }
    return recognition!;
  }

  _FakeInventoryRepository(this.snapshot);

  InventorySnapshot snapshot;
  int loadCalls = 0;
  int initializeCalls = 0;
  int failCreateItems = 0;
  bool rejectCreate = false;
  bool conflictUpdateItemOnce = false;
  int _sequence = 0;
  final createdItemCalls = <_CreateItemCall>[];
  final updatedItemCalls = <_UpdateItemCall>[];
  final updatedBatchCalls = <_UpdateBatchCall>[];
  final createdCategoryCalls = <InventoryCategoryInput>[];
  final updatedCategoryCalls = <_UpdateCategoryCall>[];
  final deletedCategories = <String>[];

  @override
  Future<InventorySnapshot> load() async {
    loadCalls += 1;
    return snapshot;
  }

  @override
  Future<InventorySnapshot> initialize() async {
    initializeCalls += 1;
    snapshot = InventorySnapshot(
      categories: [_category(id: 'c-kitchen', name: '厨房')],
      items: const [],
    );
    return snapshot;
  }

  @override
  Future<InventoryItem> createItem(
    InventoryItemInput input,
    InventoryBatchInput batch, {
    required String requestId,
  }) async {
    createdItemCalls.add(
      _CreateItemCall(input: input, batch: batch, requestId: requestId),
    );
    if (rejectCreate) {
      throw const ApiException(message: '权限变更', statusCode: 403);
    }
    if (failCreateItems > 0) {
      failCreateItems -= 1;
      throw const ApiException(message: '网络连接失败');
    }
    _sequence += 1;
    final id = 'item-$_sequence';
    final item = _item(
      id: id,
      name: input.name.trim(),
      needRestock: input.needRestock ?? false,
      spec: input.spec.trim(),
      categoryId: input.categoryId,
      version: 1,
      batches: [
        _batch(
          id: 'batch-$_sequence',
          itemId: id,
          location: batch.location.trim(),
          status: batch.status,
          expiresOn: batch.expiresOn,
        ),
      ],
    );
    snapshot = InventorySnapshot(
      categories: snapshot.categories,
      items: [item, ...snapshot.items],
    );
    return item;
  }

  @override
  Future<InventoryItem> updateItem(
    String id,
    InventoryItemInput input, {
    required bool archived,
    required int version,
  }) async {
    updatedItemCalls.add(
      _UpdateItemCall(itemId: id, input: input, version: version),
    );
    if (conflictUpdateItemOnce) {
      conflictUpdateItemOnce = false;
      throw const ApiException(code: 40901, statusCode: 409, message: '数据已变更');
    }
    final existing = snapshot.items.firstWhere((item) => item.id == id);
    final updated = InventoryItem(
      id: existing.id,
      name: input.name.trim(),
      spec: input.spec.trim(),
      categoryId: input.categoryId,
      appearance: input.appearance,
      archived: archived,
      version: existing.version + 1,
      needRestock: input.needRestock ?? existing.needRestock,
      batches: existing.batches,
      createdAt: existing.createdAt,
      updatedAt: existing.updatedAt,
    );
    snapshot = InventorySnapshot(
      categories: snapshot.categories,
      items: [
        for (final item in snapshot.items) item.id == id ? updated : item,
      ],
    );
    return updated;
  }

  @override
  Future<InventoryItem> addBatch(
    String itemId,
    InventoryBatchInput batch, {
    required String requestId,
  }) async {
    _sequence += 1;
    final existing = snapshot.items.firstWhere((item) => item.id == itemId);
    added.add(batch);
    final created = _batch(
      id: 'batch-$_sequence',
      itemId: itemId,
      location: batch.location.trim(),
      status: batch.status,
      expiresOn: batch.expiresOn,
    );
    final updated = InventoryItem(
      id: existing.id,
      name: existing.name,
      spec: existing.spec,
      categoryId: existing.categoryId,
      appearance: existing.appearance,
      archived: existing.archived,
      version: existing.version + 1,
      needRestock: batch.status != StockStatus.have && existing.needRestock,
      batches: [...existing.batches, created],
      createdAt: existing.createdAt,
      updatedAt: existing.updatedAt,
    );
    snapshot = InventorySnapshot(
      categories: snapshot.categories,
      items: [
        for (final item in snapshot.items) item.id == itemId ? updated : item,
      ],
    );
    return updated;
  }

  @override
  Future<InventoryItem> updateBatch(
    String itemId,
    String batchId,
    InventoryBatchInput batch, {
    required int version,
  }) async {
    updatedBatchCalls.add(
      _UpdateBatchCall(
        itemId: itemId,
        batchId: batchId,
        input: batch,
        version: version,
      ),
    );
    final existing = snapshot.items.firstWhere((item) => item.id == itemId);
    final batches = [
      for (final candidate in existing.batches)
        if (candidate.id == batchId)
          StockBatch(
            id: candidate.id,
            quantity: batch.clearQuantity
                ? null
                : batch.quantity ?? candidate.quantity,
            itemId: candidate.itemId,
            location: batch.location.trim(),
            status: batch.status,
            expiresOn: batch.expiresOn,
            confirmedOn: candidate.confirmedOn,
            version: candidate.version + 1,
          )
        else
          candidate,
    ];
    final updated = InventoryItem(
      id: existing.id,
      name: existing.name,
      spec: existing.spec,
      categoryId: existing.categoryId,
      appearance: existing.appearance,
      archived: existing.archived,
      version: existing.version + 1,
      batches: batches,
      needRestock: batch.status != StockStatus.have && existing.needRestock,
      createdAt: existing.createdAt,
      updatedAt: existing.updatedAt,
    );
    snapshot = InventorySnapshot(
      categories: snapshot.categories,
      items: [
        for (final item in snapshot.items) item.id == itemId ? updated : item,
      ],
    );
    return updated;
  }

  @override
  Future<InventoryCategory> createCategory(
    InventoryCategoryInput input, {
    required String requestId,
  }) async {
    createdCategoryCalls.add(input);
    _sequence += 1;
    final category = InventoryCategory(
      id: 'category-$_sequence',
      name: input.name.trim(),
      parentId: input.parentId,
      kind: input.kind,
      appearance: input.appearance,
      sortOrder: input.sortOrder,
      archived: false,
      version: 1,
    );
    snapshot = InventorySnapshot(
      categories: [...snapshot.categories, category],
      items: snapshot.items,
    );
    return category;
  }

  @override
  Future<InventoryCategory> updateCategory(
    String id,
    InventoryCategoryInput input, {
    required bool archived,
    required int version,
  }) async {
    updatedCategoryCalls.add(
      _UpdateCategoryCall(
        categoryId: id,
        input: input,
        version: version,
        archived: archived,
      ),
    );
    final existing = snapshot.categories.firstWhere(
      (category) => category.id == id,
    );
    final updated = InventoryCategory(
      id: existing.id,
      name: input.name.trim(),
      parentId: input.parentId,
      kind: input.kind,
      appearance: input.appearance,
      sortOrder: input.sortOrder,
      archived: archived,
      version: existing.version + 1,
    );
    snapshot = InventorySnapshot(
      categories: [
        for (final category in snapshot.categories)
          category.id == id ? updated : category,
      ],
      items: snapshot.items,
    );
    return updated;
  }

  @override
  Future<void> deleteCategory(String id, {required int version}) async {
    deletedCategories.add(id);
    snapshot = InventorySnapshot(
      categories: snapshot.categories
          .where((category) => category.id != id)
          .toList(),
      items: snapshot.items,
    );
  }
}

/// 可控失败的进程内待确认记录存储，用于覆盖读写清理异常。
///
/// 与正式实现的写保护不同，这里允许测试直接替换记录，以模拟人工修复。
class _ScriptedPendingWriteStore implements PendingWriteStore {
  _ScriptedPendingWriteStore({Map<String, dynamic>? record})
    : _record = record == null ? null : Map<String, dynamic>.from(record);

  Map<String, dynamic>? _record;

  bool readThrows = false;
  bool writeThrows = false;
  bool clearThrows = false;
  int readCalls = 0;

  Map<String, dynamic>? get record => _record;
  set record(Map<String, dynamic>? value) =>
      _record = value == null ? null : Map<String, dynamic>.from(value);

  @override
  Future<Map<String, dynamic>?> read() async {
    readCalls += 1;
    if (readThrows) {
      throw StateError('read failed');
    }
    return _record;
  }

  @override
  Future<void> write(Map<String, dynamic> record) async {
    if (writeThrows) {
      throw StateError('write failed');
    }
    _record = Map<String, dynamic>.from(record);
  }

  @override
  Future<void> clear(String requestId) async {
    if (clearThrows) {
      throw StateError('clear failed');
    }
    if (_record?['request_id'] == requestId) {
      _record = null;
    }
  }
}
