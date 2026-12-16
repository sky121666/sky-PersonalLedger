import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/transactions/application/transaction_list_controller.dart';
import 'package:personal_ledger/features/transactions/data/transaction_filters.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';

TransactionListController _controller(TransactionRepository repository) {
  final scope = ProviderContainer.test(
    overrides: [transactionRepositoryProvider.overrideWithValue(repository)],
  );
  scope.listen(transactionListControllerProvider, (_, _) {});
  return scope.read(transactionListControllerProvider.notifier);
}

void main() {
  test(
    'applyFilters sends every condition and requests server summary',
    () async {
      final repository = _ControlledRepository();
      final controller = _controller(repository);

      final load = controller.applyFilters(
        TransactionFilters(
          keyword: '午餐',
          type: TransactionType.expense,
          accountId: 'wallet',
          categoryId: 'food',
          memberId: 'm1',
          tagName: '周末',
          startDate: DateTime(2026, 10, 1),
          endDate: DateTime(2026, 10, 31),
          minAmount: 1,
          maxAmount: 99,
          statistics: true,
        ),
      );
      final query = repository.queries.single;
      expect(query.page, 1);
      expect(query.statistics, isTrue);
      expect(query.withSummary, isTrue);
      expect(query.type, TransactionType.expense);
      expect(query.keyword, '午餐');
      expect(query.memberId, 'm1');
      expect(query.tagName, '周末');
      expect(query.minAmount, 1);
      expect(query.maxAmount, 99);

      final params = query.toQueryParameters();
      expect(params['scope'], 'statistics');
      expect(params['with_summary'], 'true');
      expect(params['start_date'], '2026-10-01');
      repository.requests.single.complete(_result());
      await load;
    },
  );

  test('applyFilters normalizes statistics-only constraints', () async {
    final repository = _ControlledRepository();
    final controller = _controller(repository);

    final load = controller.applyFilters(
      const TransactionFilters(
        statistics: true,
        type: TransactionType.transfer,
        includeSystem: true,
        memberId: 'm1',
        unassignedMember: true,
        categoryId: 'food',
        uncategorized: true,
      ),
    );
    final query = repository.queries.single;
    expect(query.type, TransactionType.expense);
    expect(query.includeSystem, isFalse);
    expect(query.memberId, isNull);
    expect(query.categoryId, isNull);
    repository.requests.single.complete(_result());
    await load;
  });

  test(
    'a superseded filter response cannot overwrite the latest one',
    () async {
      final repository = _ControlledRepository();
      final controller = _controller(repository);

      final stale = controller.applyFilters(
        const TransactionFilters(type: TransactionType.expense),
      );
      final latest = controller.applyFilters(
        const TransactionFilters(type: TransactionType.income),
      );
      repository.requests[1].complete(
        _result(id: 'income', type: TransactionType.income),
      );
      await latest;
      repository.requests[0].complete(
        _result(id: 'expense', type: TransactionType.expense),
      );
      await stale;

      expect(controller.state.type, TransactionType.income);
      expect(controller.state.items.single.id, 'income');
      expect(controller.state.isLoading, isFalse);
      expect(controller.state.errorMessage, isNull);
    },
  );

  test(
    'statistics mode keeps scope and type when filters are cleared',
    () async {
      final repository = _ControlledRepository();
      final controller = _controller(repository);

      final seeded = controller.applyFilters(
        TransactionFilters(
          statistics: true,
          type: TransactionType.income,
          keyword: '工资',
          categoryId: 'salary',
          startDate: DateTime(2026, 10, 1),
        ),
      );
      repository.requests[0].complete(_result());
      await seeded;

      final cleared = controller.clearFilters();
      final query = repository.queries[1];
      expect(query.statistics, isTrue);
      expect(query.withSummary, isTrue);
      expect(query.type, TransactionType.income);
      expect(query.keyword, isEmpty);
      expect(query.categoryId, isNull);
      expect(query.startDate, isNull);
      repository.requests[1].complete(_result());
      await cleared;
      expect(controller.state.filters.statistics, isTrue);
      expect(controller.state.type, TransactionType.income);
      // 只剩统计口径本身及其必需的收支类型。
      expect(controller.state.filters.count, 1);
      expect(controller.state.filters.keyword, isEmpty);
    },
  );

  test('ledger mode clearing removes every condition', () async {
    final repository = _ControlledRepository();
    final controller = _controller(repository);

    final seeded = controller.applyFilters(
      const TransactionFilters(
        type: TransactionType.expense,
        keyword: '午餐',
        accountId: 'wallet',
      ),
    );
    repository.requests[0].complete(_result());
    await seeded;

    final cleared = controller.clearFilters();
    final query = repository.queries[1];
    expect(query.statistics, isFalse);
    expect(query.type, isNull);
    expect(query.keyword, isEmpty);
    expect(query.accountId, isNull);
    repository.requests[1].complete(_result());
    await cleared;
    expect(controller.state.filters.isEmpty, isTrue);
    expect(controller.state.hasActiveFilter, isFalse);
  });

  test('keyword updates keep the other conditions', () async {
    final repository = _ControlledRepository();
    final controller = _controller(repository);

    final seeded = controller.applyFilters(
      const TransactionFilters(memberId: 'm1', tagName: 'trip', minAmount: 5),
    );
    repository.requests[0].complete(_result());
    await seeded;

    controller.updateKeyword('咖啡');
    expect(controller.state.keyword, '咖啡');
    await Future<void>.delayed(const Duration(milliseconds: 350));
    final query = repository.queries.last;
    expect(query.keyword, '咖啡');
    expect(query.memberId, 'm1');
    expect(query.tagName, 'trip');
    expect(query.minAmount, 5);
    repository.requests.last.complete(_result());
    await Future<void>.delayed(Duration.zero);
    expect(controller.state.keyword, '咖啡');
  });

  test('summary exposes full-result count and amount for the scope', () async {
    final repository = _ControlledRepository();
    final controller = _controller(repository);

    final load = controller.applyFilters(
      const TransactionFilters(statistics: true, type: TransactionType.expense),
    );
    repository.requests.single.complete(
      _result(
        total: 42,
        summary: const TransactionSummary(income: 100, expense: 60, net: 40),
      ),
    );
    await load;

    expect(controller.state.summaryCount, 42);
    expect(controller.state.summaryAmount, 60);
    expect(controller.state.summary, isNotNull);

    final incomeLoad = controller.applyFilters(
      const TransactionFilters(statistics: true, type: TransactionType.income),
    );
    repository.requests.last.complete(
      _result(
        total: 7,
        summary: const TransactionSummary(income: 100, expense: 60, net: 40),
      ),
    );
    await incomeLoad;
    expect(controller.state.summaryCount, 7);
    expect(controller.state.summaryAmount, 100);
  });

  test('pagination keeps the applied filters and appends results', () async {
    final repository = _ControlledRepository();
    final controller = _controller(repository);

    final first = controller.applyFilters(
      const TransactionFilters(type: TransactionType.expense, keyword: '咖啡'),
    );
    repository.requests[0].complete(
      _result(id: 'first', type: TransactionType.expense, total: 30),
    );
    await first;

    final more = controller.loadMore();
    final query = repository.queries[1];
    expect(query.page, 2);
    expect(query.type, TransactionType.expense);
    expect(query.keyword, '咖啡');
    repository.requests[1].complete(
      _result(id: 'second', type: TransactionType.expense, page: 2, total: 30),
    );
    await more;
    expect(controller.state.items.map((item) => item.id), ['first', 'second']);
  });

  test(
    'scoped family controller is independent from the default one',
    () async {
      final repository = _ControlledRepository();
      final container = ProviderContainer(
        overrides: [
          transactionRepositoryProvider.overrideWithValue(repository),
        ],
      );
      addTearDown(container.dispose);
      container.listen(transactionListControllerProvider, (_, _) {});
      final initial = const TransactionFilters(type: TransactionType.income);
      final scoped = scopedTransactionListControllerProvider(initial);
      container.listen(scoped, (_, _) {});
      await Future<void>.value();
      expect(repository.queries, hasLength(2));
      expect(repository.queries[0].type, isNull);
      expect(repository.queries[1].type, TransactionType.income);

      repository.requests[0].complete(_result(id: 'default'));
      repository.requests[1].complete(
        _result(id: 'scoped', type: TransactionType.income),
      );
      await Future<void>.delayed(Duration.zero);

      final scopedLoad = container
          .read(scoped.notifier)
          .applyFilters(
            const TransactionFilters(type: TransactionType.expense),
          );
      expect(repository.queries.last.type, TransactionType.expense);
      repository.requests.last.complete(
        _result(id: 'scoped-expense', type: TransactionType.expense),
      );
      await scopedLoad;

      expect(container.read(scoped).items.single.id, 'scoped-expense');
      expect(container.read(transactionListControllerProvider).type, isNull);
      expect(
        container.read(transactionListControllerProvider).items.single.id,
        'default',
      );
    },
  );
}

TransactionListResult _result({
  String id = 'tx',
  TransactionType type = TransactionType.expense,
  int page = 1,
  int total = 1,
  TransactionSummary? summary,
}) {
  return TransactionListResult(
    list: [
      TransactionItem(
        id: id,
        type: type,
        amount: 10,
        accountId: 'wallet',
        transactionDate: DateTime(2026, 9, 8),
      ),
    ],
    total: total,
    page: page,
    pageSize: 20,
    summary: summary,
  );
}

class _ControlledRepository implements TransactionRepository {
  final queries = <TransactionListQuery>[];
  final requests = <Completer<TransactionListResult>>[];

  @override
  Future<TransactionListResult> list(TransactionListQuery query) {
    queries.add(query);
    final request = Completer<TransactionListResult>();
    requests.add(request);
    return request.future;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
