import 'dart:convert';

import 'package:flutter/foundation.dart';

/// 扩展净值接口契约不匹配时抛出，界面据此提示更新服务，而不是猜测数据。
class NetWorthContractException extends FormatException {
  const NetWorthContractException([
    super.message = '扩展净值接口尚不支持当前核对契约，请更新服务后重试。',
  ]);
}

final RegExp _hashPattern = RegExp(r'^[a-f0-9]{64}$');

const String netWorthContractScope = 'current_confirmed_financial';

enum NetWorthCoverage {
  complete('complete'),
  pending('pending');

  const NetWorthCoverage(this.apiValue);

  final String apiValue;

  static NetWorthCoverage? tryParse(Object? value) {
    return switch (value) {
      'complete' => NetWorthCoverage.complete,
      'pending' => NetWorthCoverage.pending,
      _ => null,
    };
  }
}

enum NetWorthSourceType {
  lending('lending'),
  debtPlan('debt_plan'),
  reminder('reminder');

  const NetWorthSourceType(this.apiValue);

  final String apiValue;

  static NetWorthSourceType? tryParse(Object? value) {
    return switch (value) {
      'lending' => NetWorthSourceType.lending,
      'debt_plan' => NetWorthSourceType.debtPlan,
      'reminder' => NetWorthSourceType.reminder,
      _ => null,
    };
  }
}

enum NetWorthTargetType {
  account('account'),
  lending('lending'),
  debtPlan('debt_plan'),
  reminder('reminder');

  const NetWorthTargetType(this.apiValue);

  final String apiValue;

  static NetWorthTargetType? tryParse(Object? value) {
    return switch (value) {
      'account' => NetWorthTargetType.account,
      'lending' => NetWorthTargetType.lending,
      'debt_plan' => NetWorthTargetType.debtPlan,
      'reminder' => NetWorthTargetType.reminder,
      _ => null,
    };
  }
}

enum NetWorthDecisionKind {
  pending('pending'),
  include('include'),
  represented('represented');

  const NetWorthDecisionKind(this.apiValue);

  final String apiValue;

  static NetWorthDecisionKind? tryParse(Object? value) {
    return switch (value) {
      'pending' => NetWorthDecisionKind.pending,
      'include' => NetWorthDecisionKind.include,
      'represented' => NetWorthDecisionKind.represented,
      _ => null,
    };
  }
}

enum NetWorthSide {
  asset('asset'),
  liability('liability');

  const NetWorthSide(this.apiValue);

  final String apiValue;

  static NetWorthSide? tryParse(Object? value) {
    return switch (value) {
      'asset' => NetWorthSide.asset,
      'liability' => NetWorthSide.liability,
      _ => null,
    };
  }
}

/// 候选来源的方向可能是未知（''），未知方向不能独立纳入。
enum NetWorthCandidateSide {
  asset('asset'),
  liability('liability'),
  unknown('');

  const NetWorthCandidateSide(this.apiValue);

  final String apiValue;

  static NetWorthCandidateSide? tryParse(Object? value) {
    return switch (value) {
      'asset' => NetWorthCandidateSide.asset,
      'liability' => NetWorthCandidateSide.liability,
      '' => NetWorthCandidateSide.unknown,
      _ => null,
    };
  }

  NetWorthSide? get knownSide => switch (this) {
    NetWorthCandidateSide.asset => NetWorthSide.asset,
    NetWorthCandidateSide.liability => NetWorthSide.liability,
    NetWorthCandidateSide.unknown => null,
  };
}

/// 账户净值与确认后净值的口径。两者分开呈现，确认后净值不重复计入账户内
/// 已作为余额分解的计划与提醒。
@immutable
class NetWorthSnapshot {
  const NetWorthSnapshot({
    required this.asOf,
    required this.accountAssets,
    required this.accountLiabilities,
    required this.accountNetAssets,
    required this.confirmedReceivable,
    required this.confirmedPayable,
    required this.confirmedNetWorth,
    required this.extendedNetWorth,
    required this.coverage,
    required this.pendingCount,
    required this.accountComponentCount,
    required this.candidates,
    required this.representationTargets,
  });

