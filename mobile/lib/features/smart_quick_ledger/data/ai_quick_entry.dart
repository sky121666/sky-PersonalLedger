import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show mapEquals;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../../../core/storage/pending_write_store.dart';
import '../../ai/data/ai_report_repository.dart';
import '../../transactions/application/ledger_refresh.dart';
import '../../transactions/data/transaction_models.dart';
import '../../transactions/data/transaction_repository.dart';

final aiQuickEntryProvider = Provider((ref) {
  final entry = AiQuickEntry(
    ref.watch(ledgerApiClientProvider),
    ref.watch(ledgerMutationRefreshProvider),
    ref.watch(pendingWriteStoreProvider('quick_entry')),
  );
  ref.onDispose(() => entry._disposed = true);
  return entry;
});

final _entryKey = RegExp(r'^[a-zA-Z0-9_:.\-]{1,128}$');

int? quickCents(String raw) {
  final match = RegExp(r'^(0|[1-9][0-9]{0,13})(?:\.([0-9]{1,2}))?$')
      .firstMatch(raw);
  if (match == null) return null;
  final cents =
      int.parse(match[1]!) * 100 + int.parse((match[2] ?? '').padRight(2, '0'));
  if (cents <= 0 || cents > 9007199254740991) return null;
  return cents;
}

int? quickLimit(String raw) {
  final cents = quickCents(raw);
  return cents != null && cents <= 1000000 ? cents : null;
}

bool quickDay(String day) {
  if (!RegExp(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}$').hasMatch(day) ||
      day.startsWith('0000')) {
    return false;
  }
  return DateTime.tryParse('${day}T00:00:00Z')
          ?.toIso8601String()
          .split('T')
          .first ==
      day;
}

class QuickChoices {
  QuickChoices(this.models, this.accounts, this.categories);
  final List<AIProviderSummary> models;
  final List<LedgerAccount> accounts;
  final List<LedgerCategory> categories;

  bool hasCategory(String type, String? id) =>
      id != null &&
      id.trim().isNotEmpty &&
      categories.any((c) => c.id == id && c.type == type);
  bool hasAccount(String id) =>
      id.trim().isNotEmpty && accounts.any((a) => a.id == id && !a.isArchived);
}

class QuickSuggestion {
  const QuickSuggestion(
    this.account,
    this.category,
    this.remembered,
    this.count,
  );
  final String account, category;
  final bool remembered;
  final int count;

  static QuickSuggestion? parse(Object? value) {
    if (value case {
      'source': String source,
      'account_id': String account,
      'category_id': String category,
      'count': int count,
    }) {
      if (account.trim().isEmpty || category.trim().isEmpty) return null;
      if ((source == 'remembered' && count >= 0) ||
          (source == 'history' && count >= 2)) {
        return QuickSuggestion(
          account,
          category,
          source == 'remembered',
          count,
        );
      }
    }
    return null;
  }
}

class QuickCandidate {
  QuickCandidate(Map<String, dynamic> data) : _data = Map.unmodifiable(data);
  final Map<String, dynamic> _data;
  String _field(String name) => _data[name] is String ? _data[name] : '';
  String get type => _field('type');
  String get amount => _field('amount');
  String get day => _field('transaction_date');
  String get account => _field('account_id');
  String get category => _field('category_id');
  String get remark => _field('remark');
  String get key => _field('entry_key');
  late final suggestion = QuickSuggestion.parse(_data['suggestion']);
  bool get hasMerchant =>
      remark.trim().isNotEmpty && (type == 'expense' || type == 'income');
  bool get duplicate => _data['duplicate'] != false;
  List<String> get warnings {
    final items = _data['warnings'];
    return items is List && items.every((e) => e is String)
        ? items.cast<String>()
        : const ['风险提示不完整'];
  }

  String? blocked(String selected) {
    if (duplicate) return '可能重复，请先到流水查账，已停止快捷提交';
    if (!_entryKey.hasMatch(key)) {
      return '缺少有效记账标识，请重新识别';
    }
    if (account != selected) return '识别账户不一致，请重新选择账户并识别';
    if (_data['currency'] != 'CNY') return '仅支持人民币，请核对币种';
    return null;
  }

  bool automatic(QuickChoices options, String selected, int? limit) {
    final confidence = _data['confidence'];
    final cents = quickCents(amount);
    return limit != null &&
        limit > 0 &&
        limit <= 1000000 &&
        blocked(selected) == null &&
        (_data['suggestion'] == null ||
            (hasMerchant &&
                suggestion?.account == selected &&
                suggestion?.category == category)) &&
        _data['auto_eligible'] == true &&
        confidence is num &&
        confidence >= .95 &&
        confidence <= 1 &&
        warnings.isEmpty &&
        _data['remark'] is String &&
        (type == 'income' || type == 'expense') &&
        options.hasAccount(account) &&
        options.hasCategory(type, category) &&
        quickDay(day) &&
        cents != null &&
        cents <= limit;
  }

