import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/idempotency_key.dart';
import '../../../core/storage/pending_write_store.dart';
import '../../transactions/application/ledger_refresh.dart';
import '../../transactions/data/transaction_models.dart';
import '../data/template_repository.dart';

final templateWriteProvider =
    NotifierProvider<TemplateWrite, TemplateWriteState>(TemplateWrite.new);

@immutable
class TemplateWriteState {
  const TemplateWriteState({
    this.pending,
    this.terminal,
    this.ready = false,
    this.busy = false,
    this.error,
  });
  final TemplateAttempt? pending;
  final TemplateOutcome? terminal;
  final bool ready;
  final bool busy;
  final String? error;
}

class TemplateWrite extends Notifier<TemplateWriteState> {
  late TemplateWriteSession _session;
  TemplateWriteSession get session => _session;

  @override
  TemplateWriteState build() {
    final lifecycle = ref;
    _session = TemplateWriteSession(
      ref.watch(pendingWriteStoreProvider('template')),
      ref.watch(templateRepositoryProvider),
      ref.watch(ledgerMutationRefreshProvider),
      (next) {
        if (lifecycle.mounted) state = next;
      },
    );
    ref.onDispose(session.dispose);
    return session.snapshot;
  }

  TemplateAttempt? get pending => session.pending;
  TemplateOutcome? get terminal => session.terminal;
  bool get ready => session.ready;
  bool get busy => session.busy;
  String? get error => session.error;

  Future<void> restore() => session.restore();
  Future<bool> finish() => session.finish();
  Future<bool> submit(
    TemplateTarget target,
    double amount,
    DateTime date,
    TemplateAttempt? displayed,
  ) => session.submit(target, amount, date, displayed);
}

double? parseTemplateAmount(String input) {
  final value = input.trim().replaceAll(',', '.');
  if (!RegExp(r'^\d+(?:\.\d{1,2})?$').hasMatch(value)) return null;
  final amount = double.tryParse(value);
  if (amount == null || !amount.isFinite || amount <= 0) return null;
  // Reject a value if converting it to the API's double would change cents.
  final parts = value.replaceFirst(RegExp(r'^0+(?=\d)'), '').split('.');
  final fraction = parts.length == 1 ? '00' : parts.last.padRight(2, '0');
  return amount.toStringAsFixed(2) == '${parts.first}.$fraction'
      ? amount
      : null;
}

typedef TemplateTarget = ({
  String id,
  String name,
  TransactionType type,
  String account,
  String category,
});

class TemplateAttempt {
  const TemplateAttempt(this.target, this.request, this.attempt);
  final TemplateTarget target;
  final ApplyTemplateRequest request;
  final int attempt;

  PendingWriteRecord encode() => {
    'version': 1,
    'request_id': request.idempotencyKey,
    'attempt': attempt,
    'template_id': target.id,
    'name': target.name,
    'type': target.type.name,
    'account': target.account,
    'category': target.category,
    'payload': request.toJson(),
  };

  factory TemplateAttempt.decode(PendingWriteRecord data) {
    String field(String key) {
      final value = data[key] as String;
      if (value.trim().isEmpty) throw const PendingWriteException();
      return value;
    }

    final payload = data['payload'] as PendingWriteRecord;
    final date = DateTime.parse(payload['transaction_date'] as String);
    final amount = parseTemplateAmount((payload['amount'] as num).toString());
    final target = (
      id: field('template_id'),
      name: field('name'),
      type: TransactionType.values.byName(field('type')),
      account: field('account'),
      category: field('category'),
    );
    final saved = TemplateAttempt(
      target,
      ApplyTemplateRequest(
        idempotencyKey: field('request_id'),
        transactionDate: date,
        amount: amount,
      ),
      data['attempt'] as int,
    );
    if (amount == null ||
        saved.attempt < 1 ||
        date.second != 0 ||
        date.millisecond != 0 ||
        date.microsecond != 0 ||
        !RegExp(r'^[a-zA-Z0-9_-]+$').hasMatch(target.id) ||
        target.type == TransactionType.transfer ||
        jsonEncode(saved.encode()) != jsonEncode(data)) {
      throw const PendingWriteException();
    }
    return saved;
  }
}

enum TemplateOutcome { conflict, deleted, confirmed, rejected }

