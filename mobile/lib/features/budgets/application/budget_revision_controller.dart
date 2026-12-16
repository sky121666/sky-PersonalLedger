import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../data/budget_repository.dart';

final budgetRevisionControllerProvider =
    NotifierProvider<BudgetRevisionController, PendingBudgetRevision?>(
      BudgetRevisionController.new,
    );

class PendingBudgetRevision {
  const PendingBudgetRevision({required this.request, this.saving = false});

  final BudgetRevisionRequest request;
  final bool saving;
}

class BudgetRevisionController extends Notifier<PendingBudgetRevision?> {
  @override
  PendingBudgetRevision? build() {
    ref.watch(ledgerSessionRevisionProvider);
    return null;
  }

  Future<BudgetRevision> submit([BudgetRevisionRequest? request]) async {
    if (state?.saving == true) {
      throw const ApiException(message: '预算变更正在确认中，请稍候');
    }
    if (state != null && request != null) {
      throw const ApiException(message: '请先重试确认上次预算变更');
    }
    final original = state?.request ?? request;
    if (original == null) {
      throw const ApiException(message: '没有待确认的预算变更');
    }
    final lifecycle = ref;
    final repository = ref.read(budgetRepositoryProvider);
    state = PendingBudgetRevision(request: original, saving: true);
    try {
      final saved = await repository.saveRevision(original);
      if (lifecycle.mounted) state = null;
      return saved;
    } catch (error) {
      if (lifecycle.mounted) {
        final definitive =
            error is ApiException &&
            error.statusCode != null &&
            error.statusCode! >= 400 &&
            error.statusCode! < 500;
        state = definitive ? null : PendingBudgetRevision(request: original);
      }
      rethrow;
    }
  }
}

String budgetWriteErrorMessage(Object error) {
  if (error is ApiException) {
    if (error.code == 40916) {
      return '预算已在其他位置更新，请刷新后重新选择生效月份';
    }
    if (error.code == 40917) {
      return '该预算已启用按月版本，请刷新后按生效月份设置';
    }
    if (error.statusCode != null &&
        error.statusCode! >= 400 &&
        error.statusCode! < 500) {
      return error.message;
    }
  }
  return '预算变更结果尚未确认，请重试原变更';
}
