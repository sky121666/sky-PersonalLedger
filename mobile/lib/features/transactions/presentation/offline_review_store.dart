import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../../../core/storage/ledger_revision.dart';
import '../application/ledger_refresh.dart';
import '../data/transaction_draft_store.dart';
import '../data/transaction_models.dart';
import '../data/transaction_repository.dart';

final offlineReviewProvider = Provider<OfflineReviewStore>((ref) {
  final store = OfflineReviewStore(
    ref.watch(ledgerApiClientProvider),
    ref.watch(transactionRepositoryProvider),
    ref.watch(ledgerMutationRefreshProvider),
  );
  ref.onDispose(store.dispose);
  return store;
});

String _digest(Object value) =>
    sha256.convert(utf8.encode(jsonEncode(value))).toString();

// Order is meaningful. Only compare canonical references; keep the wire value for PUT.
List<String> _references(String raw) {
  final text = raw.trim();
  if (text.isEmpty || text == 'null') return const [];
  final values = text.startsWith('[')
      ? (jsonDecode(text) as List).cast<String>()
      : text.split(',');
  return values.map((v) {
    final path = v.trim().replaceFirst(RegExp(r'^/uploads/'), '');
    if (path.isEmpty ||
        path.contains(r'\') ||
        path.contains('://') ||
        path.split('/').any((s) => s.isEmpty || s == '.' || s == '..')) {
      throw const FormatException();
    }
    return path;
  }).toList();
}

bool reviewable(TransactionItem item) =>
    item.type != TransactionType.transfer &&
    !item.isSystemSeed &&
    !item.isManagedTransaction &&
    item.toAccountId == null &&
    item.coreSnapshot['debt_operation_id'] == null &&
    item.coreSnapshot['recurring_id'] == null &&
    item.spendingPolicyVersion == 0 &&
    RegExp(r'^[a-zA-Z0-9_-]{1,64}$').hasMatch(item.id);

typedef ReviewEdit = ({String amount, String remark});

class ReviewDeclined implements Exception {
  const ReviewDeclined(this.reason);
  final String reason;
}

class ReviewRow {
  ReviewRow._(this.original, this.edit, this.uncertain, [this.declined]);
  final String? declined;
  final TransactionItem original;
  final ReviewEdit? edit;
  final bool uncertain;

  ReviewEdit get before =>
      (amount: original.amount.toStringAsFixed(2), remark: original.remark);
  ReviewEdit get local => edit ?? before;

  ReviewRow change(ReviewEdit value, {bool pending = false}) {
    if (!validLedgerAmount(value.amount) ||
        value.remark.trimLeft().startsWith('期初余额:')) {
      throw const FormatException();
    }
    final normalized = (
      amount: double.parse(value.amount).toStringAsFixed(2),
      remark: value.remark,
    );
    return ReviewRow._(
      original,
      normalized == before ? null : normalized,
      pending,
    );
  }

  factory ReviewRow.checked(TransactionItem item, int user, String id) {
    final raw = item.coreSnapshot;
    if (item.id != id ||
        !reviewable(item) ||
        item.editVersion.trim().isEmpty ||
        !item.hasImagesField ||
        !raw.containsKey('category_id') ||
        !raw.containsKey('to_account_id') ||
        raw['user_id'] != user ||
        raw['type'] != item.type.value ||
        item.accountId.trim().isEmpty ||
        raw['remark'] is! String ||
        raw['tags'] is! String ||
        raw['source'] is! String ||
        DateTime.tryParse(raw['transaction_date'] as String) == null ||
        !validLedgerAmount(raw['amount'].toString()) ||
        item.amount != double.parse(raw['amount'].toString())) {
      throw const FormatException();
    }
    _references(item.images);
    return ReviewRow._(item, null, false);
  }

  Map<String, dynamic> toJson() => {
    'item': {
      ...original.coreSnapshot,
      'images': original.images,
      'edit_version': original.editVersion,
      if (original.account != null) 'account': {'name': original.account!.name},
      if (original.category != null)
        'category': {'name': original.category!.name},
    },
    if (edit != null) ...{'amount': edit!.amount, 'remark': edit!.remark},
    'uncertain': uncertain,
    if (declined != null) 'declined': declined,
  };

  factory ReviewRow.decode(Map<String, dynamic> data, int user) {
    final item = TransactionItem.fromJson(data['item'] as Map<String, dynamic>);
    final row = ReviewRow.checked(item, user, item.id);
    if (data.containsKey('amount')) {
      final draft = row.change((
        amount: data['amount'] as String,
        remark: data['remark'] as String,
      ), pending: data['uncertain'] as bool);
      if (!data.containsKey('declined')) return draft;
      final reason = data['declined'];
      if (!draft.uncertain ||
          !const {'validation', 'attachment'}.contains(reason)) {
        throw const FormatException();
      }
      return ReviewRow._(item, draft.edit, true, reason as String);
    }
    return row;
  }

  // Compare all writeable fields, including the original attachment metadata.
  bool matches(ReviewRow remote, ReviewEdit value) {
    final a = original, b = remote.original;
    return a.id == b.id &&
        remote.before == value &&
        a.type == b.type &&
        a.accountId == b.accountId &&
        a.categoryId == b.categoryId &&
        a.memberId == b.memberId &&
        a.paidByMemberId == b.paidByMemberId &&
        a.source == b.source &&
        a.coreSnapshot['transaction_date'] ==
            b.coreSnapshot['transaction_date'] &&
        jsonEncode(_references(a.images)) ==
            jsonEncode(_references(b.images)) &&
        a.coreSnapshot['tags'] == b.coreSnapshot['tags'];
  }

  bool canSubmit(ReviewRow remote) =>
      edit != null &&
      original.editVersion == remote.original.editVersion &&
      matches(remote, before);
}

// Preserve the server's timestamp precision, tag encoding and whitespace.
class _ReviewForm extends TransactionFormData {
  _ReviewForm(this.row)
    : super(
        type: row.original.type,
        amount: double.parse(row.local.amount),
        accountId: row.original.accountId,
        categoryId: row.original.categoryId,
        memberId: row.original.memberId,
        paidByMemberId: row.original.paidByMemberId,
        images: row.original.images,
        tags: row.original.tags,
        transactionDate: row.original.transactionDate,
        remark: row.local.remark,
        expectedRevision: row.original.editVersion,
      );
  final ReviewRow row;
  @override
  Map<String, dynamic> toJson() => {
    ...super.toJson(),
    'remark': remark,
    'tags': row.original.coreSnapshot['tags'],
    'transaction_date': row.original.coreSnapshot['transaction_date'],
  };
}

class OfflineReviewStore {
  OfflineReviewStore(
    this.client,
    this.repository,
    this.refresh, {
    this.revision = ledgerRevision,
    this.disk = const FlutterSecureStorage(),
  }) : identity = OfflineIdentity(client),
       generation = client.session.generation;

  static const limit = 20;
  final ApiClient client;
  final OfflineIdentity identity;
  final TransactionRepository repository;
  final void Function() refresh;
  final Future<String> Function(ApiClient, int) revision;
  final FlutterSecureStorage disk;
  final int generation;
  String? _owner;
  late int _user;
  String? _raw;
  String? _damaged;
  bool get damaged => _damaged != null;
  ReviewRow? _comparison;
  bool _opened = false;
  bool _busy = false;
  List<ReviewRow> _rows = const [];
  List<ReviewRow> get rows => _rows;
  void dispose() => identity.disposed = true;

  Future<void> _verify({bool fresh = false}) async {
    final user = await identity.verify(fresh: fresh);
    identity.check(client);
    final stamp = await revision(client, user);
    identity.check(client);
    final owner = jsonEncode([
      client.dio.options.baseUrl.replaceFirst(RegExp(r'/+$'), ''),
      user,
      stamp,
    ]);
    if (_owner != null && owner != _owner) {
      dispose();
      throw const SessionChangedException();
    }
    _owner = owner;
    _user = user;
  }

  Future<T> _run<T>(Future<T> Function() action) async {
    if (_busy) throw StateError('正在处理');
    _busy = true;
    try {
      await _verify();
      final result = await action();
      identity.check(client);
      return result;
    } finally {
      _busy = false;
    }
  }

  String? _encode(List<ReviewRow> rows) {
    if (rows.isEmpty) return null;
    final data = rows.map((e) => e.toJson()).toList();
    return jsonEncode({'owner': _owner, 'rows': data, 'digest': _digest(data)});
  }

  Future<void> open() => _run(() async {
    _comparison = null;
    _opened = false;
    _damaged = null;
    _rows = const [];
    final raw = await disk.read(key: _key);
    identity.check(client);
    if (raw != null) {
      try {
        final data = jsonDecode(raw) as Map<String, dynamic>;
        final items = data['rows'] as List;
        if (data['owner'] != _owner ||
            items.length > limit ||
            data['digest'] != _digest(items)) {
          throw const FormatException();
        }
        final decoded = items
            .map((e) => ReviewRow.decode(e as Map<String, dynamic>, _user))
            .toList();
        if (decoded.map((e) => e.original.id).toSet().length !=
                decoded.length ||
            _encode(decoded) != raw) {
          throw const FormatException();
        }
        _rows = List.unmodifiable(decoded);
      } catch (_) {
        _damaged = raw;
        throw const FormatException();
      }
    }
    await _verify();
    _raw = raw;
    _opened = true;
  });

  String get _key => 'ledger.offline.review.v1.${_digest(_owner!)}';

  Future<void> _save(List<ReviewRow> next) async {
    await _verify();
    final value = _encode(next);
    await client.session.mutate(generation, () async {
      identity.check(client);
      final stored = await disk.read(key: _key);
      identity.check(client);
      if (!_opened || stored != _raw) throw StateError('本机记录已变更，请重新打开');
      if (value == null) {
        await disk.delete(key: _key);
      } else {
        await disk.write(key: _key, value: value);
      }
      identity.check(client);
      if (await disk.read(key: _key) != value) throw StateError('本机保存失败');
      identity.check(client);
      _raw = value;
      _rows = List.unmodifiable(next);
    });
  }

  Future<ReviewRow> _get(String id) async {
    identity.check(client);
    final item = await repository.getById(id);
    identity.check(client);
    return ReviewRow.checked(item, _user, id);
  }

  Future<void> retain(List<TransactionItem> items) => _run(() async {
    if (_rows.any((e) => e.edit != null)) throw StateError('请先核对本机修改');
    await _verify(fresh: true);
    final ids = items
        .where(reviewable)
        .where((e) => e.coreSnapshot['user_id'] == _user)
        .map((e) => e.id)
        .toSet()
        .take(limit)
        .toList();
    if (ids.isEmpty) throw const FormatException();
    final next = <ReviewRow>[];
    for (var i = 0; i < ids.length; i += 4) {
      next.addAll(await Future.wait(ids.skip(i).take(4).map(_get)));
    }
    await _save(next);
  });

  Future<void> clearDamaged() => _run(() async {
    final damaged = _damaged;
    if (damaged == null || _opened) throw StateError('请先重新读取');
    await client.session.mutate(generation, () async {
      if (await disk.read(key: _key) != damaged) throw StateError('本机记录已变更');
      identity.check(client);
      await disk.delete(key: _key);
      if (await disk.read(key: _key) != null) throw StateError('清除未完成');
      identity.check(client);
      _raw = _damaged = null;
      _opened = true;
    });
  });

  Future<void> clear() => _run(() => _save([]));

  Future<void> remove(ReviewRow row) => _run(() {
    _require(row);
    return _save(_rows.where((e) => e != row).toList());
  });

  void _require(ReviewRow row) {
    if (!_opened || !_rows.contains(row)) throw StateError('请重新核对');
  }

  Future<void> _replace(ReviewRow row, ReviewRow next) {
    _require(row);
    return _save([
      for (final r in _rows)
        if (r == row) next else r,
    ]);
  }

  Future<void> edit(ReviewRow row, ReviewEdit value) => _run(() {
    if (row.uncertain) throw StateError('请先联网核对');
    return _replace(row, row.change(value));
  });

  Future<void> _resumeIfDeclined(ReviewRow row, ReviewRow remote) async {
    if (row.declined == null || !row.canSubmit(remote)) return;
    await _replace(row, row.change(row.local));
    throw ReviewDeclined(
      row.declined == 'attachment'
          ? '附件暂不可用，修改已保留。请先核对附件。'
          : '提交被拒绝，修改已保留，请检查金额和备注。',
    );
  }

  Future<ReviewRow> compare(ReviewRow row) => _run(() async {
    _require(row);
    await _verify(fresh: true);
    final remote = await _get(row.original.id);
    await _verify();
    await _resumeIfDeclined(row, remote);
    return _comparison = remote;
  });

  Future<void> adopt(ReviewRow row, ReviewRow remote) => _run(() async {
    _require(row);
    if (remote != _comparison ||
        remote.original.id != row.original.id ||
        remote.edit != null ||
        remote.original.coreSnapshot['user_id'] != _user) {
      throw const FormatException();
    }
    await _replace(row, remote);
    refresh();
  });

  // Persist uncertainty before the PUT. Even a killed app must read back
  // before allowing any further action on this edit.
  Future<bool> submit(ReviewRow row, ReviewRow remote) => _run(() async {
    _require(row);
    if (_comparison != remote || !row.canSubmit(remote)) {
      throw StateError('服务器记录已变化');
    }
    _comparison = null;
    await _verify(fresh: true);
    var pending = row.change(row.local, pending: true);
    await _replace(row, pending);
    await _verify();
    try {
      await repository.update(row.original.id, _ReviewForm(row));
    } on ApiException catch (e) {
      identity.check(client);
      if ((e.statusCode == 400 && e.code == 40000) ||
          (e.statusCode == 422 && e.code == 42205)) {
        final declined = ReviewRow._(
          row.original,
          row.edit,
          true,
          e.code == 42205 ? 'attachment' : 'validation',
        );
        await _replace(pending, declined);
        pending = declined;
      }
    } catch (_) {
      identity.check(client);
    }
    await _verify();
    final actual = await _get(row.original.id);
    await _resumeIfDeclined(pending, actual);
    if (!row.matches(actual, row.local) ||
        actual.original.editVersion == row.original.editVersion) {
      return false;
    }
    await _replace(pending, actual);
    refresh();
    return true;
  });
}
