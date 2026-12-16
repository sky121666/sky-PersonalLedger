import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../../../core/storage/pending_write_store.dart';
import '../../transactions/application/ledger_refresh.dart';
import '../data/account_adjustment.dart';

final adjustmentControllerProvider =
    Provider.family<AdjustmentController, String>((ref, id) {
      final session = ref.watch(ledgerSessionRevisionProvider);
      final ledger = ref.watch(ledgerDataRevisionProvider);
      final client = ref.watch(ledgerApiClientProvider);
      final generation = client.session.generation;
      final controller = AdjustmentController(
        id,
        (request) => request.send(client),
        ref.watch(ledgerMutationRefreshProvider),
        store: ref.watch(pendingWriteStoreProvider('adjustment:$id')),
        checkSession: () {
          client.session.check(generation, requireActive: true);
          if (session != ref.read(ledgerSessionRevisionProvider) ||
              ledger != ref.read(ledgerDataRevisionProvider)) {
            throw const SessionChangedException();
          }
        },
      );
      ref.onDispose(() => controller.disposed = true);
      return controller;
    });

class AdjustmentController {
  AdjustmentController(
    this.accountId,
    this.send,
    this.refresh, {
    required this.store,
    this.checkSession,
  });
  final String accountId;
  final Future<void> Function(AccountAdjustment request) send;
  final void Function() refresh;
  final PendingWriteStore store;
  final VoidCallback? checkSession;
  static final _inFlight = <String>{};
  AccountAdjustment? _pending;
  AccountAdjustment? get pending => _pending;
  int _attempt = 0;
  bool saving = false;
  bool disposed = false;
  bool _terminal = false;
  ApiException? _rejection;
  bool get cleanupOnly => _terminal;
  bool get rejected => _rejection != null;

  void _check() {
    if (disposed) throw const SessionChangedException();
    checkSession?.call();
  }

  Future<PendingWriteRecord?> _read() async {
    final data = await store.read();
    _check();
    if (data != null) AccountAdjustment.decode(data, accountId);
    return data;
  }

  Future<void> restore() async {
    _check();
    if (saving) throw const PendingWriteException();
    saving = true;
    try {
      final data = await _read();
      if (mapEquals(data, pending?.encode(_attempt))) return;
      if (data == null && pending != null) {
        // A previous delete may have completed before its verification failed.
        if (_terminal) return;
        throw const PendingWriteException();
      }
      _pending = AccountAdjustment.decode(data!, accountId);
      _attempt = data['attempt'] as int;
      _terminal = false;
      _rejection = null;
    } finally {
      saving = false;
    }
  }

  Future<void> _verify() async {
    final data = await _read();
    if (!mapEquals(data, pending?.encode(_attempt))) {
      throw const PendingWriteException();
    }
  }

  Future<void> finishReview(AccountAdjustment displayed) async {
    _check();
    if (saving ||
        _terminal ||
        !identical(displayed, _pending) ||
        !_inFlight.add(displayed.requestId)) {
      throw const PendingWriteException();
    }
    saving = true;
    try {
      await _verify();
      _check();
      await store.clear(displayed.requestId);
      if (await _read() != null) throw const PendingWriteException();
      _pending = null;
      _attempt = 0;
      refresh();
    } finally {
      _inFlight.remove(displayed.requestId);
      saving = false;
    }
  }

  Future<void> submit(AccountAdjustment request) async {
    _check();
    if (saving ||
        request.accountId != accountId ||
        (pending != null && pending != request) ||
        !_inFlight.add(request.requestId)) {
      throw const SessionChangedException();
    }
    saving = true;
    var sent = false;
    try {
      if (!_terminal) {
        final retry = pending != null;
        final next = request.encode(_attempt + 1);
        AccountAdjustment.decode(next, accountId);
        await _verify();
        _check();
        await store.write(next);
        _check();
        if (!mapEquals(await _read(), next)) {
          throw const PendingWriteException();
        }
        _pending = request;
        _attempt++;
        sent = true;
        try {
          await send(request);
        } on ApiException catch (error) {
          _check();
          if ((!retry && const [400, 404, 422].contains(error.statusCode)) ||
              (error.statusCode == 409 &&
                  const [40900, 40903].contains(error.code))) {
            _rejection = error;
          } else {
            rethrow;
          }
        }
        _check();
        _terminal = true;
      }
      final data = await _read();
      if (data != null || sent) {
        if (!mapEquals(data, request.encode(_attempt))) {
          throw const PendingWriteException();
        }
        await store.clear(request.requestId);
        _check();
        if (await _read() != null) throw const PendingWriteException();
      }
      final rejected = _rejection;
      _pending = null;
      _attempt = 0;
      _terminal = false;
      _rejection = null;
      if (rejected != null) throw rejected;
    } finally {
      _inFlight.remove(request.requestId);
      saving = false;
      if (sent && !disposed) {
        _check();
        refresh();
      }
    }
  }
}