/// An outstanding confirmation belongs to exactly one ledger session.
class TemplateWriteSession {
  TemplateWriteSession(
    this._store,
    this._repository,
    this._refresh,
    this._publish,
  );
  final ValueChanged<TemplateWriteState> _publish;
  TemplateWriteState get snapshot => TemplateWriteState(
    pending: pending,
    terminal: terminal,
    ready: ready,
    busy: busy,
    error: error,
  );
  final PendingWriteStore _store;
  final TemplateRepository _repository;
  final VoidCallback _refresh;
  TemplateAttempt? pending;
  TemplateOutcome? terminal;
  bool ready = false;
  bool busy = false;
  bool _alive = true;
  String? error;

  void dispose() {
    _alive = false;
  }

  void _done() {
    busy = false;
    if (_alive) _publish(snapshot);
  }

  Future<void> restore() async {
    if (!_alive || busy) return;
    busy = true;
    ready = false;
    _publish(snapshot);
    try {
      final data = await _store.read();
      if (!_alive) return;
      final restored = data == null ? null : TemplateAttempt.decode(data);
      if (jsonEncode(pending?.encode()) != jsonEncode(data)) terminal = null;
      pending = restored;
      error = null;
      ready = true;
    } catch (_) {
      error = '无法读取本机确认记录';
    } finally {
      _done();
    }
  }

  // A late response must never clear a newer attempt.
  Future<void> _checkCurrent() async {
    final data = await _store.read();
    if (!_alive || jsonEncode(data) != jsonEncode(pending?.encode())) {
      throw const PendingWriteException();
    }
  }

  Future<bool> _clear(TemplateOutcome outcome) async {
    terminal = outcome;
    try {
      await _checkCurrent();
      if (!_alive) return false;
      await _store.clear(pending!.request.idempotencyKey!);
      if (!_alive) return false;
      pending = null;
      terminal = null;
      return _alive;
    } catch (_) {
      error = '本机确认记录未清理，请重新读取';
      ready = false;
      return false;
    }
  }

  Future<bool> finish() async {
    if (!_alive || busy || !ready || terminal == null) return false;
    busy = true;
    _publish(snapshot);
    try {
      return await _clear(terminal!);
    } finally {
      _done();
    }
  }

  Future<bool> submit(
    TemplateTarget target,
    double amount,
    DateTime date,
    TemplateAttempt? displayed,
  ) async {
    if (!_alive || busy || !ready || terminal != null || displayed != pending) {
      return false;
    }
    busy = true;
    error = null;
    _publish(snapshot);
    try {
      final sent = TemplateAttempt(
        displayed?.target ?? target,
        displayed?.request ??
            ApplyTemplateRequest(
              amount: amount,
              transactionDate: date,
              idempotencyKey: newIdempotencyKey(),
            ),
        (displayed?.attempt ?? 0) + 1,
      );
      try {
        final record = sent.encode();
        TemplateAttempt.decode(record);
        await _checkCurrent();
        if (!_alive) return false;
        await _store.write(record);
        if (!_alive) return false;
        pending = sent;
      } catch (_) {
        ready = false;
        error = '无法保存或核对确认记录，本次未发送';
        return false;
      }
      try {
        final receipt = await _repository.apply(sent.target.id, sent.request);
        if (receipt.id.trim().isEmpty ||
            receipt.amount != sent.request.amount ||
            receipt.type != sent.target.type) {
          throw const FormatException();
        }
      } catch (cause) {
        if (!_alive) return false;
        if (cause is SessionChangedException) {
          ready = false;
          error = cause.message;
        } else if (cause is ApiException && cause.statusCode == 409) {
          terminal = switch (cause.code) {
            40903 => TemplateOutcome.conflict,
            40913 => TemplateOutcome.deleted,
            _ => null,
          };
        } else if (sent.attempt == 1 &&
            cause is ApiException &&
            const {400, 404, 422}.contains(cause.statusCode)) {
          if (await _clear(TemplateOutcome.rejected)) error = '记账未通过，请检查模板和金额';
        }
        return false;
      }
      if (!_alive) return false;
      _refresh();
      return await _clear(TemplateOutcome.confirmed);
    } finally {
      _done();
    }
  }
}
