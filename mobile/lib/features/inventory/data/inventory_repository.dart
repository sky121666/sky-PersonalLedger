import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/providers/core_providers.dart';
import 'inventory_models.dart';

class InventoryRepository {
  const InventoryRepository(this._apiClient);

  final ApiClient _apiClient;

  Future<InventoryRecognizeCandidate> recognizeItem({
    required String providerId,
    String? text,
    String? imageDataUrl,
    String? expectedProviderUpdatedAt,
  }) async {
    final data = await _apiClient.post<InventoryRecognizeCandidate>(
      '/ai/inventory/recognize',
      data: {
        'provider_id': providerId,
        if (text != null) 'text': text.trim(),
        'image_data_url': ?imageDataUrl,
        if (expectedProviderUpdatedAt != null &&
            expectedProviderUpdatedAt.isNotEmpty)
          'expected_provider_updated_at': expectedProviderUpdatedAt,
      },
      options: Options(receiveTimeout: const Duration(seconds: 60)),
      fromJsonT: InventoryRecognizeCandidate.fromJson,
    );
    return _expect(data, '物品识别响应为空');
  }

  Future<InventorySnapshot> load() async {
    final data = await _apiClient.get<InventorySnapshot>(
      '/inventory',
      fromJsonT: InventorySnapshot.fromJson,
    );
    return _expect(data, '读取物品响应为空');
  }

  Future<InventorySnapshot> initialize() async {
    final data = await _apiClient.post<InventorySnapshot>(
      '/inventory/initialize',
      data: const <String, dynamic>{},
      fromJsonT: InventorySnapshot.fromJson,
    );
    return _expect(data, '启用物品管理响应为空');
  }

  Future<InventoryItem> createItem(
    InventoryItemInput input,
    InventoryBatchInput batch, {
    required String requestId,
  }) async {
    final data = await _apiClient.post<InventoryItem>(
      '/inventory/items',
      data: {
        ...input.toJson(),
        'batch': batch.toJson(),
        'request_id': requestId,
      },
      fromJsonT: InventoryItem.fromJson,
    );
    return _expect(data, '添加物品响应为空');
  }

  Future<InventoryItem> updateItem(
    String id,
    InventoryItemInput input, {
    required bool archived,
    required int version,
  }) async {
    final data = await _apiClient.put<InventoryItem>(
      '/inventory/items/$id',
      data: {...input.toJson(), 'archived': archived, 'version': version},
      fromJsonT: InventoryItem.fromJson,
    );
    return _expect(data, '保存物品响应为空');
  }

  Future<InventoryItem> addBatch(
    String itemId,
    InventoryBatchInput batch, {
    required String requestId,
  }) async {
    final data = await _apiClient.post<InventoryItem>(
      '/inventory/items/$itemId/batches',
      data: {...batch.toJson(), 'request_id': requestId},
      fromJsonT: InventoryItem.fromJson,
    );
    return _expect(data, '补货响应为空');
  }

  Future<InventoryItem> updateBatch(
    String itemId,
    String batchId,
    InventoryBatchInput batch, {
    required int version,
  }) async {
    final data = await _apiClient.put<InventoryItem>(
      '/inventory/items/$itemId/batches/$batchId',
      data: {...batch.toJson(), 'version': version},
      fromJsonT: InventoryItem.fromJson,
    );
    return _expect(data, '更新库存响应为空');
  }

  Future<InventoryCategory> createCategory(
    InventoryCategoryInput input, {
    required String requestId,
  }) async {
    final data = await _apiClient.post<InventoryCategory>(
      '/inventory/categories',
      data: {...input.toJson(), 'request_id': requestId},
      fromJsonT: InventoryCategory.fromJson,
    );
    return _expect(data, '添加分类响应为空');
  }

  Future<InventoryCategory> updateCategory(
    String id,
    InventoryCategoryInput input, {
    required bool archived,
    required int version,
  }) async {
    final data = await _apiClient.put<InventoryCategory>(
      '/inventory/categories/$id',
      data: {...input.toJson(), 'archived': archived, 'version': version},
      fromJsonT: InventoryCategory.fromJson,
    );
    return _expect(data, '保存分类响应为空');
  }

  Future<void> deleteCategory(String id, {required int version}) async {
    await _apiClient.delete<void>(
      '/inventory/categories/$id',
      data: {'version': version},
    );
  }
}

T _expect<T>(T? value, String message) {
  if (value == null) {
    throw FormatException(message);
  }
  return value;
}

final inventoryRepositoryProvider = Provider<InventoryRepository>((ref) {
  return InventoryRepository(ref.watch(ledgerApiClientProvider));
});
