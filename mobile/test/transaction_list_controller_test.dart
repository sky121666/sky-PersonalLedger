import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/transactions/application/transaction_list_controller.dart';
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
  test('切换条件后不沿用其他条件下的金额与可操作账单', () async {
    final repository = _ControlledRepository();
    final controller = _controller(repository);
    final first = controller.refresh();
    repository.requests.single.complete(
      _result('old', TransactionType.expense),
    );
    await first;
    expect(controller.state.items.single.id, 'old');
    final second = controller.updateFilters(type: TransactionType.income);
    expect(controller.state.items, isEmpty);
    expect(controller.state.total, 0);
    repository.requests.last.completeError(Exception('offline'));
    await second;
    expect(controller.state.errorMessage, isNotNull);
    expect(controller.state.items, isEmpty);
  });

  test(
    'late results cannot replace a newer income filter or its loading state',
    () async {
      final repository = _ControlledRepository();
      final controller = _controller(repository);
      final oldLoad = controller.refresh();
      final incomeLoad = controller.updateFilters(type: TransactionType.income);
      repository.requests[1].complete(
        _result('income', TransactionType.income),
      );
      await incomeLoad;
      repository.requests[0].complete(
        _result('expense', TransactionType.expense),
      );
      await oldLoad;

      expect(controller.state.type, TransactionType.income);
      expect(controller.state.items.single.id, 'income');
      expect(controller.state.isLoading, isFalse);
      expect(controller.state.errorMessage, isNull);
    },
  );

  test('old pagination cannot append to a new filter and pagination waits for refresh', () async {
    final repository = _ControlledRepository();
    final controller = _controller(repository);
    final firstLoad = controller.refresh();
    repository.requests[0].complete(
      _result('first', TransactionType.expense, total: 40),
    );
    await firstLoad;
    final more = controller.loadMore();
    expect(repository.queries[1].page, 2);
    final filtered = controller.updateFilters(type: TransactionType.income);
    await controller.loadMore();
    expect(repository.requests, hasLength(3));
    repository.requests[2].complete(
      _result('income', TransactionType.income, total: 40),
    );
    await filtered;
    repository.requests[1].complete(
      _result('old-page-two', TransactionType.expense, page: 2, total: 40),
    );
    await more;

    expect(controller.state.items.map((item) => item.id), ['income']);
    expect(controller.state.page, 1);
    final incomeMore = controller.loadMore();
    expect(repository.queries.last.type, TransactionType.income);
    expect(repository.queries.last.page, 2);
    repository.requests.last.complete(
      _result('income-two', TransactionType.income, page: 2, total: 40),
    );
    await incomeMore;
    expect(controller.state.items.map((item) => item.id), [
      'income',
      'income-two',
    ]);
  });

  test(
    'a keyword change rejects the old response before the debounce expires',
    () async {
      final repository = _ControlledRepository();
      final controller = _controller(repository);
      final firstLoad = controller.refresh();
      controller.updateKeyword('coffee');
      repository.requests[0].complete(
        _result('unfiltered', TransactionType.expense),
      );
      await firstLoad;
      expect(controller.state.items, isEmpty);
      await controller.loadMore();
      expect(repository.requests, hasLength(1));
      await Future<void>.delayed(const Duration(milliseconds: 350));
      expect(repository.queries.last.keyword, 'coffee');
      repository.requests.last.complete(
        _result('coffee', TransactionType.expense),
      );
      await Future<void>.delayed(Duration.zero);
      expect(controller.state.items.single.id, 'coffee');
    },
  );

  test('an obsolete failure cannot replace the latest results or escape after disposal', () async {
    final repository = _ControlledRepository();
    final scope = ProviderContainer.test(
      overrides: [transactionRepositoryProvider.overrideWithValue(repository)],
    );
    scope.listen(transactionListControllerProvider, (_, _) {});
    final controller = scope.read(transactionListControllerProvider.notifier);
    final oldLoad = controller.refresh();
    final newLoad = controller.updateFilters(type: TransactionType.income);
    repository.requests[1].complete(_result('income', TransactionType.income));
    await newLoad;
    repository.requests[0].completeError(Exception('old network failure'));
    await oldLoad;
    expect(controller.state.errorMessage, isNull);
    expect(controller.state.items.single.id, 'income');

    final pending = controller.refresh();
    scope.dispose();
    repository.requests.last.complete(_result('late', TransactionType.expense));
    await expectLater(pending, completes);
  });
}

TransactionListResult _result(
  String id,
  TransactionType type, {
  int page = 1,
  int total = 1,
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
