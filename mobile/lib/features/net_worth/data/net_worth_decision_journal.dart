import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/network/idempotency_key.dart';
import 'net_worth_models.dart';

/// 本地待确认记录的读取、写入或归档失败。消息直接面向用户，不含底层细节。
class NetWorthJournalException implements Exception {
  const NetWorthJournalException(this.message);

  final String message;

  @override
  String toString() => message;
}

/// 待确认记录的持久化接口，测试可注入内存实现。
abstract class NetWorthDecisionStore {
  Future<String?> read(String key);

  Future<void> write(String key, String value);

  Future<void> remove(String key);
}

class SharedPreferencesNetWorthDecisionStore implements NetWorthDecisionStore {
  const SharedPreferencesNetWorthDecisionStore();

  Future<SharedPreferences> get _preferences => SharedPreferences.getInstance();

  @override
  Future<String?> read(String key) async {
    final preferences = await _preferences;
    return preferences.getString(key);
  }

  @override
  Future<void> write(String key, String value) async {
    final preferences = await _preferences;
    if (!await preferences.setString(key, value)) {
      throw const NetWorthJournalException('无法保存待确认记录。');
    }
  }

  @override
  Future<void> remove(String key) async {
    final preferences = await _preferences;
    if (!await preferences.remove(key)) {
      throw const NetWorthJournalException('无法清除待确认记录。');
    }
  }
}

/// 只保留在本次运行内的存储实现，用于无法使用平台存储的场景与测试。
class MemoryNetWorthDecisionStore implements NetWorthDecisionStore {
  final Map<String, String> values = {};

  @override
  Future<String?> read(String key) async => values[key];

  @override
  Future<void> write(String key, String value) async {
    values[key] = value;
  }

  @override
  Future<void> remove(String key) async {
    values.remove(key);
  }
}

/// 服务端明确拒绝过原版本的状态；用于区分“结果未知”和“确定未生效”。
class NetWorthRejection {
  const NetWorthRejection({required this.attempt, required this.status});

  final int attempt;
  final int status;

  Map<String, dynamic> toJson() => {'attempt': attempt, 'status': status};

  @override
  bool operator ==(Object other) {
    return other is NetWorthRejection &&
        other.attempt == attempt &&
        other.status == status;
  }

  @override
  int get hashCode => Object.hash(attempt, status);
}

/// 尚未得到确定结果的确认请求。关闭页面或重新加载都不会丢弃它。
class PendingNetWorthDecision {
  const PendingNetWorthDecision({
    required this.owner,
    required this.nonce,
    required this.attempt,
    required this.payload,
    this.rejected,
  });

  static const int version = 1;

  final String owner;
  final String nonce;
  final int attempt;
  final NetWorthDecisionRequest payload;
  final NetWorthRejection? rejected;

  PendingNetWorthDecision copyWith({
    int? attempt,
    NetWorthRejection? rejected,
    bool clearRejected = false,
  }) {
    return PendingNetWorthDecision(
      owner: owner,
      nonce: nonce,
      attempt: attempt ?? this.attempt,
      payload: payload,
      rejected: clearRejected ? null : rejected ?? this.rejected,
    );
  }

  Map<String, dynamic> toJson() => {
    'version': version,
    'owner': owner,
    'nonce': nonce,
    'attempt': attempt,
    'payload': payload.toJson(),
    if (rejected != null) 'rejected': rejected!.toJson(),
  };

  /// 记录损坏时抛出 [NetWorthJournalException]，而不是静默丢弃原请求。
  factory PendingNetWorthDecision.fromJson(
    Object? json, {
    required String owner,
  }) {
    if (json is! Map<String, dynamic>) {
      throw const NetWorthJournalException(_corruptMessage);
    }
    final nonce = json['nonce'];
    final attempt = json['attempt'];
    final rejected = json['rejected'];
    if (json['version'] != version ||
        json['owner'] != owner ||
        nonce is! String ||
        nonce.isEmpty ||
        attempt is! int ||
        attempt < 1) {
      throw const NetWorthJournalException(_corruptMessage);
    }
    NetWorthDecisionRequest payload;
    try {
      payload = NetWorthDecisionRequest.fromJson(json['payload']);
    } on FormatException {
      throw const NetWorthJournalException(_corruptMessage);
    }
    NetWorthRejection? rejection;
    if (rejected != null) {
      if (rejected is! Map<String, dynamic>) {
        throw const NetWorthJournalException(_corruptMessage);
      }
      final rejectedAttempt = rejected['attempt'];
      final status = rejected['status'];
      if (rejectedAttempt != attempt || (status != 404 && status != 409)) {
        throw const NetWorthJournalException(_corruptMessage);
      }
      rejection = NetWorthRejection(attempt: attempt, status: status as int);
    }
    return PendingNetWorthDecision(
      owner: owner,
      nonce: nonce,
      attempt: attempt,
      payload: payload,
      rejected: rejection,
    );
  }

  static const String _corruptMessage = '无法读取净值待确认记录；原记录未删除，当前不能生成新的确认。';
}