  Map<String, dynamic> transaction(
    QuickChoices options,
    String selected, {
    String? targetAccount,
    required String type,
    required String amount,
    required String day,
    required String? category,
    required String remark,
  }) {
    final reason = blocked(selected);
    if (reason != null) throw FormatException(reason);
    if (!options.hasAccount(selected) ||
        !options.hasAccount(targetAccount ?? selected)) {
      throw const FormatException('账户不可用，请返回重新选择');
    }
    if ((type != 'income' && type != 'expense') ||
        !options.hasCategory(type, category)) {
      throw const FormatException('请选择有效的收支方向和分类');
    }
    if (!quickDay(day)) throw const FormatException('请核对交易日期');
    final cents = quickCents(amount);
    // The transaction endpoint accepts JSON numbers only.
    if (cents == null ||
        quickCents(jsonEncode(cents / 100)) != cents ||
        ((cents / 100) * 100).round() != cents) {
      throw const FormatException('请输入有效正数金额，最多两位小数');
    }
    return Map.unmodifiable({
      'type': type,
      'amount': cents / 100,
      'account_id': targetAccount ?? selected,
      'transaction_date': day,
      'category_id': category,
      'remark': remark,
      'idempotency_key': key,
    });
  }
}

// Only the wire transaction may cross a restart. Reject extra fields even on
// read so a future schema cannot accidentally be replayed by an older client.
PendingWriteRecord _transaction(Object? value) {
  if (value is! PendingWriteRecord ||
      value.length != 7 ||
      !const {'expense', 'income'}.contains(value['type']) ||
      value['remark'] is! String ||
      value['transaction_date'] is! String ||
      !quickDay(value['transaction_date']) ||
      value['idempotency_key'] is! String ||
      !_entryKey.hasMatch(value['idempotency_key'])) {
    throw const PendingWriteException();
  }
  for (final field in ['account_id', 'category_id']) {
    final id = value[field];
    if (id is! String || id.isEmpty || id.trim() != id) {
      throw const PendingWriteException();
    }
  }
  final amount = value['amount'];
  final cents = amount is num && amount.isFinite
      ? quickCents(jsonEncode(amount))
      : null;
  if (cents == null || cents != (amount * 100).round()) {
    throw const PendingWriteException();
  }
  return Map.unmodifiable(value);
}

PendingWriteRecord? _decode(PendingWriteRecord? record) {
  if (record == null) return null;
  final body = _transaction(record['body']);
  if (record.length != 3 ||
      record['version'] is! int ||
      record['version'] != 1 ||
      record['request_id'] != body['idempotency_key']) {
    throw const PendingWriteException();
  }
  return body;
}

enum QuickCleanup {
  saved('已记入账本'),
  rejected('未记入账本'),
  cancelled('未发送'),
  reviewed('已核对');

  const QuickCleanup(this.label);
  final String label;
}

class AiQuickEntry {
  AiQuickEntry(this._api, this._refresh, this._store);
  final PendingWriteStore _store;
  bool _disposed = false;
  int _revision = 0;
  QuickCleanup? _cleanup;
  QuickCleanup? get cleanup => _cleanup;
  void _check([int? revision]) {
    if (_disposed) throw const SessionChangedException();
    if (revision != null && revision != _revision) {
      throw const PendingWriteException();
    }
  }

  final ApiClient _api;
  final void Function() _refresh;
  Map<String, dynamic>? _pending;
  Map<String, dynamic>? get pending => _pending;
  Completer<void>? _sending;
  Future<void>? get inFlight => _sending?.future;

  Future<void> restore() async {
    _check();
    final revision = _revision;
    if (_sending != null) throw const PendingWriteException();
    final stored = _decode(await _store.read());
    _check(revision);
    if (_pending != null && !mapEquals(_pending, stored)) {
      throw const PendingWriteException();
    }
    _pending ??= stored;
  }

  Future<void> _requireEmpty() async {
    await restore();
    if (_pending != null || _sending != null) {
      throw const FormatException('请先核对上一笔提交结果');
    }
  }

  Future<void> _exclusive(Future<void> Function() action) async {
    _check();
    if (_sending != null) throw const FormatException('请先核对上一笔提交结果');
    _revision++;
    _sending = Completer<void>();
    try {
      await action();
    } finally {
      _sending!.complete();
      _sending = null;
    }
  }

  Future<void> _clear(PendingWriteRecord body, QuickCleanup outcome) async {
    _check();
    _cleanup = outcome;
    final stored = _decode(await _store.read());
    _check();
    if (stored != null) {
      if (!mapEquals(stored, body)) throw const PendingWriteException();
      await _store.clear(body['idempotency_key']);
      _check();
      if (await _store.read() != null) throw const PendingWriteException();
      _check();
    }
    _pending = null;
    _cleanup = null;
  }

  Future<void> finishReview(PendingWriteRecord reviewed) =>
      _exclusive(() async {
        if (!identical(reviewed, _pending)) throw const PendingWriteException();
        final outcome = _cleanup ?? QuickCleanup.reviewed;
        await _clear(reviewed, outcome);
        if (outcome == QuickCleanup.reviewed) _refresh();
      });

