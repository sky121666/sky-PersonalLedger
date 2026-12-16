import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../data/transaction_draft_store.dart';
import '../data/transaction_models.dart';
import '../data/transaction_repository.dart';
import 'ledger_refresh.dart';

final offlineTransactionsProvider =
    NotifierProvider<OfflineTransactions, OfflineTransactionsState>(
      OfflineTransactions.new,
    );

@immutable
class OfflineTransactionsState {
  const OfflineTransactionsState({
    required this.disconnected,
    required this.busy,
    required this.unavailable,
    required this.items,
  });
  final bool disconnected;
  final bool busy;
  final bool unavailable;
  final List<OfflinePending> items;
}

class OfflineTransactions extends Notifier<OfflineTransactionsState> {
  late OfflineQueue _session;
  OfflineQueue get session => _session;

  @override
  OfflineTransactionsState build() {
    ref.watch(ledgerDataRevisionProvider);
    ref.watch(ledgerSessionRevisionProvider);
    final lifecycle = ref;
    _session = OfflineQueue(
      OfflineIdentity(ref.watch(ledgerApiClientProvider)),
      ref.watch(transactionRepositoryProvider),
      ref.watch(ledgerMutationRefreshProvider),
      publish: (next) {
        if (lifecycle.mounted) state = next;
      },
    );
    ref.onDispose(session.dispose);
    return session.snapshot;
  }

  OfflineIdentity get identity => session.identity;
  TransactionRepository get repository => session.repository;
  VoidCallback get refresh => session.refresh;
  List<OfflinePending> get items => state.items;
  bool get disconnected => session.disconnected;
  bool get busy => state.busy;
  bool get unavailable => state.unavailable;
  bool get shouldRetry => session.shouldRetry;
  bool needsReview(OfflinePending item) => session.needsReview(item);
  String reviewSummary(OfflinePending item) => session.reviewSummary(item);
  Future<OfflineOptions> options() => session.options();
  Future<void> enqueue(TransactionDraftStore draft, DraftFields request) =>
      session.enqueue(draft, request);
  Future<void> sync({Set<String> approved = const {}}) =>
      session.sync(approved: approved);
}

bool isOfflineFailure(Object error) {
  if (error is ApiException &&
      (error.statusCode != null || error.code != null)) {
    return false;
  }
  final cause = error is ApiException ? error.originalError : error;
  return cause is SocketException ||
      cause is TimeoutException ||
      (cause is DioException &&
          cause.response == null &&
          (const {
                DioExceptionType.connectionError,
                DioExceptionType.connectionTimeout,
                DioExceptionType.sendTimeout,
                DioExceptionType.receiveTimeout,
              }.contains(cause.type) ||
              cause.error is SocketException));
}

typedef OfflineOptions = (List<LedgerAccount>, List<LedgerCategory>);

/// A form or retry dialog must stay bound to the ledger that opened it.
class OfflineQueue {
  OfflineQueue(this.identity, this.repository, this.refresh, {this.publish})
    : _store = TransactionDraftStore(identity.client, null, identity: identity);

  final ValueChanged<OfflineTransactionsState>? publish;
  OfflineTransactionsState get snapshot => OfflineTransactionsState(
    disconnected: disconnected,
    busy: busy,
    unavailable: unavailable,
    items: items,
  );
  void _publish() {
    if (!_disposed) publish?.call(snapshot);
  }

  final OfflineIdentity identity;
  final TransactionRepository repository;
  final VoidCallback refresh;
  final TransactionDraftStore _store;
  OfflineOptions? _cached;
  Future<OfflineOptions>? _loading;

  String reviewSummary(OfflinePending entry) {
    final body = entry.body;
    String account(String id) =>
        _cached?.$1.where((a) => a.id == id).firstOrNull?.name ?? id;
    final type = TransactionType.values.byName(body['type'] as String);
    final from = account(body['account_id'] as String);
    final target = type == TransactionType.transfer
        ? account(body['to_account_id'] as String)
        : _cached?.$2
                  .where((c) => c.id == body['category_id'])
                  .firstOrNull
                  ?.name ??
              body['category_id'];
    final date = DateTime.parse(body['transaction_date'] as String)
        .toLocal()
        .toString()
        .split('.')
        .first;
    return [
      '$date  ${type.label} ${(body['amount'] as num).toStringAsFixed(2)}',
      '$from ${type == TransactionType.transfer ? "→" : "·"} $target',
      if ((body['remark'] ?? '') != '') body['remark'],
    ].join('\n');
  }

