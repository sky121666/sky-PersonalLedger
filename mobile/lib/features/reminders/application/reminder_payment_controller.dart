import 'dart:math';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import '../data/reminder_repository.dart';

final reminderPaymentControllerProvider =
    NotifierProvider<
      ReminderPaymentController,
      Map<String, PendingReminderPayment>
    >(ReminderPaymentController.new);

class ReminderPaymentRequest {
  const ReminderPaymentRequest({
    required this.amount,
    this.accountId,
    this.principalAmount,
    this.interestAmount,
    this.idempotencyKey,
    this.spendingPolicyVersion = 0,
    this.principalSpendingMode,
    this.interestSpendingMode,
  });

  factory ReminderPaymentRequest.newPayment({
    required double amount,
    required String? accountId,
    required double? principalAmount,
    required double? interestAmount,
    required String? principalSpendingMode,
    required String interestSpendingMode,
  }) {
    if (!amount.isFinite ||
        amount <= 0 ||
        !(principalAmount ?? 0).isFinite ||
        (principalAmount ?? 0) < 0 ||
        !(interestAmount ?? 0).isFinite ||
        (interestAmount ?? 0) < 0) {
      throw const ApiException(message: '请输入有效金额', statusCode: 400);
    }
    final total = (amount * 100).round();
    var principal = ((principalAmount ?? 0) * 100).round();
    var interest = ((interestAmount ?? 0) * 100).round();
    if (total <= 0) {
      throw const ApiException(message: '付款金额至少为 ¥0.01', statusCode: 400);
    }
    if (principal == 0 && interest == 0) {
      principal = total;
    } else if (principal == 0) {
      principal = total - interest;
    } else if (interest == 0) {
      interest = total - principal;
    }
    if (principal < 0 || interest < 0 || principal + interest != total) {
      throw const ApiException(message: '本金+利息必须等于还款金额', statusCode: 400);
    }
    return ReminderPaymentRequest(
      amount: total / 100,
      accountId: accountId,
      principalAmount: principal / 100,
      interestAmount: interest / 100,
      spendingPolicyVersion: 1,
      principalSpendingMode: principalSpendingMode,
      interestSpendingMode: interestSpendingMode,
    );
  }

  final double amount;
  final String? accountId;
  final double? principalAmount;
  final double? interestAmount;
  final String? idempotencyKey;
  final int spendingPolicyVersion;
  final String? principalSpendingMode;
  final String? interestSpendingMode;

  double? get consumptionAmount {
    if (spendingPolicyVersion == 0) return amount;
    if (spendingPolicyVersion != 1 ||
        !const ['repayment', 'on_payment'].contains(principalSpendingMode) ||
        !const [
          'new_expense',
          'already_recorded',
        ].contains(interestSpendingMode)) {
      return null;
    }
    return ((principalSpendingMode == 'on_payment'
                ? ((principalAmount ?? 0) * 100).round()
                : 0) +
            (interestSpendingMode == 'new_expense'
                ? ((interestAmount ?? 0) * 100).round()
                : 0)) /
        100;
  }

  ReminderPaymentRequest withKey(String key) => ReminderPaymentRequest(
    amount: amount,
    accountId: accountId,
    principalAmount: principalAmount,
    interestAmount: interestAmount,
    idempotencyKey: key,
    spendingPolicyVersion: spendingPolicyVersion,
    principalSpendingMode: principalSpendingMode,
    interestSpendingMode: interestSpendingMode,
  );
}

class PendingReminderPayment {
  const PendingReminderPayment({
    required this.request,
    this.saving = false,
    this.uncertain = false,
  });

  final ReminderPaymentRequest request;
  final bool saving;
  final bool uncertain;
}

/// Retains the original intent across route changes and data refreshes.
/// Authentication changes replace this provider; process restarts do not restore it.
class ReminderPaymentController
    extends Notifier<Map<String, PendingReminderPayment>> {
  @override
  Map<String, PendingReminderPayment> build() {
    ref.watch(ledgerSessionRevisionProvider);
    return const {};
  }

  Future<void> submit(String id, [ReminderPaymentRequest? request]) async {
    final previous = state[id];
    if (previous?.saving == true) {
      throw const ApiException(message: '付款正在确认中，请稍候');
    }
    if (previous == null && request == null) {
      throw const ApiException(message: '没有待确认的付款');
    }
    final original =
        previous?.request ??
        request!.withKey(request.idempotencyKey ?? _newPaymentKey());
    // Capture the repository before any await so a changed session cannot send
    // an old intent using the next ledger's client.
    final lifecycle = ref;
    final repository = ref.read(reminderRepositoryProvider);
    state = Map.unmodifiable({
      ...state,
      id: PendingReminderPayment(
        request: original,
        saving: true,
        uncertain: previous?.uncertain ?? false,
      ),
    });
    try {
      final saved = await repository.recordPayment(
        id,
        amount: original.amount,
        accountId: original.accountId,
        principalAmount: original.principalAmount,
        interestAmount: original.interestAmount,
        idempotencyKey: original.idempotencyKey,
        spendingPolicyVersion: original.spendingPolicyVersion,
        principalSpendingMode: original.principalSpendingMode,
        interestSpendingMode: original.interestSpendingMode,
      );
      if (saved == null || saved.id.isEmpty) {
        throw const FormatException('付款响应缺少记录编号，请重试确认原付款');
      }
      if (lifecycle.mounted) _remove(id);
    } catch (error) {
      if (lifecycle.mounted) {
        final status = error is ApiException ? error.statusCode : null;
        final rejected =
            status != null && status >= 400 && status < 500 && status != 408;
        if (previous?.uncertain != true && rejected) {
          _remove(id);
        } else {
          state = Map.unmodifiable({
            ...state,
            id: PendingReminderPayment(request: original, uncertain: true),
          });
        }
      }
      rethrow;
    }
  }

  void _remove(String id) {
    state = Map.unmodifiable({...state}..remove(id));
  }
}

String _newPaymentKey() {
  final random = Random.secure();
  final bytes = List<int>.generate(16, (_) => random.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = bytes
      .map((value) => value.toRadixString(16).padLeft(2, '0'))
      .join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-'
      '${hex.substring(16, 20)}-${hex.substring(20)}';
}
