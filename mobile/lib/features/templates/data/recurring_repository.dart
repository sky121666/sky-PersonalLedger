import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import 'recurring_attempts.dart';
import '../../../core/providers/core_providers.dart';
import '../../transactions/application/ledger_refresh.dart';

final recurringRepositoryProvider = Provider((ref) {
  final repo = RecurringRepository(
    ref.watch(ledgerApiClientProvider),
    ref.watch(ledgerMutationRefreshProvider),
  );
  ref.onDispose(() => repo._attempts.disposed = true);
  return repo;
});

const frequencies = {
  'daily': '每天',
  'weekly': '每周',
  'monthly': '每月',
  'yearly': '每年',
};

enum RecurringAction {
  confirm('确认入账'),
  skip('跳过本期'),
  pause('暂停'),
  resume('恢复');

  const RecurringAction(this.label);
  final String label;
  bool get advances => this == confirm || this == skip;
}

double? recurringAmount(String raw) {
  final value = raw.trim();
  final match = RegExp(r'^(\d+)(?:\.(\d{1,2}))?$').firstMatch(value);
  if (match == null) return null;
  final cents = int.tryParse(match[1]! + (match[2] ?? '').padRight(2, '0'));
  if (cents == null || cents <= 0 || cents > 9007199254740991) return null;
  final amount = double.parse(value);
  if ((amount * 100).round() != cents ||
      int.tryParse(amount.toStringAsFixed(2).replaceAll('.', '')) != cents) {
    return null;
  }
  return amount;
}

String _date(Object? value) {
  if (value is String &&
      RegExp(r'^\d{4}-\d\d-\d\d$').hasMatch(value) &&
      !value.startsWith('0000') &&
      DateTime.tryParse('${value}T00:00:00Z')
              ?.toIso8601String()
              .startsWith(value) ==
          true) {
    return value;
  }
  throw const FormatException('账单日期无效');
}

class RecurringRule {
  RecurringRule._(Map json)
    : id = json['id'] as String,
      name = json['name'] as String,
      type = json['type'] as String,
      accountId = json['account_id'] as String,
      categoryId = json['category_id'] as String?,
      amount = (json['amount'] as num).toDouble(),
      remark = json['remark'] as String? ?? '',
      start = _date(json['start_date']),
      next = _date(json['next_date']),
      frequency = json['frequency'] as String,
      revision = json['revision'] as String,
      due = json['due'] as bool,
      active = json['is_active'] as bool;
  final String id,
      name,
      type,
      accountId,
      remark,
      start,
      next,
      frequency,
      revision;
  final String? categoryId;
  final double amount;
  final bool due, active;
  factory RecurringRule.parse(Object? json) {
    const invalid = FormatException('周期账单无效');
    if (json is! Map) throw invalid;
    try {
      final r = RecurringRule._(json);
      if ([
            r.id,
            r.name,
            r.accountId,
            r.revision,
          ].any((s) => s.trim().isEmpty) ||
          !['income', 'expense'].contains(r.type) ||
          !frequencies.containsKey(r.frequency) ||
          recurringAmount(json['amount'].toString()) == null ||
          r.next.compareTo(r.start) < 0 ||
          (r.due && !r.active)) {
        throw invalid;
      }
      return r;
    } on TypeError {
      throw invalid;
    }
  }
}

typedef RecurringList = ({String today, List<RecurringRule> rules});
RecurringList parseRecurringList(Object? json) {
  if (json is! Map || json['list'] is! List) throw const FormatException();
  final today = _date(json['today']);
  final rules = (json['list'] as List).map(RecurringRule.parse).toList();
  final ids = <String>{};
  for (final r in rules) {
    if (!ids.add(r.id) || (r.due && r.next.compareTo(today) > 0)) {
      throw const FormatException();
    }
  }
  int rank(RecurringRule r) => r.due
      ? 0
      : r.active
      ? 1
      : 2;
  rules.sort(
    (a, b) => rank(a) == rank(b)
        ? a.next.compareTo(b.next)
        : rank(a).compareTo(rank(b)),
  );
  return (today: today, rules: rules);
}

class RecurringRepository {
  RecurringRepository(
    this._api,
    this._refresh, {
    FlutterSecureStorage storage = const FlutterSecureStorage(),
  }) : _attempts = RecurringAttempts(_api, storage);
  final ApiClient _api;
  final void Function() _refresh;
  final RecurringAttempts _attempts;

  Future<RecurringList> list() async =>
      await _api.get<RecurringList>(
        '/recurring',
        fromJsonT: parseRecurringList,
      ) ??
      (throw const FormatException());

  Future<void> create(Map<String, Object> input) async {
    final draft = {
      ...input,
      'name': (input['name'] as String).trim(),
      'remark': (input['remark'] as String?)?.trim() ?? '',
      'amount': (input['amount'] as num).toDouble(),
    };
    if (draft['category_id'] == '') draft.remove('category_id');
    final RecurringAttempt attempt;
    try {
      attempt = await _attempts.reserve(draft);
    } on SessionChangedException {
      rethrow;
    } catch (_) {
      throw const RecurringStorageException();
    }
    _attempts.check();
    final RecurringRule? r;
    try {
      r = await _api.post<RecurringRule>(
        '/recurring',
        data: {...draft, 'request_id': attempt.id},
        fromJsonT: RecurringRule.parse,
      );
    } on ApiException catch (error) {
      _attempts.check();
      final status = error.statusCode ?? 0;
      if (status >= 400 &&
          status < 500 &&
          !{408, 429}.contains(status) &&
          !{40903, 40913}.contains(error.code)) {
        await _attempts.clear(attempt);
      }
      rethrow;
    }
    _attempts.check();
    if (r == null ||
        r.type != draft['type'] ||
        r.accountId != draft['account_id'] ||
        r.categoryId != draft['category_id'] ||
        r.name != draft['name'] ||
        r.remark != (draft['remark'] ?? '') ||
        r.amount != draft['amount'] ||
        r.start != draft['start_date'] ||
        r.frequency != draft['frequency']) {
      throw const FormatException();
    }
    await _attempts.clear(attempt);
  }

  Future<void> act(RecurringRule rule, RecurringAction action) async {
    if (rule.active == (action == RecurringAction.resume) ||
        (action.advances && !rule.due)) {
      throw const FormatException();
    }
    try {
      final r = await _api.post<RecurringRule>(
        '/recurring/${Uri.encodeComponent(rule.id)}/act',
        data: {'action': action.name, 'expected_revision': rule.revision},
        fromJsonT: RecurringRule.parse,
      );
      if (r == null ||
          r.id != rule.id ||
          r.revision == rule.revision ||
          (action.advances
              ? r.next.compareTo(rule.next) <= 0
              : r.active == rule.active)) {
        throw const FormatException();
      }
    } finally {
      // The transaction may have committed even when the response was lost.
      if (action == RecurringAction.confirm) _refresh();
    }
  }
}
