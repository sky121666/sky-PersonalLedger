import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/network/idempotency_key.dart';
import '../../../core/storage/pending_write_store.dart';
import 'account.dart';

bool validAdjustmentAccountId(String id) =>
    id != '.' && id != '..' && RegExp(r'^[a-zA-Z0-9_.-]{1,128}$').hasMatch(id);

bool validAdjustmentReason(String value) =>
    value.isNotEmpty &&
    value == value.trim() &&
    value.runes.length <= 500 &&
    !value.contains('\x00');

bool canAdjustBalance(Account account) =>
    validAdjustmentAccountId(account.id) &&
    !account.isArchived &&
    account.debtTrackingMode == 'legacy' &&
    const {
      'cash',
      'bank_card',
      'alipay',
      'wechat',
      'savings',
      'investment',
      'fund',
      'stock',
      'crypto',
      'prepaid',
      'qq_pay',
      'jd_pay',
      'apple_pay',
      'other',
    }.contains(account.type);

String adjustmentText(int cents) {
  final digits = cents.abs().toString().padLeft(3, '0');
  return '${cents < 0 ? '-' : ''}${digits.substring(0, digits.length - 2)}.${digits.substring(digits.length - 2)}';
}

int? adjustmentCents(String input) {
  final match = RegExp(r'^(-?)(\d+)(?:\.(\d{1,2}))?$').firstMatch(input.trim());
  if (match == null) return null;
  final whole = int.tryParse(match[2]!);
  if (whole == null || whole > 90071992547409) return null;
  final cents =
      (whole * 100 + int.parse((match[3] ?? '').padRight(2, '0'))) *
      (match[1] == '-' ? -1 : 1);
  if (cents.abs() > 9007199254740991 ||
      ((cents / 100) * 100).round() != cents ||
      (cents / 100).toStringAsFixed(2) != adjustmentText(cents)) {
    return null;
  }
  return cents;
}

class AccountAdjustment {
  AccountAdjustment({
    required this.accountId,
    required this.before,
    required this.after,
    required this.reason,
  }) : requestId = newIdempotencyKey();
  AccountAdjustment._(
    this.accountId,
    this.before,
    this.after,
    this.reason,
    this.requestId,
  );

  PendingWriteRecord encode(int attempt) => {
    'version': 1,
    'account_id': accountId,
    'before_cents': before,
    'after_cents': after,
    'reason': reason,
    'request_id': requestId,
    'attempt': attempt,
  };

  factory AccountAdjustment.decode(PendingWriteRecord data, String accountId) {
    final before = data['before_cents'], after = data['after_cents'];
    final reason = data['reason'],
        id = data['request_id'],
        attempt = data['attempt'];
    if (data.length != 7 ||
        data['version'] is! int ||
        data['version'] != 1 ||
        !validAdjustmentAccountId(accountId) ||
        data['account_id'] != accountId ||
        attempt is! int ||
        attempt < 1 ||
        attempt > 9007199254740991 ||
        id is! String ||
        !RegExp(
          r'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$',
        ).hasMatch(id) ||
        reason is! String ||
        !validAdjustmentReason(reason) ||
        before is! int ||
        after is! int ||
        before == after ||
        [
          before,
          after,
          after - before,
        ].any((c) => adjustmentCents(adjustmentText(c)) != c)) {
      throw const PendingWriteException();
    }
    return AccountAdjustment._(accountId, before, after, reason, id);
  }

  final String accountId, reason, requestId;
  final int before, after;

  Future<void> send(ApiClient client) async {
    final result = await client.post<bool>(
      '/accounts/${Uri.encodeComponent(accountId)}/adjustments',
      data: {
        'expected_balance': before / 100,
        'actual_balance': after / 100,
        'reason': reason,
        'request_id': requestId,
      },
      fromJsonT: (json) =>
          json is Map &&
          json['account_id'] == accountId &&
          json['log_id'] is String &&
          (json['log_id'] as String).trim().isNotEmpty &&
          json['balance_before'] == before / 100 &&
          json['balance_after'] == after / 100 &&
          json['difference'] == (after - before) / 100,
    );
    if (result != true) throw const ApiException(message: '校准响应不完整');
  }
}