  final String asOf;
  final double accountAssets;
  final double accountLiabilities;
  final double accountNetAssets;
  final double confirmedReceivable;
  final double confirmedPayable;
  final double confirmedNetWorth;

  /// 覆盖完整时等于确认后净值；有待核对来源时保持 null。
  final double? extendedNetWorth;
  final NetWorthCoverage coverage;
  final int pendingCount;
  final int accountComponentCount;
  final List<NetWorthCandidate> candidates;
  final List<NetWorthTarget> representationTargets;

  bool get isComplete => coverage == NetWorthCoverage.complete;

  List<NetWorthCandidate> get pendingCandidates => candidates
      .where((item) => item.decision == NetWorthDecisionKind.pending)
      .toList(growable: false);

  String get coverageSummary =>
      isComplete ? '支持范围内的来源已核对' : '$pendingCount 项待核对 · 小计不代表完整净值';

  factory NetWorthSnapshot.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const NetWorthContractException();
    }
    if (json['contract_version'] != 1 ||
        json['scope'] != netWorthContractScope) {
      throw const NetWorthContractException();
    }
    final asOf = json['as_of'];
    if (asOf is! String || asOf.isEmpty) {
      throw const NetWorthContractException();
    }
    final coverage = NetWorthCoverage.tryParse(json['coverage']);
    if (coverage == null) {
      throw const NetWorthContractException();
    }
    final pendingCount = _requireCount(json['pending_count']);
    final accountComponentCount = _requireCount(
      json['account_component_count'],
    );
    final extendedNetWorth = _optionalMoney(json['extended_net_worth']);
    if (coverage == NetWorthCoverage.pending &&
        (pendingCount < 1 || extendedNetWorth != null)) {
      throw const NetWorthContractException();
    }
    if (coverage == NetWorthCoverage.complete &&
        (pendingCount != 0 || extendedNetWorth == null)) {
      throw const NetWorthContractException();
    }
    final rawCandidates = json['candidates'];
    final rawTargets = json['representation_targets'];
    if (rawCandidates is! List || rawTargets is! List) {
      throw const NetWorthContractException();
    }
    return NetWorthSnapshot(
      asOf: asOf,
      accountAssets: _requireMoney(json['account_assets']),
      accountLiabilities: _requireMoney(json['account_liabilities']),
      accountNetAssets: _requireMoney(json['account_net_assets']),
      confirmedReceivable: _requireMoney(json['confirmed_receivable']),
      confirmedPayable: _requireMoney(json['confirmed_payable']),
      confirmedNetWorth: _requireMoney(json['confirmed_net_worth']),
      extendedNetWorth: extendedNetWorth,
      coverage: coverage,
      pendingCount: pendingCount,
      accountComponentCount: accountComponentCount,
      candidates: rawCandidates
          .map(NetWorthCandidate.fromJson)
          .toList(growable: false),
      representationTargets: rawTargets
          .map(NetWorthTarget.fromJson)
          .toList(growable: false),
    );
  }
}

@immutable
class NetWorthCandidate {
  const NetWorthCandidate({
    required this.sourceType,
    required this.sourceId,
    required this.sourceRevision,
    required this.decisionRevision,
    required this.title,
    required this.side,
    required this.amount,
    required this.deleted,
    required this.canInclude,
    required this.decision,
    this.pendingReason,
    this.representedByType,
    this.representedById,
    this.representationRevision,
  });

  final NetWorthSourceType sourceType;
  final String sourceId;
  final String sourceRevision;
  final int decisionRevision;
  final String title;
  final NetWorthCandidateSide side;

  /// 余额未知时为 null；不能用零或原始本金补齐。
  final double? amount;
  final bool deleted;
  final bool canInclude;
  final NetWorthDecisionKind decision;
  final String? pendingReason;
  final String? representedByType;
  final String? representedById;
  final String? representationRevision;

