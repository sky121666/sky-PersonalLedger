import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/providers/core_providers.dart';
import '../../../core/network/api_exception.dart';
import '../data/account.dart';
import '../data/account_repository.dart';
import 'account_creation_intent.dart';

final accountRepositoryProvider = Provider<AccountRepository>((ref) {
  return AccountRepository(ref.watch(ledgerApiClientProvider));
});

final accountCreationIntentProvider = Provider<AccountCreationIntent>((ref) {
  ref.watch(ledgerSessionRevisionProvider);
  return AccountCreationIntent();
});

final accountListControllerProvider =
    StateNotifierProvider<AccountListController, AsyncValue<AccountListResult>>(
      (ref) {
        ref.watch(accountRepositoryProvider);
        final intent = ref.watch(accountCreationIntentProvider);
        return AccountListController(ref, intent)..load();
      },
    );

class AccountListController
    extends StateNotifier<AsyncValue<AccountListResult>> {
  AccountListController(this._ref, this._creation)
    : super(const AsyncValue.loading());

  final Ref _ref;
  final AccountCreationIntent _creation;
  int _loadGeneration = 0;

  CreateAccountRequest? get pendingCreation => _creation.request;
  bool get creationTerminal => _creation.terminal;
  Object get creationScope => _creation;

  void finishCreationConfirmation() {
    if (_creation.saving || !_creation.terminal) return;
    _creation.complete();
  }

  /// 加载账户列表。
  Future<void> load() async {
    if (!mounted) return;
    final generation = ++_loadGeneration;
    state = const AsyncValue.loading();
    final result = await AsyncValue.guard(
      () => _ref.read(accountRepositoryProvider).list(),
    );
    if (mounted && generation == _loadGeneration) state = result;
  }

  /// 创建账户并刷新列表。
  Future<void> create(CreateAccountRequest request) async {
    if (_creation.saving) {
      throw const ApiException(message: '账户创建正在提交，请稍候');
    }
    // Restoration may replace repositories, but only an authenticated session
    // change replaces the immutable creation intent.
    final repository = _ref.read(accountRepositoryProvider);
    final original =
        _creation.request ??
        request.withIdempotencyKey(
          request.idempotencyKey ?? newAccountCreationKey(),
        );
    _creation.request = original;
    final attempt = ++_creation.attempt;
    _creation.saving = true;
    try {
      await repository.create(original);
      _creation.complete();
      if (mounted) await load();
    } on ApiException catch (error) {
      if (attempt == 1 && [400, 404, 422].contains(error.statusCode)) {
        _creation.complete();
      }
      _creation.terminal =
          error.statusCode == 409 && [40903, 40913].contains(error.code);
      rethrow;
    } finally {
      _creation.saving = false;
    }
  }

  /// 更新账户并刷新列表。
  Future<void> update(String id, UpdateAccountRequest request) async {
    await _ref.read(accountRepositoryProvider).update(id, request);
    await load();
  }

  /// 切换账户归档状态并刷新列表。
  Future<void> archive(Account account) async {
    await _ref
        .read(accountRepositoryProvider)
        .archive(account.id, !account.isArchived);
    await load();
  }

  /// 删除账户并刷新列表。
  Future<void> delete(String id) async {
    await _ref.read(accountRepositoryProvider).delete(id);
    await load();
  }

  /// 更新账户排序并刷新列表。
  Future<void> updateSort(List<String> ids) async {
    await _ref.read(accountRepositoryProvider).updateSort(ids);
    await load();
  }
}
