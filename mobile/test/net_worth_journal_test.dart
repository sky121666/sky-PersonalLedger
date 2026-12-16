import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:personal_ledger/core/providers/retry_policy.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_commands.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_decision_journal.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_models.dart';

import 'net_worth_test_support.dart';

class _ProfileClient extends Fake implements ApiClient {
  _ProfileClient(this.userId);
  final int userId;
  @override
  final dio = Dio(BaseOptions(baseUrl: 'https://ledger.example.com/api/v1/'));

  @override
  Future<T?> get<T>(
    String path, {
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    expect(path, '/auth/profile');
    return fromJsonT!({'id': userId});
  }
}

void main() {
  const owner = 'https://ledger.example.com/api/v1';
  const payload = NetWorthDecisionRequest(
    sourceType: NetWorthSourceType.lending,
    sourceId: 'loan-1',
    sourceRevision: testHashA,
    expectedRevision: 0,
    decision: NetWorthDecisionKind.include,
  );

  NetWorthDecisionJournal journalWith([NetWorthDecisionStore? store]) {
    return NetWorthDecisionJournal(
      owner: owner,
      store: store ?? MemoryNetWorthDecisionStore(),
    );
  }

  group('确认日志', () {
    test('同一服务切换用户隔离待确认请求，无法确认身份时不允许重试', () async {
      SharedPreferences.setMockInitialValues({});
      final scope = ProviderContainer(
        retry: manualRetryOnly,
        overrides: [
          ledgerApiClientProvider.overrideWith(
            (ref) => _ProfileClient(ref.watch(ledgerSessionRevisionProvider)),
          ),
        ],
      );
      addTearDown(scope.dispose);
      Future<NetWorthDecisionJournal> asUser(int id) {
        scope.read(ledgerSessionRevisionProvider.notifier).set(id);
        return scope.read(netWorthDecisionJournalProvider.future);
      }

      final first = await asUser(3);
      await first.claim(payload);
      final second = await asUser(4);
      expect(second.storageKey, isNot(first.storageKey));
      expect(await second.read(), isNull);
      await expectLater(
        second.claim(),
        throwsA(isA<NetWorthJournalException>()),
      );
      await expectLater(asUser(0), throwsA(isA<NetWorthJournalException>()));
      expect(await (await asUser(3)).read().then((e) => e?.payload), payload);
    });
    test('首次确认写入原来源与版本，成功后清除', () async {
      final repository = FakeNetWorthRepository();
      final journal = journalWith();

      final result = await executeNetWorthConfirmation(
        repository: repository,
        journal: journal,
        payload: payload,
      );

      expect(repository.decisions.single, payload);
      expect(repository.decisions.single.expectedRevision, 0);
      expect(repository.decisions.single.sourceRevision, testHashA);
      expect(result.confirmedNetWorth, 700);
      expect(await journal.read(), isNull);
    });

    test('结果未知时保留原请求，重试只发送同一版本', () async {
      final repository = FakeNetWorthRepository()
        ..decideError = const ApiException(message: '网络连接失败');
      final journal = journalWith();

      await expectLater(
        executeNetWorthConfirmation(
          repository: repository,
          journal: journal,
          payload: payload,
        ),
        throwsA(isA<ApiException>()),
      );
      final pending = await journal.read();
      expect(pending?.payload, payload);
      expect(pending?.attempt, 1);

      repository.decideError = null;
      await executeNetWorthConfirmation(
        repository: repository,
        journal: journal,
      );

      expect(repository.decisions, [payload, payload]);
      expect(await journal.read(), isNull);
    });

    test('存在未确认请求时不能生成新的确认', () async {
      final repository = FakeNetWorthRepository()
        ..decideError = const ApiException(message: '网络连接失败');
      final journal = journalWith();
      await expectLater(
        executeNetWorthConfirmation(
          repository: repository,
          journal: journal,
          payload: payload,
        ),
        throwsA(isA<ApiException>()),
      );

      await expectLater(
        journal.claim(
          const NetWorthDecisionRequest(
            sourceType: NetWorthSourceType.lending,
            sourceId: 'loan-2',
            sourceRevision: testHashB,
            expectedRevision: 0,
            decision: NetWorthDecisionKind.include,
          ),
        ),
        throwsA(
          isA<NetWorthJournalException>().having(
            (error) => error.message,
            'message',
            contains('还有未确认'),
          ),
        ),
      );
    });

    test('首次收到确定拒绝时清除本地记录', () async {
      final repository = FakeNetWorthRepository()
        ..decideError = const ApiException(
          message: '来源余额或确认关系已变化，请刷新后重新核对。',
          statusCode: 409,
          code: 40900,
        );
      final journal = journalWith();

      await expectLater(
        executeNetWorthConfirmation(
          repository: repository,
          journal: journal,
          payload: payload,
        ),
        throwsA(isA<ApiException>()),
      );

      expect(await journal.read(), isNull);
    });

    test('重试收到 409 时保留记录并标记服务端已拒绝原版本', () async {
      final repository = FakeNetWorthRepository()
        ..decideError = const ApiException(message: '网络连接失败');
      final journal = journalWith();
      await expectLater(
        executeNetWorthConfirmation(
          repository: repository,
          journal: journal,
          payload: payload,
        ),
        throwsA(isA<ApiException>()),
      );

      repository.decideError = const ApiException(
        message: '来源余额或确认关系已变化，请刷新后重新核对。',
        statusCode: 409,
        code: 40900,
      );
      await expectLater(
        executeNetWorthConfirmation(repository: repository, journal: journal),
        throwsA(isA<ApiException>()),
      );

      final pending = await journal.read();
      expect(pending?.attempt, 2);
      expect(pending?.rejected?.status, 409);
      expect(pending?.payload, payload);
    });

    test('未重试确认服务端拒绝前不能归档原记录', () async {
      final repository = FakeNetWorthRepository()
        ..decideError = const ApiException(message: '网络连接失败');
      final journal = journalWith();
      await expectLater(
        executeNetWorthConfirmation(
          repository: repository,
          journal: journal,
          payload: payload,
        ),
        throwsA(isA<ApiException>()),
      );
      final pending = await journal.read();

      await expectLater(
        reconcileNetWorthConfirmation(
          repository: repository,
          journal: journal,
          reviewed: repository.snapshot,
          reviewedRecord: pending!,
        ),
        throwsA(
          isA<NetWorthJournalException>().having(
            (error) => error.message,
            'message',
            contains('先重试同一确认'),
          ),
        ),
      );
      expect(await journal.read(), isNotNull);
    });

    test('来源被取代后归档原记录，不发送新的确认', () async {
      final changed = buildNetWorthSnapshot(
        coverage: NetWorthCoverage.pending,
        candidates: [
          buildCandidate(
            sourceRevision: testHashB,
            pendingReason: 'source_changed',
          ),
        ],
      );
      final repository = FakeNetWorthRepository(snapshot: changed)
        ..decideError = const ApiException(message: '网络连接失败');
      final store = MemoryNetWorthDecisionStore();
      final journal = journalWith(store);
      await expectLater(
        executeNetWorthConfirmation(
          repository: repository,
          journal: journal,
          payload: payload,
        ),
        throwsA(isA<ApiException>()),
      );
      repository.decideError = const ApiException(
        message: '来源余额或确认关系已变化，请刷新后重新核对。',
        statusCode: 409,
        code: 40900,
      );
      await expectLater(
        executeNetWorthConfirmation(repository: repository, journal: journal),
        throwsA(isA<ApiException>()),
      );
      final pending = await journal.read();

      final result = await reconcileNetWorthConfirmation(
        repository: repository,
        journal: journal,
        reviewed: changed,
        reviewedRecord: pending!,
      );

      expect(result, same(changed));
      expect(await journal.read(), isNull);
      expect(repository.decideCalls, 2);
      expect(
        store.values.keys.any(
          (key) => key.startsWith('personal-ledger:net-worth-reconciled:'),
        ),
        isTrue,
      );
    });

    test('最新来源再次变化时要求重新加载，原记录保留', () async {
      final repository = FakeNetWorthRepository()
        ..decideError = const ApiException(message: '网络连接失败');
      final journal = journalWith();
      await expectLater(
        executeNetWorthConfirmation(
          repository: repository,
          journal: journal,
          payload: payload,
        ),
        throwsA(isA<ApiException>()),
      );
      repository.decideError = const ApiException(
        message: '来源余额或确认关系已变化，请刷新后重新核对。',
        statusCode: 409,
        code: 40900,
      );
      await expectLater(
        executeNetWorthConfirmation(repository: repository, journal: journal),
        throwsA(isA<ApiException>()),
      );
      final pending = await journal.read();
      final reviewed = buildNetWorthSnapshot(
        coverage: NetWorthCoverage.pending,
        candidates: [
          buildCandidate(
            sourceRevision: testHashB,
            pendingReason: 'source_changed',
          ),
        ],
      );
      repository.snapshot = buildNetWorthSnapshot(
        coverage: NetWorthCoverage.pending,
        candidates: [
          buildCandidate(
            sourceRevision: testHashB,
            decisionRevision: 1,
            pendingReason: 'source_changed',
          ),
        ],
      );

      await expectLater(
        reconcileNetWorthConfirmation(
          repository: repository,
          journal: journal,
          reviewed: reviewed,
          reviewedRecord: pending!,
        ),
        throwsA(
          isA<NetWorthJournalException>().having(
            (error) => error.message,
            'message',
            contains('再次变化'),
          ),
        ),
      );
      expect(await journal.read(), isNotNull);
    });

    test('本地记录无法写入时不发送请求', () async {
      final repository = FakeNetWorthRepository();
      final journal = journalWith(_FailingWriteStore());

      await expectLater(
        executeNetWorthConfirmation(
          repository: repository,
          journal: journal,
          payload: payload,
        ),
        throwsA(
          isA<NetWorthJournalException>().having(
            (error) => error.message,
            'message',
            contains('尚未发送'),
          ),
        ),
      );
      expect(repository.decideCalls, 0);
    });

    test('成功后清除本地记录失败时保留记录并报错', () async {
      final repository = FakeNetWorthRepository();
      final store = _FailingRemoveStore();
      final journal = journalWith(store);

      await expectLater(
        executeNetWorthConfirmation(
          repository: repository,
          journal: journal,
          payload: payload,
        ),
        throwsA(isA<NetWorthJournalException>()),
      );
      expect(await journal.read(), isNotNull);
    });

    test('本地记录损坏时阻止生成新确认', () async {
      final repository = FakeNetWorthRepository();
      final store = MemoryNetWorthDecisionStore();
      final journal = journalWith(store);
      store.values[journal.storageKey] = '{broken';

      await expectLater(
        executeNetWorthConfirmation(
          repository: repository,
          journal: journal,
          payload: payload,
        ),
        throwsA(
          isA<NetWorthJournalException>().having(
            (error) => error.message,
            'message',
            contains('无法读取'),
          ),
        ),
      );
      expect(repository.decideCalls, 0);
    });
  });
}

class _FailingWriteStore extends MemoryNetWorthDecisionStore {
  @override
  Future<void> write(String key, String value) async {
    throw StateError('quota');
  }
}

class _FailingRemoveStore extends MemoryNetWorthDecisionStore {
  @override
  Future<void> remove(String key) async {
    throw StateError('quota');
  }
}