  String get key => '${sourceType.apiValue}:$sourceId';

  factory NetWorthCandidate.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const NetWorthContractException();
    }
    final sourceType = NetWorthSourceType.tryParse(json['source_type']);
    final side = NetWorthCandidateSide.tryParse(json['side']);
    final decision = NetWorthDecisionKind.tryParse(json['decision']);
    final sourceId = json['source_id'];
    final sourceRevision = json['source_revision'];
    final title = json['title'];
    if (sourceType == null ||
        side == null ||
        decision == null ||
        sourceId is! String ||
        sourceRevision is! String ||
        !_hashPattern.hasMatch(sourceRevision) ||
        title is! String ||
        json['can_include'] is! bool ||
        json['deleted'] is! bool) {
      throw const NetWorthContractException();
    }
    final pendingReason = _optionalString(json['pending_reason']);
    final representedByType = _optionalString(json['represented_by_type']);
    if (representedByType != null &&
        NetWorthTargetType.tryParse(representedByType) == null) {
      throw const NetWorthContractException();
    }
    final representedById = _optionalString(json['represented_by_id']);
    final representationRevision = _optionalString(
      json['representation_revision'],
    );
    if (representationRevision != null &&
        !_hashPattern.hasMatch(representationRevision)) {
      throw const NetWorthContractException();
    }
    return NetWorthCandidate(
      sourceType: sourceType,
      sourceId: sourceId,
      sourceRevision: sourceRevision,
      decisionRevision: _requireCount(json['decision_revision']),
      title: title,
      side: side,
      amount: _optionalMoney(json['amount']),
      deleted: json['deleted'] as bool,
      canInclude: json['can_include'] as bool,
      decision: decision,
      pendingReason: pendingReason,
      representedByType: representedByType,
      representedById: representedById,
      representationRevision: representationRevision,
    );
  }
}

@immutable
class NetWorthTarget {
  const NetWorthTarget({
    required this.sourceType,
    required this.sourceId,
    required this.title,
    required this.side,
    required this.amount,
    required this.revision,
  });

  final NetWorthTargetType sourceType;
  final String sourceId;
  final String title;
  final NetWorthSide side;
  final double amount;
  final String revision;

  String get key => '${sourceType.apiValue}:$sourceId';

  factory NetWorthTarget.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const NetWorthContractException();
    }
    final sourceType = NetWorthTargetType.tryParse(json['source_type']);
    final side = NetWorthSide.tryParse(json['side']);
    final sourceId = json['source_id'];
    final title = json['title'];
    final revision = json['revision'];
    if (sourceType == null ||
        side == null ||
        sourceId is! String ||
        title is! String ||
        revision is! String ||
        !_hashPattern.hasMatch(revision)) {
      throw const NetWorthContractException();
    }
    final amount = _requireMoney(json['amount']);
    if (amount < 0) {
      throw const NetWorthContractException();
    }
    return NetWorthTarget(
      sourceType: sourceType,
      sourceId: sourceId,
      title: title,
      side: side,
      amount: amount,
      revision: revision,
    );
  }
}

/// 一次确认请求。命令不接受幂等键，重复提交同一版本由 expected_revision
/// 与服务端来源版本共同裁决；本请求保留原来源哈希与版本，不自行补零。
@immutable
class NetWorthDecisionRequest {
  const NetWorthDecisionRequest({
    required this.sourceType,
    required this.sourceId,
    required this.sourceRevision,
    required this.expectedRevision,
    required this.decision,
    this.representedByType,
    this.representedById,
    this.representedByRevision,
  });

  final NetWorthSourceType sourceType;
  final String sourceId;
  final String sourceRevision;
  final int expectedRevision;
  final NetWorthDecisionKind decision;
  final NetWorthTargetType? representedByType;
  final String? representedById;
  final String? representedByRevision;

