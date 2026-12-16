import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/features/inventory/data/inventory_attention.dart';
import 'package:personal_ledger/features/inventory/data/inventory_models.dart';
import 'package:personal_ledger/features/inventory/data/inventory_pending_write.dart';
import 'package:personal_ledger/features/inventory/data/inventory_repository.dart';
import 'package:personal_ledger/features/inventory/data/inventory_rules.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  test('兼容旧库存，条码优先匹配且跳过归档，支持条码搜索', () {
    final old = InventoryItem.fromJson(
      _itemJson(
        id: 'a',
        name: 'Milk',
        batches: [_batchJson(id: 'b')],
      ),
    );
    expect(old.barcode, '');
    final batch = old.batches.single;
    expect(batch.quantity, isNull);
    expect(batch.unit, '');
    expect(batch.openedOn, '');
    InventoryItem coded(bool archived) => InventoryItem.fromJson({
      ..._itemJson(
        id: archived ? 'old' : 'new',
        name: '饮料',
        batches: [
          {
            ..._batchJson(id: 'c'),
            'quantity': 2,
            'unit': '盒',
            'opened_on': '2026-12-14',
          },
        ],
      ),
      'barcode': '001',
      'archived': archived,
    });
    final active = coded(false);
    expect(active.batches.single.quantity, 2.0);
    final items = [old, coded(true), active];
    expect(
      inventoryMatchExistingItem(items, name: ' milk ', barcode: ' 001 '),
      active,
    );
    expect(
      inventoryMatchExistingItem(items, name: ' MILK ', barcode: 'missing'),
      old,
    );
    expect(inventoryMatchExistingItem(items), isNull);
    expect(inventoryBrowseItems(items: items, categories: [], query: '001'), [
      active,
    ]);
  });
  test('数量校验、开封天数与显式清空', () {
    for (final value in ['', '0.01', '1.50', '1000000']) {
      expect(validateOptionalInventoryQuantity(value), isNull);
    }
    for (final value in ['0', '-1', '1000000.01', '1.001', 'NaN', '1e2']) {
      expect(validateOptionalInventoryQuantity(value), isNotNull);
    }
    expect(inventoryQuantityLabel(null, '盒'), '');
    expect(inventoryQuantityLabel(0, '盒'), '');
    expect(inventoryQuantityLabel(2, '盒'), '2 盒');
    expect(inventoryQuantityLabel(1.5, ' L '), '1.5 L');
    for (final entry in {
      '': '',
      '2026-02-30': '',
      '2026-12-14': '今天开封',
      '2026-12-13': '已开封 1 天',
      '2026-12-15': '2026-12-15',
    }.entries) {
      expect(inventoryOpenedDaysLabel(entry.key, '2026-12-14'), entry.value);
    }
    final json = const InventoryBatchInput(
      location: '',
      status: StockStatus.none,
      expiresOn: '',
      quantity: 2,
      clearQuantity: true,
    ).toJson();
    expect(json, containsPair('quantity', null));
    expect(
      const InventoryBatchInput(
        location: '',
        status: StockStatus.have,
        expiresOn: '',
      ).toJson(),
      isNot(contains('quantity')),
    );
  });
  test('识别只发送所选模型、版本和本次输入', () async {
    final requests = <RequestOptions>[];
    final repo = InventoryRepository(
      _client(
        (_) => {
          'name': '牛奶',
          'barcode': '001',
          'quantity': 2,
          'matched_item_id': 'item',
          'warnings': ['核对'],
        },
        requests,
      ),
    );
    final result = await repo.recognizeItem(
      providerId: 'p',
      expectedProviderUpdatedAt: 'v',
      text: ' 牛奶 ',
    );
    expect(requests.single.path, '/ai/inventory/recognize');
    expect(requests.single.method, 'POST');
    expect(requests.single.data, {
      'provider_id': 'p',
      'expected_provider_updated_at': 'v',
      'text': '牛奶',
    });
    expect(result.quantity, 2.0);
    expect(result.matchedItemId, 'item');
    expect(result.warnings, ['核对']);
  });

  test('待办按到期、待买、缺货排序，排除归档和稍后，满 24 小时恢复', () async {
    SharedPreferences.setMockInitialValues({});
    final now = DateTime.utc(2026, 12, 13);
    await snoozeInventoryItem('later', now: now);
    final prefs = await SharedPreferences.getInstance();
    final keys = inventorySnoozes(
      prefs,
      now.add(const Duration(hours: 23, minutes: 59)),
    ).keys.toSet();
    expect(keys, {'later'});
    expect(
      inventorySnoozes(prefs, now.add(const Duration(hours: 24))),
      isEmpty,
    );
    InventoryItem item(
      String id, {
      String date = '',
      String status = 'have',
      bool archived = false,
    }) => InventoryItem.fromJson({
      ..._itemJson(
        id: id,
        name: id,
        batches: [_batchJson(id: id, status: status, expiresOn: date)],
      ),
      if (id == 'buy') 'need_restock': true,
      'archived': archived,
    });
    expect(item('old').needRestock, isFalse);
    final items = [
      item('low', status: 'low'),
      item('buy'),
      item('soon', date: '2026-12-20'),
      item('expired', date: '2026-12-12'),
      item('later', status: 'none'),
      item('hidden', archived: true, status: 'none'),
      item('8', date: '2026-12-21'),
      item('30', date: '2027-01-12'),
    ];
    expect(
      inventoryAttentionItems(
        items: items,
        today: '2026-12-13',
        snoozedKeys: keys,
      ).map((i) => i.id),
      ['expired', 'soon', 'buy', 'low'],
    );
    final later = inventoryExpiryRows(
      items: items,
      today: '2026-12-13',
      filter: InventoryExpiryFilter.later,
    );
    expect(later.map((r) => r.item.id), ['8', '30']);
    expect(
      later.map((r) => inventoryExpiryRowBadgeLabel(r.state)),
      everyElement('以后到期'),
    );
  });

  group('库存 API 契约', () {
    test('GET /inventory 解析分类、物品与批次版本', () async {
      final requests = <RequestOptions>[];
      final client = _client((request) {
        return {
          'categories': [_categoryJson(id: 'c-1', name: '厨房', version: 2)],
          'items': [
            _itemJson(
              id: 'i-1',
              name: '牛奶',
              categoryId: 'c-1',
              version: 3,
              batches: [
                _batchJson(
                  id: 'b-1',
                  status: 'low',
                  expiresOn: '2026-12-20',
                  version: 4,
                ),
              ],
            ),
          ],
        };
      }, requests);

      final snapshot = await InventoryRepository(client).load();

      expect(requests.single.method, 'GET');
      expect(requests.single.path, '/inventory');
      expect(snapshot.categories.single.name, '厨房');
      expect(snapshot.items.single.version, 3);
      expect(snapshot.items.single.categoryId, 'c-1');
      expect(snapshot.items.single.batches.single.status, StockStatus.low);
      expect(snapshot.items.single.batches.single.version, 4);
    });

    test('启用物品管理是 POST /inventory/initialize 且发送空对象', () async {
      final requests = <RequestOptions>[];
      final client = _client(
        (request) => {'categories': <Object>[], 'items': <Object>[]},
        requests,
      );

      final snapshot = await InventoryRepository(client).initialize();

      expect(requests.single.method, 'POST');
      expect(requests.single.path, '/inventory/initialize');
      expect(requests.single.data, <String, dynamic>{});
      expect(snapshot.items, isEmpty);
    });

    test('新增物品发送 request_id、批次字段与空分类', () async {
      final requests = <RequestOptions>[];
      final client = _client(
        (request) => _itemJson(id: 'i-9', name: '洗衣液', version: 1),
        requests,
      );
      final repository = InventoryRepository(client);

      final created = await repository.createItem(
        const InventoryItemInput(
          name: ' 洗衣液 ',
          spec: ' 1L ',
          categoryId: null,
          appearance: InventoryAppearance(
            kind: AppearanceKind.emoji,
            value: '🧴',
            color: '#2563EB',
          ),
        ),
        const InventoryBatchInput(
          location: ' 阳台 ',
          status: StockStatus.have,
          expiresOn: '',
        ),
        requestId: 'request-123',
      );

      final body = requests.single.data as Map<String, dynamic>;
      expect(requests.single.method, 'POST');
      expect(requests.single.path, '/inventory/items');
      expect(body['name'], '洗衣液');
      expect(body['spec'], '1L');
      expect(body['category_id'], isNull);
      expect(body['request_id'], 'request-123');
      expect(body['appearance'], {
        'kind': 'emoji',
        'value': '🧴',
        'color': '#2563EB',
      });
      expect(body['batch'], {
        'location': '阳台',
        'status': 'have',
        'expires_on': '',
      });
      expect(created.id, 'i-9');
    });

    test('更新物品使用 PUT 并携带原版本与归档标记', () async {
      final requests = <RequestOptions>[];
      final client = _client(
        (request) => _itemJson(id: 'i-1', name: '牛奶', version: 4),
        requests,
      );

      await InventoryRepository(client).updateItem(
        'i-1',
        const InventoryItemInput(
          name: '牛奶',
          spec: '250ml',
          categoryId: 'c-1',
          appearance: null,
        ),
        archived: false,
        version: 3,
      );

      expect(requests.single.method, 'PUT');
      expect(requests.single.path, '/inventory/items/i-1');
      final body = requests.single.data as Map<String, dynamic>;
      expect(body['version'], 3);
      expect(body['archived'], false);
      expect(body['category_id'], 'c-1');
      expect(body.containsKey('request_id'), isFalse);
    });

    test('补货与更新批次分别使用 request_id 和版本', () async {
      final requests = <RequestOptions>[];
      final client = _client(
        (request) => _itemJson(id: 'i-1', name: '牛奶', version: 6),
        requests,
      );
      final repository = InventoryRepository(client);
      const batch = InventoryBatchInput(
        location: '冰箱',
        status: StockStatus.low,
        expiresOn: '2026-12-31',
      );

      await repository.addBatch('i-1', batch, requestId: 'batch-request');
      await repository.updateBatch('i-1', 'b-1', batch, version: 5);

      expect(requests[0].method, 'POST');
      expect(requests[0].path, '/inventory/items/i-1/batches');
      expect((requests[0].data as Map)['request_id'], 'batch-request');
      expect((requests[0].data as Map)['status'], 'low');
      expect(requests[1].method, 'PUT');
      expect(requests[1].path, '/inventory/items/i-1/batches/b-1');
      expect((requests[1].data as Map)['version'], 5);
      expect((requests[1].data as Map).containsKey('request_id'), isFalse);
    });

    test('分类新增、更新与删除走真实版本契约', () async {
      final requests = <RequestOptions>[];
      final client = _client((request) {
        if (request.method == 'DELETE') {
          return null;
        }
        return _categoryJson(id: 'c-2', name: '药品', version: 2);
      }, requests);
      final repository = InventoryRepository(client);
      const input = InventoryCategoryInput(
        name: '药品',
        parentId: null,
        kind: ItemKind.medicine,
        appearance: null,
        sortOrder: 3,
      );

      await repository.createCategory(input, requestId: 'category-request');
      await repository.updateCategory('c-2', input, archived: true, version: 1);
      await repository.deleteCategory('c-2', version: 2);

      expect(requests[0].method, 'POST');
      expect(requests[0].path, '/inventory/categories');
      expect((requests[0].data as Map)['request_id'], 'category-request');
      expect((requests[0].data as Map)['kind'], 'medicine');
      expect((requests[0].data as Map)['sort_order'], 3);

      expect(requests[1].method, 'PUT');
      expect(requests[1].path, '/inventory/categories/c-2');
      expect((requests[1].data as Map)['archived'], true);
      expect((requests[1].data as Map)['version'], 1);

      expect(requests[2].method, 'DELETE');
      expect(requests[2].path, '/inventory/categories/c-2');
      expect((requests[2].data as Map)['version'], 2);
    });

    test('40901 版本冲突保留错误码供页面提示刷新', () async {
      final client = ApiClient(serverConfigService: _UnusedConfig());
      client.dio.interceptors.add(
        InterceptorsWrapper(
          onRequest: (request, handler) {
            handler.reject(
              DioException(
                requestOptions: request,
                response: Response(
                  requestOptions: request,
                  statusCode: 409,
                  data: {'code': 40901, 'message': '数据已变更'},
                ),
              ),
            );
          },
        ),
      );

      await expectLater(
        InventoryRepository(client).updateItem(
          'i-1',
          const InventoryItemInput(
            name: '牛奶',
            spec: '',
            categoryId: null,
            appearance: null,
          ),
          archived: false,
          version: 3,
        ),
        throwsA(
          isA<ApiException>()
              .having((error) => error.code, 'code', 40901)
              .having((error) => error.statusCode, 'status', 409),
        ),
      );
    });

    test('成功响应缺少 data 时抛出 FormatException', () async {
      final client = _client((request) => <String, dynamic>{}, []);

      await expectLater(
        InventoryRepository(client).load(),
        throwsA(isA<FormatException>()),
      );
    });

    test('严格解析版本、状态与分类，不猜测无效值', () {
      final item = _itemJson(id: 'i-1', name: '牛奶', version: 1);
      expect(
        () => InventoryItem.fromJson({...item, 'version': 0}),
        throwsA(isA<FormatException>()),
      );
      expect(
        () => InventoryItem.fromJson({...item, 'batches': 'bad'}),
        throwsA(isA<FormatException>()),
      );
      expect(
        () => InventoryCategory.fromJson({
          ..._categoryJson(id: 'c-1', name: '厨房', version: 1),
          'kind': 'unknown-kind',
        }),
        throwsA(isA<FormatException>()),
      );
    });
  });

  group('库存规则', () {
    test('日期只接受真实 YYYY-MM-DD', () {
      expect(parseInventoryDate('2024-02-29'), isNotNull);
      expect(parseInventoryDate('2026-02-29'), isNull);
      expect(parseInventoryDate('2026-13-01'), isNull);
      expect(parseInventoryDate('2026-1-01'), isNull);
      expect(validateOptionalInventoryDate('2026-02-30'), isNotNull);
      expect(validateOptionalInventoryDate(''), isNull);
      expect(validateOptionalInventoryDate('2026-12-31'), isNull);
    });

    test('名称、外观与排序校验', () {
      expect(validateRequiredInventoryText('  '), isNotNull);
      expect(
        validateRequiredInventoryText('a' * 201, maxLength: 200),
        isNotNull,
      );
      expect(validateInventorySortOrder('-1'), isNotNull);
      expect(validateInventorySortOrder('1000001'), isNotNull);
      expect(validateInventorySortOrder('12'), isNull);
      expect(
        validateInventoryAppearance(
          const InventoryAppearance(
            kind: AppearanceKind.emoji,
            value: '',
            color: '#123456',
          ),
        ),
        isNotNull,
      );
      expect(
        validateInventoryAppearance(
          const InventoryAppearance(
            kind: AppearanceKind.icon,
            value: 'medicine',
            color: '#12345',
          ),
        ),
        isNotNull,
      );
    });

    test('到期状态边界为 7 天并区分无效日期', () {
      expect(
        inventoryExpiryState('2026-12-13', '2026-12-13'),
        InventoryExpiryState.soon,
      );
      expect(
        inventoryExpiryState('2026-12-20', '2026-12-13'),
        InventoryExpiryState.soon,
      );
      expect(
        inventoryExpiryState('2026-12-21', '2026-12-13'),
        InventoryExpiryState.later,
      );
      expect(
        inventoryExpiryState('2026-12-12', '2026-12-13'),
        InventoryExpiryState.expired,
      );
      expect(
        inventoryExpiryState('', '2026-12-13'),
        InventoryExpiryState.undated,
      );
      expect(
        inventoryExpiryState('2026-02-30', '2026-12-13'),
        InventoryExpiryState.invalid,
      );
    });

    test('库存摘要优先展示有货再少量', () {
      final item = InventoryItem.fromJson(
        _itemJson(
          id: 'i-1',
          name: '牛奶',
          version: 1,
          batches: [
            _batchJson(id: 'b-1', status: 'none'),
            _batchJson(id: 'b-2', status: 'unknown'),
          ],
        ),
      );
      expect(inventoryStockSummary(item), StockStatus.unknown);
      final withLow = InventoryItem.fromJson(
        _itemJson(
          id: 'i-2',
          name: '牛奶',
          version: 1,
          batches: [
            _batchJson(id: 'b-1', status: 'low'),
            _batchJson(id: 'b-2', status: 'have'),
          ],
        ),
      );
      expect(inventoryStockSummary(withLow), StockStatus.have);
    });

    test('分类范围包含子分类，位置与关键词筛选不虚构库存', () {
      final categories = [
        InventoryCategory.fromJson(_categoryJson(id: 'root', name: '厨房')),
        InventoryCategory.fromJson(
          _categoryJson(id: 'child', name: '冷藏', parentId: 'root'),
        ),
      ];
      final milk = InventoryItem.fromJson(
        _itemJson(
          id: 'i-1',
          name: '牛奶',
          spec: '250ml',
          categoryId: 'child',
          version: 1,
          batches: [
            _batchJson(id: 'b-1', location: '冰箱', expiresOn: '2026-12-20'),
          ],
        ),
      );
      final soap = InventoryItem.fromJson(
        _itemJson(
          id: 'i-2',
          name: '香皂',
          categoryId: 'other',
          version: 1,
          batches: [_batchJson(id: 'b-2', location: '浴室')],
        ),
      );
      final archived = InventoryItem.fromJson({
        ..._itemJson(id: 'i-3', name: '旧毛巾', version: 1),
        'archived': true,
      });

      final scoped = inventoryBrowseItems(
        items: [milk, soap, archived],
        categories: categories,
        categoryId: 'root',
      );
      expect(scoped.map((item) => item.id), ['i-1']);

      final queried = inventoryBrowseItems(
        items: [milk, soap],
        categories: categories,
        query: '250ML',
      );
      expect(queried.map((item) => item.id), ['i-1']);

      final located = inventoryBrowseItems(
        items: [milk, soap],
        categories: categories,
        location: '浴室',
      );
      expect(located.map((item) => item.id), ['i-2']);

      expect(
        inventoryBrowseItems(
          items: [milk, soap, archived],
          categories: categories,
          includeArchived: true,
        ).map((item) => item.id),
        contains('i-3'),
      );
      expect(
        inventoryBrowseItems(
          items: [milk, soap],
          categories: categories,
          categoryId: 'missing',
        ),
        isEmpty,
      );
    });

    test('到期清单排除用完和无日期批次并按日期排序', () {
      final item = InventoryItem.fromJson(
        _itemJson(
          id: 'i-1',
          name: '牛奶',
          version: 1,
          batches: [
            _batchJson(id: 'b-3', status: 'have', expiresOn: '2026-12-18'),
            _batchJson(id: 'b-1', status: 'low', expiresOn: '2026-12-10'),
            _batchJson(id: 'b-none', status: 'none', expiresOn: '2026-12-11'),
            _batchJson(id: 'b-empty', status: 'have', expiresOn: ''),
          ],
        ),
      );
      final rows = inventoryExpiryRows(items: [item], today: '2026-12-13');
      expect(rows.map((row) => row.batch.id), ['b-1', 'b-3']);
      expect(rows.first.state, InventoryExpiryState.expired);
      expect(
        inventoryExpiryRows(
          items: [item],
          today: '2026-12-13',
          filter: InventoryExpiryFilter.soon,
        ).map((row) => row.batch.id),
        ['b-3'],
      );
    });
  });

  group('库存待确认记录', () {
    test('物品记录带顶层 request_id 并可完整还原', () {
      final pending = InventoryPendingWrite.item(
        requestId: 'req-item-1',
        itemInput: const InventoryItemInput(
          needRestock: true,
          barcode: ' 001 ',
          name: '牛奶',
          spec: ' 250ml ',
          categoryId: 'c-1',
          appearance: InventoryAppearance(
            kind: AppearanceKind.icon,
            value: 'food',
            color: '#007AFF',
          ),
        ),
        batchInput: const InventoryBatchInput(
          location: ' 冰箱 ',
          quantity: 1.5,
          unit: ' L ',
          openedOn: ' 2026-12-12 ',
          status: StockStatus.low,
          expiresOn: '2026-12-20',
        ),
      );

      final record = pending.toRecord();
      expect(record['request_id'], 'req-item-1');
      expect(record['record_version'], inventoryPendingRecordVersion);

      final restored = decodeInventoryPending(record);
      expect(restored.requestId, 'req-item-1');
      expect(restored.kind, InventoryPendingKind.item);
      expect(restored.itemInput!.barcode, '001');
      expect(restored.batchInput!.quantity, 1.5);
      expect(restored.batchInput!.unit, 'L');
      expect(restored.batchInput!.openedOn, '2026-12-12');
      expect(restored.itemInput!.name, '牛奶');
      expect(restored.itemInput!.needRestock, isTrue);
      expect(restored.itemInput!.spec, '250ml');
      expect(restored.itemInput!.appearance!.value, 'food');
      expect(restored.batchInput!.location, '冰箱');
      expect(restored.batchInput!.status, StockStatus.low);
      expect(restored.batchInput!.expiresOn, '2026-12-20');
      expect(restored.confirmed, isFalse);
    });

    test('批次与分类记录还原同一目标与内容', () {
      final batch = decodeInventoryPending(
        InventoryPendingWrite.batch(
          requestId: 'req-batch-1',
          itemId: 'i-1',
          itemName: '牛奶',
          batchInput: const InventoryBatchInput(
            location: '冰箱',
            status: StockStatus.have,
            expiresOn: '',
          ),
        ).toRecord(),
      );
      expect(batch.kind, InventoryPendingKind.batch);
      expect(batch.itemId, 'i-1');
      expect(batch.itemName, '牛奶');
      expect(batch.batchInput!.location, '冰箱');

      final category = decodeInventoryPending(
        InventoryPendingWrite.category(
          requestId: 'req-category-1',
          categoryInput: const InventoryCategoryInput(
            name: '药品',
            parentId: 'c-root',
            kind: ItemKind.medicine,
            appearance: null,
            sortOrder: 7,
          ),
        ).toRecord(),
      );
      expect(category.kind, InventoryPendingKind.category);
      expect(category.categoryInput!.name, '药品');
      expect(category.categoryInput!.parentId, 'c-root');
      expect(category.categoryInput!.kind, ItemKind.medicine);
      expect(category.categoryInput!.sortOrder, 7);
    });

    test('损坏、截断或版本不符的记录一律拒绝', () {
      final validItem = InventoryPendingWrite.item(
        requestId: 'req-1',
        itemInput: const InventoryItemInput(
          name: '牛奶',
          spec: '',
          categoryId: null,
          appearance: null,
        ),
        batchInput: const InventoryBatchInput(
          location: '',
          status: StockStatus.have,
          expiresOn: '',
        ),
      ).toRecord();

      for (final field in ['target', 'scope', 'phase', 'saved_at']) {
        expect(
          () => decodeInventoryPending({...validItem}..remove(field)),
          throwsFormatException,
        );
      }
      expect(
        () => decodeInventoryPending({...validItem}..remove('request_id')),
        throwsFormatException,
      );
      expect(
        () => decodeInventoryPending({...validItem, 'request_id': '  '}),
        throwsFormatException,
      );
      expect(
        () => decodeInventoryPending({...validItem, 'record_version': 2}),
        throwsFormatException,
      );
      expect(
        () => decodeInventoryPending({...validItem, 'kind': 'unknown'}),
        throwsFormatException,
      );
      expect(
        () => decodeInventoryPending({...validItem}..remove('item')),
        throwsFormatException,
      );
      expect(
        () => decodeInventoryPending({
          ...validItem,
          'batch': {'location': '', 'status': 'broken', 'expires_on': ''},
        }),
        throwsFormatException,
      );
      expect(
        () => decodeInventoryPending({
          ...validItem,
          'batch': {
            'location': '',
            'status': 'have',
            'expires_on': '2026-02-30',
          },
        }),
        throwsFormatException,
      );
      expect(
        () => decodeInventoryPending({
          ...validItem,
          'item': {
            'name': '牛奶',
            'spec': '',
            'category_id': null,
            'appearance': {'kind': 'icon', 'value': 'box', 'color': 'blue'},
          },
        }),
        throwsFormatException,
      );
    });

    test('确认条摘要截断长内容并保留短请求编号', () {
      final pending = InventoryPendingWrite.item(
        requestId: 'abcdef1234567890',
        itemInput: InventoryItemInput(
          name: '超长名字' * 40,
          spec: '',
          categoryId: null,
          appearance: null,
        ),
        batchInput: const InventoryBatchInput(
          location: '一个非常长的存放位置',
          status: StockStatus.low,
          expiresOn: '',
        ),
      );
      expect(pending.shortRequestId, 'abcdef12');
      expect(pending.bannerDetail.runes.length, lessThan(40));
      expect(pending.bannerDetail, contains('…'));
      expect(pending.bannerDetail, contains('少量'));
      expect(pending.copyWith(confirmed: true).bannerTitle, '已保存，本地记录待清理');
    });
  });
}