/// 净值确认日志。命令没有幂等键，未得到确定结果的请求必须保留原来源、
/// 版本与内容，只有确认服务端已拒绝原版本后才允许按新来源重新核对。
class NetWorthDecisionJournal {
  NetWorthDecisionJournal({required this._owner, required this._store});

  /// 内存实现，供嵌入场景与测试使用；不跨进程保留。
  factory NetWorthDecisionJournal.memory({required String owner}) {
    return NetWorthDecisionJournal(
      owner: owner,
      store: MemoryNetWorthDecisionStore(),
    );
  }

  static const String _corruptMessage = '无法读取净值待确认记录；原记录未删除，当前不能生成新的确认。';

  final String _owner;
  final NetWorthDecisionStore _store;

  String get storageKey =>
      'personal-ledger:net-worth-decision:v1:${Uri.encodeComponent(_owner)}';

  String get _archivePrefix =>
      'personal-ledger:net-worth-reconciled:v1:${Uri.encodeComponent(_owner)}';

  Future<PendingNetWorthDecision?> read() async {
    final raw = await _readRaw();
    if (raw == null) return null;
    try {
      return PendingNetWorthDecision.fromJson(jsonDecode(raw), owner: _owner);
    } on NetWorthJournalException {
      rethrow;
    } on FormatException {
      throw const NetWorthJournalException(_corruptMessage);
    }
  }

  Future<PendingNetWorthDecision> claim([
    NetWorthDecisionRequest? payload,
  ]) async {
    final current = await read();
    if (payload != null && current != null) {
      throw const NetWorthJournalException('还有未确认的净值操作，请先核对原请求。');
    }
    if (current == null && (payload == null || !payload.isValid)) {
      throw const NetWorthJournalException('确认内容或来源版本无效，尚未发送。');
    }
    final next = current != null
        ? current.copyWith(attempt: current.attempt + 1, clearRejected: true)
        : PendingNetWorthDecision(
            owner: _owner,
            nonce: newIdempotencyKey(),
            attempt: 1,
            payload: payload!,
          );
    try {
      await _store.write(storageKey, jsonEncode(next.toJson()));
    } on NetWorthJournalException {
      rethrow;
    } catch (_) {
      throw const NetWorthJournalException('无法保存净值确认记录，尚未发送。');
    }
    return next;
  }

  Future<bool> clear(PendingNetWorthDecision record) async {
    final current = await read();
    if (current == null ||
        current.nonce != record.nonce ||
        current.attempt != record.attempt) {
      return false;
    }
    try {
      await _store.remove(storageKey);
    } on NetWorthJournalException {
      rethrow;
    } catch (_) {
      throw const NetWorthJournalException('无法清除本地待确认记录，原记录仍保留。');
    }
    return true;
  }

  Future<void> rejectObsolete(
    PendingNetWorthDecision record,
    int status,
  ) async {
    final current = await read();
    if (current == null ||
        current.nonce != record.nonce ||
        current.attempt != record.attempt) {
      return;
    }
    final next = current.copyWith(
      rejected: NetWorthRejection(attempt: record.attempt, status: status),
    );
    try {
      await _store.write(storageKey, jsonEncode(next.toJson()));
    } on NetWorthJournalException {
      rethrow;
    } catch (_) {
      throw const NetWorthJournalException('无法保存待确认状态，原记录仍保留。');
    }
  }

  /// 保留无法继续提交的原请求，并结束本次待确认。历史结果仍标记为未知。
  Future<void> archiveObsolete(
    PendingNetWorthDecision record,
    NetWorthSnapshot snapshot,
  ) async {
    final current = await read();
    if (current == null ||
        current.nonce != record.nonce ||
        current.attempt != record.attempt) {
      throw const NetWorthJournalException('另一操作已更新原确认，请重新核对。');
    }
    if (current.rejected == null) {
      throw const NetWorthJournalException('请先重试同一确认，核验服务端已拒绝原版本；原记录仍保留。');
    }
    final reason = netWorthObsoleteReason(current.payload, snapshot);
    if (reason.isEmpty) {
      throw const NetWorthJournalException('原请求仍可确认，请继续重试同一确认。');
    }
    final archiveKey = '$_archivePrefix:${current.nonce}:${current.attempt}';
    try {
      await _store.write(
        archiveKey,
        jsonEncode({
          'version': 1,
          'owner': _owner,
          'record': current.toJson(),
          'historicalOutcome': 'unknown',
          'reason': reason,
          'reviewedAt': snapshot.asOf,
          'evidence': netWorthDecisionEvidence(
            current.payload,
            snapshot,
          ).fingerprint,
        }),
      );
      await _store.remove(storageKey);
    } on NetWorthJournalException {
      rethrow;
    } catch (_) {
      throw const NetWorthJournalException('无法保存原确认记录，待确认状态仍保留。');
    }
  }

  Future<String?> _readRaw() async {
    try {
      return await _store.read(storageKey);
    } on NetWorthJournalException {
      rethrow;
    } catch (_) {
      throw const NetWorthJournalException(_corruptMessage);
    }
  }
}