  bool get isValid {
    if (sourceId.isEmpty || sourceId.length > 36) return false;
    if (!_hashPattern.hasMatch(sourceRevision)) return false;
    if (expectedRevision < 0) return false;
    switch (decision) {
      case NetWorthDecisionKind.pending:
      case NetWorthDecisionKind.include:
        return representedByType == null &&
            representedById == null &&
            representedByRevision == null;
      case NetWorthDecisionKind.represented:
        final id = representedById;
        final revision = representedByRevision;
        return representedByType != null &&
            id != null &&
            id.isNotEmpty &&
            id.length <= 36 &&
            revision != null &&
            _hashPattern.hasMatch(revision);
    }
  }

  Map<String, dynamic> toJson() {
    return {
      'source_type': sourceType.apiValue,
      'source_id': sourceId,
      'source_revision': sourceRevision,
      'expected_revision': expectedRevision,
      'decision': decision.apiValue,
      if (decision == NetWorthDecisionKind.represented) ...{
        'represented_by_type': representedByType?.apiValue,
        'represented_by_id': representedById,
        'represented_by_revision': representedByRevision,
      },
    };
  }

  factory NetWorthDecisionRequest.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const NetWorthContractException('净值确认记录格式不正确');
    }
    final sourceType = NetWorthSourceType.tryParse(json['source_type']);
    final decision = NetWorthDecisionKind.tryParse(json['decision']);
    final sourceId = json['source_id'];
    final sourceRevision = json['source_revision'];
    final expectedRevision = json['expected_revision'];
    if (sourceType == null ||
        decision == null ||
        sourceId is! String ||
        sourceRevision is! String ||
        expectedRevision is! int) {
      throw const NetWorthContractException('净值确认记录格式不正确');
    }
    final representedByType = _optionalString(json['represented_by_type']);
    final request = NetWorthDecisionRequest(
      sourceType: sourceType,
      sourceId: sourceId,
      sourceRevision: sourceRevision,
      expectedRevision: expectedRevision,
      decision: decision,
      representedByType: representedByType == null
          ? null
          : NetWorthTargetType.tryParse(representedByType),
      representedById: _optionalString(json['represented_by_id']),
      representedByRevision: _optionalString(json['represented_by_revision']),
    );
    if (!request.isValid) {
      throw const NetWorthContractException('净值确认记录格式不正确');
    }
    return request;
  }

  @override
  bool operator ==(Object other) {
    return other is NetWorthDecisionRequest &&
        other.sourceType == sourceType &&
        other.sourceId == sourceId &&
        other.sourceRevision == sourceRevision &&
        other.expectedRevision == expectedRevision &&
        other.decision == decision &&
        other.representedByType == representedByType &&
        other.representedById == representedById &&
        other.representedByRevision == representedByRevision;
  }

  @override
  int get hashCode => Object.hash(
    sourceType,
    sourceId,
    sourceRevision,
    expectedRevision,
    decision,
    representedByType,
    representedById,
    representedByRevision,
  );
}

/// 原确认请求在当前快照中对应的来源与代表记录。
@immutable
class NetWorthDecisionEvidence {
  const NetWorthDecisionEvidence({required this.source, required this.target});

  final NetWorthCandidate? source;
  final NetWorthTarget? target;

  /// 只比较与确认有效性相关的状态，避免时间戳等无关字段造成误判。
  String get fingerprint => jsonEncode([
    if (source == null)
      null
    else ...[
      source!.sourceRevision,
      source!.decisionRevision,
      source!.decision.apiValue,
      source!.representedByType,
      source!.representedById,
    ],
    if (target == null) null else target!.revision,
  ]);
}

