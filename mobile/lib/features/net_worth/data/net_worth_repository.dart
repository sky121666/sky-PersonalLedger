import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/providers/core_providers.dart';
import 'asset_trend_models.dart';
import 'net_worth_models.dart';

final netWorthRepositoryProvider = Provider<NetWorthRepository>((ref) {
  return NetWorthRepository(ref.watch(ledgerApiClientProvider));
});

/// 当前扩展净值快照。来源确认后由页面失效并重新读取，不做本地乐观金额。
final netWorthSnapshotProvider = FutureProvider.autoDispose<NetWorthSnapshot>((
  ref,
) {
  return ref.watch(netWorthRepositoryProvider).current();
});

/// 账户资产/负债历史趋势，口径为账户余额日志，不是确认后净值。
final assetTrendProvider = FutureProvider.autoDispose.family<AssetTrend, int>((
  ref,
  months,
) {
  return ref.watch(netWorthRepositoryProvider).assetTrend(months: months);
});

class NetWorthRepository {
  const NetWorthRepository(this._apiClient);

  final ApiClient _apiClient;

  Future<NetWorthSnapshot> current() async {
    final snapshot = await _apiClient.get<NetWorthSnapshot>(
      '/net-worth',
      fromJsonT: NetWorthSnapshot.fromJson,
    );
    if (snapshot == null) {
      throw const NetWorthContractException();
    }
    return snapshot;
  }

  /// 追加一次确认版本。命令不接受幂等键，服务端按 expected_revision 与
  /// 来源哈希裁决重复或过期请求。
  Future<NetWorthSnapshot> decide(NetWorthDecisionRequest request) async {
    final snapshot = await _apiClient.post<NetWorthSnapshot>(
      '/net-worth/decisions',
      data: request.toJson(),
      fromJsonT: NetWorthSnapshot.fromJson,
    );
    if (snapshot == null) {
      throw const NetWorthContractException();
    }
    return snapshot;
  }

  Future<AssetTrend> assetTrend({int months = 12}) async {
    final trend = await _apiClient.get<AssetTrend>(
      '/statistics/asset-trend',
      queryParameters: {'months': months},
      fromJsonT: AssetTrend.fromJson,
    );
    if (trend == null) {
      throw const AssetTrendFormatException();
    }
    return trend;
  }
}
