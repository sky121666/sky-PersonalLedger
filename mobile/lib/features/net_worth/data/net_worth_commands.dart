import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../../profile/data/profile_repository.dart';
import 'net_worth_decision_journal.dart';
import 'net_worth_models.dart';
import 'net_worth_repository.dart';

/// 只使用已核实的账本地址和当前账号。无法识别归属时不创建共享记录。
final netWorthDecisionJournalProvider = FutureProvider<NetWorthDecisionJournal>(
  (ref) async {
    final client = ref.watch(ledgerApiClientProvider);
    final profile = await ProfileRepository(client).getProfile();
    final baseUrl = client.dio.options.baseUrl.trim().replaceFirst(
      RegExp(r'/+$'),
      '',
    );
    if (profile.id <= 0 || baseUrl.isEmpty) {
      throw const NetWorthJournalException('无法确认当前账本或账号，请重新读取。');
    }
    return NetWorthDecisionJournal(
      owner: '$baseUrl#${profile.id}',
      store: const SharedPreferencesNetWorthDecisionStore(),
    );
  },
);

/// 发送一次确认并处理“确定失败”与“结果未知”的差别。
///
/// - 首次请求收到确定拒绝（4xx，且非 408/429）时清除本地记录；
/// - 408/429、网络错误、5xx 或会话切换保留原请求，等待重试；
/// - 404/409 标记服务端已拒绝原版本，保留记录以便核对；
/// - 成功但本地清除失败时保留记录并报错，不展示虚假成功。
Future<NetWorthSnapshot> executeNetWorthConfirmation({
  required NetWorthRepository repository,
  required NetWorthDecisionJournal journal,
  NetWorthDecisionRequest? payload,
}) async {
  final record = await journal.claim(payload);
  NetWorthSnapshot result;
  try {
    result = await repository.decide(record.payload);
  } on ApiException catch (error) {
    final status = error.statusCode;
    if (record.attempt == 1 &&
        status != null &&
        status >= 400 &&
        status < 500 &&
        status != 408 &&
        status != 429) {
      await _bestEffort(() => journal.clear(record));
    } else if (status != null && (status == 404 || status == 409)) {
      final rejectedStatus = status;
      await _bestEffort(() => journal.rejectObsolete(record, rejectedStatus));
    }
    rethrow;
  }
  if (!await journal.clear(record)) {
    throw const NetWorthJournalException('待确认记录已被其他操作更新，请重新核对后再确认。');
  }
  return result;
}

/// 原请求已被当前来源取代时，核对最新快照后归档原记录；不发送新确认。
Future<NetWorthSnapshot> reconcileNetWorthConfirmation({
  required NetWorthRepository repository,
  required NetWorthDecisionJournal journal,
  required NetWorthSnapshot reviewed,
  required PendingNetWorthDecision reviewedRecord,
}) async {
  final record = await journal.read();
  if (record == null ||
      record.owner != reviewedRecord.owner ||
      record.nonce != reviewedRecord.nonce ||
      record.attempt != reviewedRecord.attempt ||
      record.payload != reviewedRecord.payload) {
    throw const NetWorthJournalException('原确认记录已变化，请重新打开后核对。');
  }
  final current = await repository.current();
  if (netWorthDecisionEvidence(record.payload, current).fingerprint !=
      netWorthDecisionEvidence(record.payload, reviewed).fingerprint) {
    throw const NetWorthJournalException('最新来源再次变化，请重新加载并核对。');
  }
  await journal.archiveObsolete(record, current);
  return current;
}

/// 把确认失败翻译成用户可执行的中文提示，不吞掉“结果未知”。
String netWorthDecisionErrorMessage(Object error) {
  if (error is NetWorthJournalException) return error.message;
  if (error is SessionChangedException) {
    return '账本会话已变更，请重新打开净值页面。';
  }
  if (error is ApiException) {
    if (error.statusCode == 409 || error.code == 40900) {
      return '来源余额或确认关系已变化，请重新加载后核对。';
    }
    if (error.statusCode == 404) {
      return '净值来源已不存在，请刷新后核对。';
    }
    if (error.statusCode == 400) {
      return '无法确认：余额须明确，重复关系须指向同一方向的账户或已确认纳入项。';
    }
    return error.message;
  }
  if (error is FormatException) return error.message;
  return '确认未完成，请查看当前结果后重试。';
}

Future<void> _bestEffort(Future<void> Function() action) async {
  try {
    await action();
  } on NetWorthJournalException {
    // 保留原记录即可；重试同一确认仍然可用，不覆盖原始错误。
  }
}
