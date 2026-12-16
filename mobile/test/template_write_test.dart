import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/storage/pending_write_store.dart';
import 'package:personal_ledger/features/templates/application/template_write.dart';
import 'package:personal_ledger/features/templates/data/template_repository.dart';
import 'package:personal_ledger/features/transactions/application/ledger_refresh.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';

const target = (
  id: 'tpl-1',
  name: '午餐',
  type: TransactionType.expense,
  account: '现金',
  category: '餐饮',
);
final date = DateTime.utc(2026, 2, 3, 4, 5);

class _Store extends MemoryPendingWriteStore {
  bool failWrite = false;
  bool failClear = false;
  Completer<void>? gate;

  @override
  Future<void> write(PendingWriteRecord record) async {
    if (failWrite) throw const PendingWriteException();
    await super.write(record);
    await gate?.future;
  }

  @override
  Future<void> clear(String requestId) async {
    if (failClear) throw const PendingWriteException();
    await super.clear(requestId);
  }
}

class _Repository extends Fake implements TemplateRepository {
  _Repository(this.store);
  final _Store store;
  final calls = <ApplyTemplateRequest>[];
  Object? failure;
  Completer<void>? release;
  String receiptId = 'tx-1';
  PendingWriteRecord? atSend;

  @override
  Future<TransactionItem> apply(String id, ApplyTemplateRequest request) async {
    calls.add(request);
    atSend = store.record;
    await release?.future;
    if (failure != null) throw failure!;
    return TransactionItem(
      id: receiptId,
      type: target.type,
      amount: request.amount!,
      accountId: 'cash',
      transactionDate: request.transactionDate!,
    );
  }
}

void main() {
  late _Store store;
  late _Repository repository;
  late TemplateWrite write;
  late ProviderContainer container;
  var refreshes = 0;
  setUp(() async {
    store = _Store();
    repository = _Repository(store);
    refreshes = 0;
    container = ProviderContainer.test(
      overrides: [
        pendingWriteStoreProvider('template').overrideWithValue(store),
        templateRepositoryProvider.overrideWithValue(repository),
        ledgerMutationRefreshProvider.overrideWithValue(() => refreshes++),
      ],
    );
    write = container.read(templateWriteProvider.notifier);
    await write.restore();
  });

  Future<bool> submit() => write.submit(target, 12.34, date, write.pending);

  test('先存后发，成功才清理，保留分钟及 UTC 时间', () async {
    expect(await submit(), isTrue);
    expect(repository.atSend!['payload'], {
      'transaction_date': '2026-02-03T04:05:00.000Z',
      'amount': 12.34,
      'idempotency_key': repository.calls.single.idempotencyKey,
    });
    expect(repository.atSend!['request_id'], isNotEmpty);
    expect(store.record, isNull);
    expect(refreshes, 1);
  });

  test('存储写入失败与损坏记录都拦截提交', () async {
    store.failWrite = true;
    expect(await submit(), isFalse);
    expect(write.ready, isFalse);
    store.failWrite = false;
    await store.write({'request_id': 'other'});
    await write.restore();
    expect(write.ready, isFalse);
    expect(await submit(), isFalse);
    expect(repository.calls, isEmpty);
  });

  test('写盘途中切换会话后不发请求', () async {
    store.gate = Completer<void>();
    final initial = container.read(templateWriteProvider);
    final done = submit();
    await Future<void>.delayed(Duration.zero);
    expect(initial.busy, isFalse);
    expect(container.read(templateWriteProvider).busy, isTrue);
    expect(store.record, isNotNull);
    container.dispose();
    store.gate!.complete();
    expect(await done, isFalse);
    expect(repository.calls, isEmpty);
  });

  for (final status in [400, 404, 422]) {
    test('首次 $status 允许编辑后用新键提交', () async {
      repository.failure = ApiException(message: '拒绝', statusCode: status);
      expect(await submit(), isFalse);
      expect(store.record, isNull);
      repository.failure = null;
      expect(await write.submit(target, 0.01, date, null), isTrue);
      expect(
        repository.calls.first.idempotencyKey,
        isNot(repository.calls.last.idempotencyKey),
      );
    });
  }

  for (final code in [40903, 40913]) {
    test('409/$code 手动结束时仅清理本机记录', () async {
      repository.failure = ApiException(
        message: '冲突',
        statusCode: 409,
        code: code,
      );
      expect(await submit(), isFalse);
      expect(
        write.terminal,
        code == 40903 ? TemplateOutcome.conflict : TemplateOutcome.deleted,
      );
      expect(store.record, isNotNull);
      expect(await submit(), isFalse);
      expect(await write.finish(), isTrue);
      expect(store.record, isNull);
      expect(repository.calls, hasLength(1));
      expect(refreshes, 0);
    });
  }

  for (final status in [401, 403, 409, 429, 500]) {
    test('$status 不能释放未确认操作或替换原内容', () async {
      repository.failure = ApiException(message: '未知', statusCode: status);
      expect(await submit(), isFalse);
      expect(await write.finish(), isFalse);
      expect(store.record, isNotNull);
      repository.failure = null;
      expect(
        await write.submit(target, 99, DateTime.utc(2020), write.pending),
        isTrue,
      );
      expect(repository.calls.first.toJson(), repository.calls.last.toJson());
    });
  }

  test('空凭证保持待确认，成功后清理失败只重试清理', () async {
    repository.receiptId = '';
    expect(await submit(), isFalse);
    expect(write.pending, isNotNull);
    repository.receiptId = 'tx-1';
    store.failClear = true;
    expect(await submit(), isFalse);
    expect(write.terminal, TemplateOutcome.confirmed);
    store.failClear = false;
    await write.restore();
    expect(await submit(), isFalse);
    expect(await write.finish(), isTrue);
    expect(repository.calls, hasLength(2));
    expect(refreshes, 1);
  });

  test('迟到的首次拒绝不能清除更新的核对记录', () async {
    repository.failure = const ApiException(message: '拒绝', statusCode: 400);
    repository.release = Completer<void>();
    final done = submit();
    await Future<void>.delayed(Duration.zero);
    await store.write({...store.record!, 'attempt': 2});
    repository.release!.complete();
    expect(await done, isFalse);
    expect(store.record!['attempt'], 2);
    expect(write.ready, isFalse);
  });
}
