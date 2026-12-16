import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/net_worth/data/asset_trend_models.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_models.dart';

import 'net_worth_test_support.dart';

void main() {
  group('NetWorthSnapshot 契约校验', () {
    test('解析完整快照并保留账户净值与确认后净值两个口径', () {
      final snapshot = NetWorthSnapshot.fromJson(
        _snapshotJson(
          coverage: 'complete',
          extendedNetWorth: 1000,
          pendingCount: 0,
        ),
      );

      expect(snapshot.isComplete, isTrue);
      expect(snapshot.accountNetAssets, 700);
      expect(snapshot.confirmedNetWorth, 1000);
      expect(snapshot.extendedNetWorth, 1000);
      expect(snapshot.accountComponentCount, 2);
      expect(snapshot.candidates.single.title, '张三借款');
      expect(snapshot.representationTargets.single.revision, testHashB);
    });

    test('待核对覆盖要求扩展净值为空且至少一项待核对', () {
      final snapshot = NetWorthSnapshot.fromJson(
        _snapshotJson(
          coverage: 'pending',
          extendedNetWorth: null,
          pendingCount: 2,
        ),
      );

      expect(snapshot.isComplete, isFalse);
      expect(snapshot.extendedNetWorth, isNull);
      expect(snapshot.pendingCandidates, hasLength(1));
      expect(snapshot.coverageSummary, contains('2 项待核对'));
    });

    test('待核对覆盖却返回扩展净值时拒绝猜测', () {
      expect(
        () => NetWorthSnapshot.fromJson(
          _snapshotJson(
            coverage: 'pending',
            extendedNetWorth: 1000,
            pendingCount: 1,
          ),
        ),
        throwsA(isA<NetWorthContractException>()),
      );
    });

    test('完整覆盖但仍有待核对项时拒绝', () {
      expect(
        () => NetWorthSnapshot.fromJson(
          _snapshotJson(
            coverage: 'complete',
            extendedNetWorth: 1000,
            pendingCount: 1,
          ),
        ),
        throwsA(isA<NetWorthContractException>()),
      );
    });

    test('来源哈希不是 64 位小写十六进制时拒绝', () {
      final json = _snapshotJson(
        coverage: 'complete',
        extendedNetWorth: 1000,
        pendingCount: 0,
      );
      (json['candidates'] as List).first['source_revision'] = 'A' * 64;

      expect(
        () => NetWorthSnapshot.fromJson(json),
        throwsA(isA<NetWorthContractException>()),
      );
    });

    test('金额不是有限数字时拒绝', () {
      final json = _snapshotJson(
        coverage: 'complete',
        extendedNetWorth: 1000,
        pendingCount: 0,
      );
      json['account_assets'] = '700';

      expect(
        () => NetWorthSnapshot.fromJson(json),
        throwsA(isA<NetWorthContractException>()),
      );
    });
  });

  group('确认请求', () {
    test('独立纳入请求只包含来源版本与期望版本', () {
      final request = NetWorthDecisionRequest(
        sourceType: NetWorthSourceType.lending,
        sourceId: 'loan-1',
        sourceRevision: testHashA,
        expectedRevision: 3,
        decision: NetWorthDecisionKind.include,
      );

      expect(request.isValid, isTrue);
      expect(request.toJson(), {
        'source_type': 'lending',
        'source_id': 'loan-1',
        'source_revision': testHashA,
        'expected_revision': 3,
        'decision': 'include',
      });
      expect(NetWorthDecisionRequest.fromJson(request.toJson()), request);
    });

    test('代表关系必须带齐目标类型、ID 与目标哈希', () {
      final valid = NetWorthDecisionRequest(
        sourceType: NetWorthSourceType.reminder,
        sourceId: 'reminder-1',
        sourceRevision: testHashA,
        expectedRevision: 0,
        decision: NetWorthDecisionKind.represented,
        representedByType: NetWorthTargetType.account,
        representedById: 'account-1',
        representedByRevision: testHashB,
      );
      expect(valid.isValid, isTrue);
      expect(valid.toJson()['represented_by_revision'], testHashB);

      final missingTarget = NetWorthDecisionRequest(
        sourceType: NetWorthSourceType.reminder,
        sourceId: 'reminder-1',
        sourceRevision: testHashA,
        expectedRevision: 0,
        decision: NetWorthDecisionKind.represented,
      );
      expect(missingTarget.isValid, isFalse);
    });

    test('独立纳入带代表字段时无效', () {
      final request = NetWorthDecisionRequest(
        sourceType: NetWorthSourceType.lending,
        sourceId: 'loan-1',
        sourceRevision: testHashA,
        expectedRevision: 0,
        decision: NetWorthDecisionKind.include,
        representedByType: NetWorthTargetType.account,
        representedById: 'account-1',
        representedByRevision: testHashB,
      );

      expect(request.isValid, isFalse);
    });
  });

  group('原确认是否已被取代', () {
    final payload = NetWorthDecisionRequest(
      sourceType: NetWorthSourceType.lending,
      sourceId: 'loan-1',
      sourceRevision: testHashA,
      expectedRevision: 0,
      decision: NetWorthDecisionKind.include,
    );

    test('来源哈希变化时要求重新核对', () {
      final snapshot = buildNetWorthSnapshot(
        coverage: NetWorthCoverage.pending,
        candidates: [
          buildCandidate(
            sourceRevision: testHashB,
            pendingReason: 'source_changed',
          ),
        ],
      );

      expect(netWorthObsoleteReason(payload, snapshot), contains('余额或状态'));
    });

    test('同一版本已生效时原请求不可再归档', () {
      final snapshot = buildNetWorthSnapshot(
        coverage: NetWorthCoverage.pending,
        candidates: [
          buildCandidate(
            decisionRevision: 1,
            decision: NetWorthDecisionKind.include,
          ),
        ],
      );

      expect(netWorthObsoleteReason(payload, snapshot), isEmpty);
    });

    test('同一来源被确认成其他内容时视为被取代', () {
      final snapshot = buildNetWorthSnapshot(
        coverage: NetWorthCoverage.pending,
        candidates: [
          buildCandidate(
            decisionRevision: 1,
            decision: NetWorthDecisionKind.pending,
          ),
        ],
      );

      expect(netWorthObsoleteReason(payload, snapshot), contains('内容'));
    });

    test('来源缺失时保持未知金额并标记不可用', () {
      final snapshot = buildNetWorthSnapshot(
        coverage: NetWorthCoverage.pending,
        candidates: [
          buildCandidate(
            amount: null,
            canInclude: false,
            pendingReason: 'source_unavailable',
          ),
        ],
      );

      expect(netWorthObsoleteReason(payload, snapshot), contains('不可用'));
      expect(netWorthPendingReasonLabel('source_unavailable'), contains('缺失'));
    });

    test('证据指纹只比较确认相关状态', () {
      final first = buildNetWorthSnapshot(
        asOf: '2026-11-04T08:00:00Z',
        coverage: NetWorthCoverage.pending,
        candidates: [buildCandidate()],
      );
      final second = buildNetWorthSnapshot(
        asOf: '2026-11-05T09:00:00Z',
        coverage: NetWorthCoverage.pending,
        candidates: [buildCandidate()],
      );

      expect(
        netWorthDecisionEvidence(payload, first).fingerprint,
        netWorthDecisionEvidence(payload, second).fingerprint,
      );
    });
  });

  group('资产趋势解析', () {
    test('解析月份与当前汇总', () {
      final trend = AssetTrend.fromJson(
        jsonDecode(
          jsonEncode({
            'items': [
              {
                'month': '2026-10',
                'total_assets': 1200,
                'total_debts': 300,
                'net_worth': 900,
                'month_income': 2000,
                'month_expense': 1500,
              },
            ],
            'current_assets': 1200,
            'current_debts': 300,
            'current_net_worth': 900,
          }),
        ) as Map<String, dynamic>,
      );

      expect(trend.items.single.month, '2026-10');
      expect(trend.items.single.shortLabel, '10月');
      expect(trend.currentNetWorth, 900);
    });

    test('趋势金额非法时拒绝渲染', () {
      expect(
        () => AssetTrend.fromJson({
          'items': <Object>[],
          'current_assets': 1,
          'current_debts': 0,
          'current_net_worth': double.nan,
        }),
        throwsA(isA<AssetTrendFormatException>()),
      );
    });
  });
}

Map<String, dynamic> _snapshotJson({
  required String coverage,
  required double? extendedNetWorth,
  required int pendingCount,
}) {
  return {
    'contract_version': 1,
    'scope': 'current_confirmed_financial',
    'as_of': '2026-11-04T08:00:00Z',
    'account_assets': 700,
    'account_liabilities': 0,
    'account_net_assets': 700,
    'confirmed_receivable': 300,
    'confirmed_payable': 0,
    'confirmed_net_worth': 1000,
    'extended_net_worth': extendedNetWorth,
    'coverage': coverage,
    'pending_count': pendingCount,
    'account_component_count': 2,
    'candidates': [
      {
        'source_type': 'lending',
        'source_id': 'loan-1',
        'source_revision': testHashA,
        'decision_revision': 0,
        'title': '张三借款',
        'side': 'asset',
        'amount': 300,
        'deleted': false,
        'can_include': true,
        'decision': 'pending',
        'pending_reason': 'unconfirmed',
      },
    ],
    'representation_targets': [
      {
        'source_type': 'account',
        'source_id': 'account-1',
        'title': '工资卡',
        'side': 'asset',
        'amount': 700,
        'revision': testHashB,
      },
    ],
  };
}