NetWorthDecisionEvidence netWorthDecisionEvidence(
  NetWorthDecisionRequest payload,
  NetWorthSnapshot snapshot,
) {
  NetWorthCandidate? source;
  for (final item in snapshot.candidates) {
    if (item.sourceType == payload.sourceType &&
        item.sourceId == payload.sourceId) {
      source = item;
      break;
    }
  }
  NetWorthTarget? target;
  if (payload.decision == NetWorthDecisionKind.represented) {
    for (final item in snapshot.representationTargets) {
      if (item.sourceType == payload.representedByType &&
          item.sourceId == payload.representedById) {
        target = item;
        break;
      }
    }
  }
  return NetWorthDecisionEvidence(source: source, target: target);
}

/// 原请求是否已被当前来源状态取代；空字符串表示仍可继续重试同一确认。
String netWorthObsoleteReason(
  NetWorthDecisionRequest payload,
  NetWorthSnapshot snapshot,
) {
  final evidence = netWorthDecisionEvidence(payload, snapshot);
  final source = evidence.source;
  if (source == null || source.pendingReason == 'source_unavailable') {
    return '原来源已不可用';
  }
  if (source.sourceRevision != payload.sourceRevision) {
    return '原来源的余额或状态已经变化';
  }
  if (payload.decision == NetWorthDecisionKind.represented &&
      evidence.target?.revision != payload.representedByRevision) {
    return '原代表记录已经变化或不可用';
  }
  if (source.decisionRevision != payload.expectedRevision &&
      source.decisionRevision != payload.expectedRevision + 1) {
    return '当前确认版本已超出原请求';
  }
  if (source.decisionRevision == payload.expectedRevision + 1 &&
      (source.decision != payload.decision ||
          source.representedByType != payload.representedByType?.apiValue ||
          source.representedById != payload.representedById)) {
    return '当前确认内容与原请求不同';
  }
  return '';
}

String netWorthSourceLabel(NetWorthSourceType type) => switch (type) {
  NetWorthSourceType.lending => '借贷',
  NetWorthSourceType.debtPlan => '独立计划',
  NetWorthSourceType.reminder => '独立提醒',
};

String netWorthTargetLabel(NetWorthTargetType type) => switch (type) {
  NetWorthTargetType.account => '账户',
  NetWorthTargetType.lending => '借贷',
  NetWorthTargetType.debtPlan => '计划',
  NetWorthTargetType.reminder => '提醒',
};

String netWorthDecisionLabel(NetWorthDecisionKind decision) =>
    switch (decision) {
      NetWorthDecisionKind.pending => '待核对',
      NetWorthDecisionKind.include => '已独立纳入',
      NetWorthDecisionKind.represented => '已由其他记录表达',
    };

String netWorthSideLabel(NetWorthCandidateSide side) => switch (side) {
  NetWorthCandidateSide.asset => '应收',
  NetWorthCandidateSide.liability => '应付',
  NetWorthCandidateSide.unknown => '方向未知',
};

String netWorthPendingReasonLabel(String? reason) => switch (reason) {
  'unknown_balance' => '余额未明确，不能独立纳入',
  'deleted_legacy' => '已删除但仍有余额，须核对真实债权债务',
  'source_changed' => '来源已变化，原确认已失效',
  'representation_changed' => '代表记录或其确认已变化',
  'linked_account_unavailable' => '关联账户不可用，暂不能独立纳入',
  'source_unavailable' => '原确认来源已缺失，金额保持未知',
  _ => '尚未确认是否真实且未重复表达的债权债务',
};

double _requireMoney(Object? value) {
  if (value is num && value.isFinite) {
    return value.toDouble();
  }
  throw const NetWorthContractException();
}

double? _optionalMoney(Object? value) {
  if (value == null) return null;
  return _requireMoney(value);
}

int _requireCount(Object? value) {
  if (value is int && value >= 0) return value;
  if (value is num &&
      value.isFinite &&
      value >= 0 &&
      value == value.roundToDouble()) {
    return value.toInt();
  }
  throw const NetWorthContractException();
}

String? _optionalString(Object? value) {
  if (value == null) return null;
  if (value is String) return value;
  throw const NetWorthContractException();
}