  Future<QuickChoices> choices() async {
    final revision = _revision;
    await _requireEmpty();
    _check(revision);
    final repo = TransactionRepository(_api);
    final models = await AIReportRepository(_api).listProviders();
    _check(revision);
    final accounts = await repo.listAccounts();
    _check(revision);
    final categories = await repo.listCategories();
    _check(revision);
    return QuickChoices(
      models
          .where(
            (m) => m.enabled && m.id.isNotEmpty && m.model.trim().isNotEmpty,
          )
          .toList(),
      accounts.where((a) => !a.isArchived && a.id.isNotEmpty).toList(),
      categories,
    );
  }

  Future<Map<String, dynamic>> _post(
    String action,
    Map<String, String> data,
  ) async {
    final revision = _revision;
    await _requireEmpty();
    _check(revision);
    final result = await _api.post<Object>(
      '/ai/quick-entry/$action',
      data: data,
      options: Options(receiveTimeout: const Duration(seconds: 60)),
    );
    _check(revision);
    if (result is! Map<String, dynamic>) {
      throw const FormatException('模型响应无效，请重试');
    }
    return result;
  }

  Future<void> setMerchant(
    QuickCandidate candidate, {
    Map<String, dynamic>? saved,
  }) async {
    final remember = saved != null;
    if (!candidate.hasMerchant ||
        (remember && saved['type'] != candidate.type) ||
        (!remember && candidate.suggestion?.remembered != true)) {
      throw const FormatException('商户信息无效');
    }
    final result = await _post('merchant', {
      'action': remember ? 'remember' : 'forget',
      'merchant': candidate.remark,
      'type': candidate.type,
      if (saved != null) ...{
        'account_id': saved['account_id'] as String,
        'category_id': saved['category_id'] as String,
      },
    });
    if (result['remembered'] != remember) {
      throw const FormatException('未能确认商户偏好');
    }
  }

  Future<bool> probe(AIProviderSummary provider, String kind) async {
    final data = await _post('probe', {
      'provider_id': provider.id,
      'kind': kind,
    });
    if (data['kind'] != kind ||
        data['model'] != provider.model ||
        data['supported'] is! bool) {
      throw const FormatException('测试结果与所选模型不符，请重新加载');
    }
    return data['supported'] == true;
  }

  Future<QuickCandidate> recognize(
    String provider,
    String account, {
    String? text,
    String? expectedProviderUpdatedAt,
    Uint8List? image,
  }) async {
    if ((text == null) == (image == null) ||
        (text != null && (text.trim().isEmpty || text.runes.length > 2048)) ||
        (image != null && (image.isEmpty || image.length > 4 * 1024 * 1024))) {
      throw const FormatException('请输入 1–2048 字或选择一张 4 MB 以内的图片');
    }
    return QuickCandidate(
      await _post('recognize', {
        'provider_id': provider,
        if (expectedProviderUpdatedAt?.isNotEmpty == true)
          'expected_provider_updated_at': expectedProviderUpdatedAt!,
        'account_id': account,
        'text': ?text,
        if (image != null)
          'image_data_url': 'data:image/png;base64,${base64Encode(image)}',
      }),
    );
  }

  Future<void> save(
    PendingWriteRecord input, {
    bool retry = false,
    bool Function()? canSend,
  }) => _exclusive(() async {
    final body = retry ? input : _transaction(input);
    if (retry
        ? !identical(body, _pending) || _cleanup != null
        : _pending != null) {
      throw const FormatException('请先核对上一笔提交结果');
    }
    final stored = _decode(await _store.read());
    _check();
    if (retry) {
      if (!mapEquals(stored, body)) throw const PendingWriteException();
    } else {
      if (stored != null) {
        _pending = stored;
        throw const FormatException('请先核对上一笔提交结果');
      }
      if (canSend?.call() == false) throw const FormatException('请手动核对');
      await _store.write({
        'version': 1,
        'request_id': body['idempotency_key'],
        'body': body,
      });
      _check();
      final verified = _decode(await _store.read());
      _check();
      if (!mapEquals(verified, body)) throw const PendingWriteException();
      _pending = body;
    }
    if (canSend?.call() == false) {
      if (!retry) await _clear(body, QuickCleanup.cancelled);
      throw const FormatException('请手动核对');
    }
    final Object? result;
    try {
      result = await _api.post<Object>('/transactions', data: body);
    } on ApiException catch (e) {
      _check();
      if (!retry && (e.statusCode == 400 || e.statusCode == 422)) {
        await _clear(body, QuickCleanup.rejected);
      }
      rethrow;
    }
    _check();
    if (result is! Map ||
        result['id'] is! String ||
        (result['id'] as String).trim().isEmpty ||
        (result.containsKey('idempotency_key') &&
            result['idempotency_key'] != body['idempotency_key']) ||
        result['account_id'] != body['account_id'] ||
        result['type'] != body['type'] ||
        result['amount'] != body['amount'] ||
        result['category_id'] != body['category_id'] ||
        result['remark'] != body['remark'] ||
        result['transaction_date'] is! String ||
        (result['transaction_date'] as String).split('T').first !=
            body['transaction_date']) {
      throw const FormatException('交易响应不完整，请查账');
    }
    _refresh();
    await _clear(body, QuickCleanup.saved);
  });
}
