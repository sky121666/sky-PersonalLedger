import 'package:personal_ledger/features/net_worth/data/asset_trend_models.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_models.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_repository.dart';

const String testHashA =
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const String testHashB =
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

NetWorthSnapshot buildNetWorthSnapshot({
  double accountAssets = 700,
  double accountLiabilities = 0,
  double confirmedReceivable = 0,
  double confirmedPayable = 0,
  NetWorthCoverage coverage = NetWorthCoverage.complete,
  int? pendingCount,
  int accountComponentCount = 2,
  List<NetWorthCandidate> candidates = const [],
  List<NetWorthTarget> representationTargets = const [],
  String asOf = '2026-11-04T08:00:00Z',
}) {
  final accountNetAssets = accountAssets - accountLiabilities;
  final confirmedNetWorth =
      accountNetAssets + confirmedReceivable - confirmedPayable;
  final resolvedPendingCount =
      pendingCount ?? (coverage == NetWorthCoverage.pending ? 1 : 0);
  return NetWorthSnapshot(
    asOf: asOf,
    accountAssets: accountAssets,
    accountLiabilities: accountLiabilities,
    accountNetAssets: accountNetAssets,
    confirmedReceivable: confirmedReceivable,
    confirmedPayable: confirmedPayable,
    confirmedNetWorth: confirmedNetWorth,
    extendedNetWorth: coverage == NetWorthCoverage.complete
        ? confirmedNetWorth
        : null,
    coverage: coverage,
    pendingCount: resolvedPendingCount,
    accountComponentCount: accountComponentCount,
    candidates: candidates,
    representationTargets: representationTargets,
  );
}

NetWorthCandidate buildCandidate({
  NetWorthSourceType sourceType = NetWorthSourceType.lending,
  String sourceId = 'loan-1',
  String sourceRevision = testHashA,
  int decisionRevision = 0,
  String title = '张三借款',
  NetWorthCandidateSide side = NetWorthCandidateSide.asset,
  double? amount = 300,
  bool deleted = false,
  bool canInclude = true,
  NetWorthDecisionKind decision = NetWorthDecisionKind.pending,
  String? pendingReason = 'unconfirmed',
  String? representedByType,
  String? representedById,
}) {
  return NetWorthCandidate(
    sourceType: sourceType,
    sourceId: sourceId,
    sourceRevision: sourceRevision,
    decisionRevision: decisionRevision,
    title: title,
    side: side,
    amount: amount,
    deleted: deleted,
    canInclude: canInclude,
    decision: decision,
    pendingReason: pendingReason,
    representedByType: representedByType,
    representedById: representedById,
  );
}

NetWorthTarget buildTarget({
  NetWorthTargetType sourceType = NetWorthTargetType.account,
  String sourceId = 'account-1',
  String title = '工资卡',
  NetWorthSide side = NetWorthSide.asset,
  double amount = 700,
  String revision = testHashB,
}) {
  return NetWorthTarget(
    sourceType: sourceType,
    sourceId: sourceId,
    title: title,
    side: side,
    amount: amount,
    revision: revision,
  );
}

AssetTrend buildAssetTrend({int months = 3, double scale = 100}) {
  final items = <AssetTrendItem>[
    for (var index = 0; index < months; index++)
      AssetTrendItem(
        month: '2026-${(index + 9).toString().padLeft(2, '0')}',
        totalAssets: 1000 + index * scale,
        totalDebts: 400 - index * 10,
        netWorth: 600 + index * (scale + 10),
        monthIncome: 2000,
        monthExpense: 1500,
      ),
  ];
  return AssetTrend(
    items: items,
    currentAssets: items.isEmpty ? 0 : items.last.totalAssets,
    currentDebts: items.isEmpty ? 0 : items.last.totalDebts,
    currentNetWorth: items.isEmpty ? 0 : items.last.netWorth,
  );
}

class FakeNetWorthRepository implements NetWorthRepository {
  FakeNetWorthRepository({
    NetWorthSnapshot? snapshot,
    this.decideResult,
    this.trend,
    List<Object>? currentErrors,
    this.decideError,
    this.trendError,
  }) : snapshot = snapshot ?? buildNetWorthSnapshot(),
       currentErrors = currentErrors ?? [];

  NetWorthSnapshot snapshot;
  NetWorthSnapshot? decideResult;
  AssetTrend? trend;
  final List<Object> currentErrors;
  Object? decideError;
  Object? trendError;

  int currentCalls = 0;
  int decideCalls = 0;
  int trendCalls = 0;
  int lastTrendMonths = 0;
  final List<NetWorthDecisionRequest> decisions = [];

  @override
  Future<NetWorthSnapshot> current() async {
    currentCalls += 1;
    if (currentErrors.isNotEmpty) {
      throw currentErrors.removeAt(0);
    }
    return snapshot;
  }

  @override
  Future<NetWorthSnapshot> decide(NetWorthDecisionRequest request) async {
    decideCalls += 1;
    decisions.add(request);
    if (decideError != null) {
      throw decideError!;
    }
    return decideResult ?? snapshot;
  }

  @override
  Future<AssetTrend> assetTrend({int months = 12}) async {
    trendCalls += 1;
    lastTrendMonths = months;
    if (trendError != null) {
      throw trendError!;
    }
    return trend ?? buildAssetTrend();
  }
}
