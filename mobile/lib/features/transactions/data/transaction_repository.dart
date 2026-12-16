import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import 'transaction_models.dart';

final transactionRepositoryProvider = Provider<TransactionRepository>((ref) {
  return TransactionRepository(ref.watch(ledgerApiClientProvider));
});

class TransactionRepository {
  const TransactionRepository(this._apiClient);

  final ApiClient _apiClient;

  /// 获取交易分页列表。
  Future<TransactionListResult> list(TransactionListQuery query) async {
    final data = await _apiClient.get<TransactionListResult>(
      '/transactions',
      queryParameters: query.toQueryParameters(),
      fromJsonT: (json) => TransactionListResult.fromJson(
        json as Map<String, dynamic>? ?? const {},
      ),
    );
    if (data == null) {
      return const TransactionListResult(
        list: [],
        total: 0,
        page: 1,
        pageSize: 20,
      );
    }
    return data.copyWith(
      // 服务端默认已排除系统种子；客户端仅在未显式要求时做兜底过滤。
      list: query.includeSystem
          ? data.list
          : data.list.where((item) => !item.isSystemSeed).toList(),
    );
  }

  /// 获取交易详情。
  Future<TransactionItem> getById(String id) async {
    final data = await _apiClient.get<TransactionItem>(
      '/transactions/$id',
      fromJsonT: (json) =>
          TransactionItem.fromJson(json as Map<String, dynamic>? ?? const {}),
    );
    if (data == null) {
      throw const FormatException('交易详情响应为空');
    }
    return data;
  }

  /// 创建交易。
  Future<TransactionItem> create(TransactionFormData formData) async {
    final data = await _apiClient.post<TransactionItem>(
      '/transactions',
      data: formData.toJson(),
      fromJsonT: (json) =>
          TransactionItem.fromJson(json as Map<String, dynamic>? ?? const {}),
    );
    if (data == null) {
      throw const FormatException('创建交易响应为空');
    }
    return data;
  }

  /// 更新交易。
  Future<TransactionItem> update(
    String id,
    TransactionFormData formData,
  ) async {
    _requireRevision(formData.expectedRevision);
    final data = await _apiClient.put<TransactionItem>(
      '/transactions/$id',
      data: formData.toJson(),
      fromJsonT: (json) =>
          TransactionItem.fromJson(json as Map<String, dynamic>? ?? const {}),
    );
    if (data == null) {
      throw const FormatException('更新交易响应为空');
    }
    return data;
  }

  /// 仅更新交易附件元数据，不触发余额重算或账户流水。
  Future<TransactionItem> updateAttachments(
    String id,
    String images, {
    required String expectedRevision,
  }) async {
    _requireRevision(expectedRevision);
    final data = await _apiClient.patch<TransactionItem>(
      '/transactions/$id/attachments',
      data: {'images': images, 'expected_revision': expectedRevision},
      fromJsonT: (json) =>
          TransactionItem.fromJson(json as Map<String, dynamic>? ?? const {}),
    );
    if (data == null) {
      throw const FormatException('更新交易附件响应为空');
    }
    return data;
  }

  void _requireRevision(String? revision) {
    if (revision == null || revision.trim().isEmpty) {
      throw const ApiException(message: '缺少交易版本，请重新读取交易', code: 42801);
    }
  }

  /// 删除交易。
  Future<void> delete(String id, {String? expectedRevision}) async {
    _requireDeleteRevision(expectedRevision);
    await _apiClient.delete<void>(
      '/transactions/$id',
      data: {'expected_revision': expectedRevision},
    );
  }

  /// 批量删除交易。
  Future<void> batchDelete(
    List<String> ids, {
    Map<String, String>? expectedRevisions,
  }) async {
    if (ids.isEmpty) {
      return;
    }
    for (final id in ids) {
      _requireDeleteRevision(expectedRevisions?[id]);
    }
    if (ids.toSet().length != ids.length ||
        expectedRevisions!.length != ids.length) {
      throw const ApiException(message: '删除确认与所选交易不匹配，请重新选择并核对', code: 40000);
    }
    await _apiClient.post<void>(
      '/transactions/batch-delete',
      data: {'ids': ids, 'expected_revisions': expectedRevisions},
    );
  }

  void _requireDeleteRevision(String? revision) {
    if (revision == null || revision.trim().isEmpty) {
      throw const ApiException(
        message: '缺少删除确认版本，请重新读取交易并核对后确认；旧客户端请升级',
        code: 42801,
      );
    }
  }

  /// 获取账户列表。
  Future<List<LedgerAccount>> listAccounts() async {
    final data = await _apiClient.get<List<LedgerAccount>>(
      '/accounts',
      queryParameters: const {'include_archived': 'false'},
      fromJsonT: (json) {
        final map = json as Map<String, dynamic>? ?? const {};
        final list = map['list'];
        if (list is! List) {
          return const <LedgerAccount>[];
        }
        return list
            .whereType<Map<String, dynamic>>()
            .map(LedgerAccount.fromJson)
            .toList();
      },
    );
    return data ?? const [];
  }

  /// 获取分类列表。
  Future<List<LedgerCategory>> listCategories({String? type}) async {
    final data = await _apiClient.get<List<LedgerCategory>>(
      '/categories',
      queryParameters: type == null ? null : {'type': type},
      fromJsonT: (json) {
        final map = json as Map<String, dynamic>? ?? const {};
        final list = map['list'];
        if (list is! List) {
          return const <LedgerCategory>[];
        }
        return list
            .whereType<Map<String, dynamic>>()
            .map(LedgerCategory.fromJson)
            .toList();
      },
    );
    return data ?? const [];
  }

  /// 获取标签列表。
  Future<List<LedgerTag>> listTags() async {
    final data = await _apiClient.get<List<LedgerTag>>(
      '/tags',
      fromJsonT: (json) {
        if (json is! List) {
          return const <LedgerTag>[];
        }
        return json
            .whereType<Map<String, dynamic>>()
            .map(LedgerTag.fromJson)
            .toList();
      },
    );
    return data ?? const [];
  }
}