  bool disconnected = false;
  bool busy = false;
  bool unavailable = false;
  bool _disposed = false;
  List<OfflinePending> _items = const [];
  List<OfflinePending> get items => List.unmodifiable(_items);
  bool needsReview(OfflinePending item) =>
      item.blocked || item.epoch != identity.epoch;
  bool get shouldRetry => unavailable || _items.any((e) => !needsReview(e));

  Future<OfflineOptions> options() async {
    identity.check(identity.client);
    if (disconnected && _cached != null) return _cached!;
    return _loading ??= _load().whenComplete(() => _loading = null);
  }

  Future<OfflineOptions> _load() async {
    try {
      final results = await Future.wait<Object>([
        identity.verify(fresh: true),
        repository.listAccounts(),
        repository.listCategories(),
      ]);
      identity.check(identity.client);
      try {
        await OfflineCapture.prepare(
          identity,
          results[1] as List<LedgerAccount>,
          results[2] as List<LedgerCategory>,
        );
      } catch (_) {
        // A locked keychain must not prevent online entry.
      }
      identity.check(identity.client);
      disconnected = false;
      _publish();
      return _cached = (
        results[1] as List<LedgerAccount>,
        results[2] as List<LedgerCategory>,
      );
    } catch (error) {
      identity.check(identity.client);
      if (!isOfflineFailure(error) || _cached == null) rethrow;
      disconnected = true;
      _publish();
      return _cached!;
    }
  }

  Future<void> enqueue(TransactionDraftStore draft, DraftFields request) async {
    identity.check(identity.client);
    if (!identical(draft.identity, identity)) {
      throw const SessionChangedException();
    }
    await draft.enqueueConfirmed(request);
    identity.check(identity.client);
    disconnected = true;
    await _reload();
  }

  Future<void> _reload() async {
    try {
      _items = await _store.pending();
      unavailable = false;
    } catch (_) {
      unavailable = true;
    }
    _publish();
  }

  bool _matchesReceipt(TransactionItem result, DraftFields request) {
    final raw = result.coreSnapshot;
    final returned = DateTime.tryParse(
      raw['transaction_date']?.toString() ?? '',
    );
    final expected = DateTime.tryParse(
      request['transaction_date']?.toString() ?? '',
    );
    return result.id.trim().isNotEmpty &&
        result.editVersion.trim().isNotEmpty &&
        raw['type'] == request['type'] &&
        result.accountId == request['account_id'] &&
        result.amount == request['amount'] &&
        result.toAccountId == request['to_account_id'] &&
        result.categoryId == request['category_id'] &&
        result.remark == (request['remark'] ?? '') &&
        returned != null &&
        expected != null &&
        returned.millisecondsSinceEpoch ~/ 1000 ==
            expected.millisecondsSinceEpoch ~/ 1000;
  }

  // A manual approval applies only to the entries actually shown to the user.
  Future<void> sync({Set<String> approved = const {}}) async {
    if (busy || _disposed) return;
    busy = true;
    _publish();
    var changed = false;
    try {
      await _reload();
      if (_disposed || unavailable) return;
      final batch = _items
          .where((e) => !needsReview(e) || approved.contains(e.key))
          .toList();
      if (batch.isEmpty) return;
      await identity.verify(fresh: true);
      disconnected = false;
      for (final item in batch) {
        identity.check(identity.client);
        try {
          final result = await repository.create(_Replay(item.body));
          identity.check(identity.client);
          if (!_matchesReceipt(result, item.body)) {
            await _store.settle(item, rejected: true);
            continue;
          }
          changed = true;
        } on ApiException catch (error) {
          identity.check(identity.client);
          if (error.statusCode == 429 || error.statusCode == 408) break;
          if ((error.statusCode ?? 0) >= 400 && error.statusCode! < 500 ||
              (error.statusCode == null && error.code != null)) {
            await _store.settle(item, rejected: true);
            continue;
          }
          rethrow;
        }
        await _store.settle(item, rejected: false);
      }
    } catch (error) {
      if (isOfflineFailure(error)) disconnected = true;
    } finally {
      if (changed && !_disposed && !identity.disposed) refresh();
      if (!_disposed && !unavailable) await _reload();
      busy = false;
      _publish();
    }
  }

  void dispose() {
    _disposed = true;
    identity.disposed = true;
  }
}

class _Replay extends TransactionFormData {
  _Replay(this.body)
    : super(
        type: TransactionType.values.byName(body['type'] as String),
        amount: (body['amount'] as num).toDouble(),
        accountId: body['account_id'] as String,
        transactionDate: DateTime.parse(body['transaction_date'] as String),
      );
  final DraftFields body;
  @override
  DraftFields toJson() => {...body};
}