ApiClient _client(
  Object? Function(RequestOptions request) respond,
  List<RequestOptions> requests,
) {
  final client = ApiClient(serverConfigService: _UnusedConfig());
  client.dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (request, handler) {
        requests.add(request);
        handler.resolve(
          Response(
            requestOptions: request,
            statusCode: 200,
            data: {'code': 0, 'message': 'ok', 'data': respond(request)},
          ),
        );
      },
    ),
  );
  return client;
}

Map<String, dynamic> _itemJson({
  required String id,
  required String name,
  String spec = '',
  String? categoryId,
  int version = 1,
  List<Map<String, dynamic>> batches = const [],
}) {
  return {
    'id': id,
    'name': name,
    'spec': spec,
    'category_id': categoryId,
    'appearance': null,
    'archived': false,
    'version': version,
    'batches': batches,
    'created_at': '2026-12-01T00:00:00Z',
    'updated_at': '2026-12-01T00:00:00Z',
  };
}

Map<String, dynamic> _batchJson({
  required String id,
  String status = 'have',
  String location = '',
  String expiresOn = '',
  int version = 1,
}) {
  return {
    'id': id,
    'item_id': 'i-1',
    'location': location,
    'status': status,
    'expires_on': expiresOn,
    'confirmed_on': '2026-12-13',
    'version': version,
  };
}

Map<String, dynamic> _categoryJson({
  required String id,
  required String name,
  String? parentId,
  int version = 1,
}) {
  return {
    'id': id,
    'name': name,
    'parent_id': parentId,
    'kind': 'food',
    'appearance': null,
    'sort_order': 0,
    'archived': false,
    'version': version,
  };
}

class _UnusedConfig implements ServerConfigService {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
