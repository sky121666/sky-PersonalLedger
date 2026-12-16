import 'dart:async';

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
    NotifierProvider<AccountListController, AsyncValue<AccountListResult>>(
      AccountListController.new,
    );

class AccountListController extends Notifier<AsyncValue<AccountListResult>> {
  @override
  AsyncValue<AccountListResult> build() {
    ref.watch(accountRepositoryProvider);
    _creation = ref.watch(accountCreationIntentProvider);
    unawaited(_fetch());
    return const AsyncLoading();
  }

  late AccountCreationIntent _creation;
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
    if (!ref.mounted) return;
    state = const AsyncValue.loading();
    await _fetch();
  }

  Future<void> _fetch() async {
    final lifecycle = ref;
    final generation = ++_loadGeneration;
    final result = await AsyncValue.guard(
      () => ref.read(accountRepositoryProvider).list(),
    );
    if (lifecycle.mounted && generation == _loadGeneration) state = result;
  }

  /// 创建账户并刷新列表。
  Future<void> create(CreateAccountRequest request) async {
    final lifecycle = ref;
    final intent = _creation;
    if (intent.saving) {
      throw const ApiException(message: '账户创建正在提交，请稍候');
    }
    // Restoration may replace repositories, but only an authenticated session
    // change replaces the immutable creation intent.
    final repository = ref.read(accountRepositoryProvider);
    final original =
        intent.request ??
        request.withIdempotencyKey(
          request.idempotencyKey ?? newAccountCreationKey(),
        );
    intent.request = original;
    final attempt = ++intent.attempt;
    intent.saving = true;
    try {
      await repository.create(original);
      intent.complete();
      if (lifecycle.mounted) await load();
    } on ApiException catch (error) {
      if (attempt == 1 && [400, 404, 422].contains(error.statusCode)) {
        intent.complete();
      }
      intent.terminal =
          error.statusCode == 409 && [40903, 40913].contains(error.code);
      rethrow;
    } finally {
      intent.saving = false;
    }
  }

  /// 更新账户并刷新列表。
  Future<void> update(String id, UpdateAccountRequest request) async {
    final lifecycle = ref;
    await ref.read(accountRepositoryProvider).update(id, request);
    if (lifecycle.mounted) await load();
  }

  /// 切换账户归档状态并刷新列表。
  Future<void> archive(Account account) async {
    final lifecycle = ref;
    await ref
        .read(accountRepositoryProvider)
        .archive(account.id, !account.isArchived);
    if (lifecycle.mounted) await load();
  }

  /// 删除账户并刷新列表。
  Future<void> delete(String id) async {
    final lifecycle = ref;
    await ref.read(accountRepositoryProvider).delete(id);
    if (lifecycle.mounted) await load();
  }

  /// 更新账户排序并刷新列表。
  Future<void> updateSort(List<String> ids) async {
    final lifecycle = ref;
    await ref.read(accountRepositoryProvider).updateSort(ids);
    if (lifecycle.mounted) await load();
  }
}
