import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_exception.dart';
import '../../../core/network/idempotency_key.dart';
import '../../../core/storage/pending_write_store.dart';
import '../../transactions/application/ledger_refresh.dart';
import '../data/debt_models.dart';
import '../data/debt_money.dart';
import '../data/debt_repository.dart';

const Object _unset = Object();

class PendingDebtCommand {
  const PendingDebtCommand({
    required this.command,
    required this.key,
    required this.attempt,
    this.restored = false,
    this.confirmed = false,
  });

  final DebtCommand command;
  final String key;
  final int attempt;

  /// 是否由本地待确认记录恢复（应用重开或重新读取）。
  final bool restored;

  /// 服务端已确认，但本地记录尚未清理成功。
  final bool confirmed;

  PendingDebtCommand copyWith({int? attempt, bool? restored, bool? confirmed}) {
    return PendingDebtCommand(
      command: command,
      key: key,
      attempt: attempt ?? this.attempt,
      restored: restored ?? this.restored,
      confirmed: confirmed ?? this.confirmed,
    );
  }

  String get label => switch (command.kind) {
    'plan' => '新建计划',
    'payment' => '登记付款',
    'allocation' => '付款分配',
    'interest' => '利息入账',
    'reversal' => '纠错撤销',
    _ => '分期操作',
  };

  int? get amountCents => switch (command) {
    DebtPlanCommand(:final openingCents) => openingCents,
    DebtPaymentCommand(:final amountCents) => amountCents,
    DebtInterestCommand(:final amountCents) => amountCents,
    DebtAllocationCommand() => null,
    DebtReversalCommand() => null,
  };
}

class DebtState {
  const DebtState({
    this.capabilities,
    this.accounts = const [],
    this.plans = const [],
    this.operations = const [],
    this.accountId = '',
    this.planId = '',
    this.standaloneOnly = false,
    this.loading = false,
    this.loaded = false,
    this.error,
    this.hasMore = false,
    this.historyLoading = false,
    this.historyError,
    this.pending,
    this.saving = false,
    this.writeError,
    this.storageBlocked = false,
  });

  final DebtCapabilities? capabilities;
  final List<DebtAccount> accounts;
  final List<DebtPlan> plans;
  final List<DebtOperation> operations;
  final String accountId;
  final String planId;
  final bool standaloneOnly;
  final bool loading;
  final bool loaded;
  final String? error;
  final bool hasMore;
  final bool historyLoading;
  final String? historyError;
  final PendingDebtCommand? pending;
  final bool saving;
  final String? writeError;

  /// 待确认记录损坏、读取失败或清理失败时，暂停新的财务写入。
  final bool storageBlocked;

  bool get supported => capabilities?.supported == true;
  bool get canWrite =>
      supported &&
      loaded &&
      !loading &&
      error == null &&
      !saving &&
      pending == null &&
      !storageBlocked;

  List<DebtAccount> get managedAccounts =>
      accounts.where((account) => account.isManaged).toList();

  DebtAccount? get scopedAccount {
    for (final account in accounts) {
      if (account.id == accountId) {
        return account;
      }
    }
    return null;
  }

  List<DebtPlan> get visiblePlans {
    if (accountId.isEmpty) {
      return standaloneOnly
          ? plans.where((plan) => plan.isStandalone).toList()
          : plans;
    }
    return plans.where((plan) => plan.accountId == accountId).toList();
  }

  List<DebtOperation> get visibleOperations {
    if (!standaloneOnly) {
      return operations;
    }
    return operations
        .where((operation) => operation.standalonePlanId != null)
        .toList();
  }

  int get principalCents => visiblePlans.fold(
    0,
    (sum, plan) => sum + debtCentsOf(plan.principalBalance),
  );

  int get interestCents => visiblePlans.fold(
    0,
    (sum, plan) => sum + debtCentsOf(plan.interestBalance),
  );

  int get paidCents => visiblePlans.fold(
    0,
    (sum, plan) =>
        sum + debtCentsOf(plan.principalPaid) + debtCentsOf(plan.interestPaid),
  );

  DebtBalanceBreakdown? get balanceBreakdown {
    final account = scopedAccount;
    if (account == null || !account.isManaged) {
      return null;
    }
    return DebtBalanceBreakdown.from(
      balanceCents: debtCentsOf(account.currentBalance),
      principalCents: principalCents,
      interestCents: interestCents,
      unplannedCents: debtCentsOf(account.unplannedDebt),
      unappliedCents: debtCentsOf(account.unappliedPayment),
    );
  }

  DebtState copyWith({
    DebtCapabilities? capabilities,
    List<DebtAccount>? accounts,
    List<DebtPlan>? plans,
    List<DebtOperation>? operations,
    String? accountId,
    String? planId,
    bool? standaloneOnly,
    bool? loading,
    bool? loaded,
    Object? error = _unset,
    bool? hasMore,
    bool? historyLoading,
    Object? historyError = _unset,
    Object? pending = _unset,
    bool? saving,
    Object? writeError = _unset,
    bool? storageBlocked,
  }) {
    return DebtState(
      capabilities: capabilities ?? this.capabilities,
      accounts: accounts ?? this.accounts,
      plans: plans ?? this.plans,
      operations: operations ?? this.operations,
      accountId: accountId ?? this.accountId,
      planId: planId ?? this.planId,
      standaloneOnly: standaloneOnly ?? this.standaloneOnly,
      loading: loading ?? this.loading,
      loaded: loaded ?? this.loaded,
      error: identical(error, _unset) ? this.error : error as String?,
      hasMore: hasMore ?? this.hasMore,
      historyLoading: historyLoading ?? this.historyLoading,
      historyError: identical(historyError, _unset)
          ? this.historyError
          : historyError as String?,
      pending: identical(pending, _unset)
          ? this.pending
          : pending as PendingDebtCommand?,
      saving: saving ?? this.saving,
      writeError: identical(writeError, _unset)
          ? this.writeError
          : writeError as String?,
      storageBlocked: storageBlocked ?? this.storageBlocked,
    );
  }
}

class DebtWorkspaceController extends Notifier<DebtState> {
  @override
  DebtState build() {
    _workspaceKey = Object();
    _onLedgerChanged = ref.watch(ledgerMutationRefreshProvider);
    _repository = ref.watch(debtRepositoryProvider);
    _store = ref.watch(pendingWriteStoreProvider('debt'));
    _restoring = false;
    return const DebtState();
  }

  late Object _workspaceKey;
  Object get workspaceKey => _workspaceKey;

  late DebtRepository _repository;
  late PendingWriteStore _store;
  late void Function() _onLedgerChanged;

  int _generation = 0;
  int _historyGeneration = 0;
  bool _restoring = false;

  /// 启动时先恢复待确认记录，再加载只读数据；绝不自动重发。
  Future<void> start() async {
    final lifecycle = ref;
    state = state.copyWith(loading: true);
    await restorePending();
    if (lifecycle.mounted) await load();
  }

  /// 只从本地读取待确认记录，供重开或手动重新读取使用。
  Future<void> restorePending() async {
    final lifecycle = ref;
    if (_restoring || state.saving) {
      return;
    }
    _restoring = true;
    try {
      Map<String, dynamic>? record;
      try {
        record = await _store.read();
      } catch (_) {
        if (!lifecycle.mounted) return;
        state = state.copyWith(
          storageBlocked: true,
          writeError: '无法读取待确认记录，新的财务操作已暂停。',
        );
        return;
      }
      if (!lifecycle.mounted) return;
      if (record == null) {
        if (state.storageBlocked) {
          state = state.copyWith(
            pending: null,
            storageBlocked: false,
            writeError: null,
          );
        }
        return;
      }
      try {
        final restored = decodePendingDebt(record);
        state = state.copyWith(
          pending: restored,
          storageBlocked: false,
          writeError: null,
        );
      } catch (_) {
        state = state.copyWith(
          storageBlocked: true,
          writeError: '待确认记录无法核对，新的财务操作已暂停。',
        );
      }
    } finally {
      if (lifecycle.mounted) _restoring = false;
    }
  }

  Future<void> load({
    String? accountId,
    String? planId,
    bool? standaloneOnly,
  }) async {
    final lifecycle = ref;
    final nextAccount = accountId ?? state.accountId;
    final nextPlan = planId ?? state.planId;
    final nextStandalone = standaloneOnly ?? state.standaloneOnly;
    final generation = ++_generation;
    _historyGeneration++;
    final changed =
        nextAccount != state.accountId ||
        nextPlan != state.planId ||
        nextStandalone != state.standaloneOnly;
    state = state.copyWith(
      accountId: nextAccount,
      operations: changed ? const [] : state.operations,
      hasMore: false,
      historyLoading: false,
      planId: nextPlan,
      standaloneOnly: nextStandalone,
      loading: true,
      error: null,
      historyError: null,
    );
    try {
      final capabilities = await _repository.capabilities();
      if (!lifecycle.mounted || generation != _generation) return;
      var accounts = const <DebtAccount>[];
      var plans = const <DebtPlan>[];
      var operations = const <DebtOperation>[];
      if (capabilities.supported) {
        final results = await Future.wait<Object>([
          _repository.accounts(),
          _repository.plans(),
          _repository.operations(
            accountId: nextAccount,
            planId: nextPlan,
            standaloneOnly: nextStandalone,
          ),
        ]);
        accounts = results[0] as List<DebtAccount>;
        plans = results[1] as List<DebtPlan>;
        operations = results[2] as List<DebtOperation>;
      }
      if (!lifecycle.mounted || generation != _generation) {
        return;
      }
      state = state.copyWith(
        capabilities: capabilities,
        accounts: accounts,
        plans: plans,
        operations: operations,
        loading: false,
        loaded: true,
        error: null,
        hasMore: capabilities.operationHistory && operations.length == 100,
        historyError: null,
      );
    } catch (error) {
      if (!lifecycle.mounted || generation != _generation) {
        return;
      }
      state = state.copyWith(
        loading: false,
        loaded: state.loaded && state.supported,
        error: _message(error, fallback: '分期数据加载失败'),
      );
    }
  }

  Future<void> loadMore() async {
    final lifecycle = ref;
    final last = state.operations.isEmpty ? null : state.operations.last.id;
    if (!state.hasMore ||
        state.loading ||
        state.historyLoading ||
        last == null) {
      return;
    }
    final generation = ++_historyGeneration;
    state = state.copyWith(historyLoading: true, historyError: null);
    try {
      final page = await _repository.operations(
        accountId: state.accountId,
        planId: state.planId,
        standaloneOnly: state.standaloneOnly,
        before: last,
      );
      if (!lifecycle.mounted || generation != _historyGeneration) {
        return;
      }
      final seen = state.operations.map((operation) => operation.id).toSet();
      final merged = [
        ...state.operations,
        ...page.where((operation) => !seen.contains(operation.id)),
      ];
      state = state.copyWith(
        operations: merged,
        hasMore: page.length == 100,
        historyLoading: false,
      );
    } catch (error) {
      if (!lifecycle.mounted || generation != _historyGeneration) {
        return;
      }
      state = state.copyWith(
        historyLoading: false,
        historyError: _message(error, fallback: '更早凭证加载失败，请重试'),
      );
    }
  }

  Future<DebtOperationDetails> details(String operationId) {
    return _repository.operationDetails(operationId);
  }

  /// 只清理提示，不改变待确认记录与财务结果。
  void clearWriteError() {
    if (state.writeError != null) {
      state = state.copyWith(writeError: null);
    }
  }

  Future<bool> execute(DebtCommand command) async {
    if (state.saving ||
        state.pending != null ||
        state.loading ||
        state.error != null) {
      return false;
    }
    if (state.storageBlocked) {
      state = state.copyWith(writeError: '待确认记录未核对，尚未发送。请先重新读取。');
      return false;
    }
    if (!state.supported) {
      state = state.copyWith(writeError: '当前服务未确认支持分期操作，尚未发送');
      return false;
    }
    final pending = PendingDebtCommand(
      command: command,
      key: newIdempotencyKey(),
      attempt: 0,
    );
    return _attempt(pending, first: true);
  }

  Future<bool> retryPending() async {
    final pending = state.pending;
    if (pending == null) {
      state = state.copyWith(writeError: '没有待确认操作');
      return false;
    }
    if (state.storageBlocked) {
      state = state.copyWith(writeError: '待确认记录未核对，请先重新读取。');
      return false;
    }
    return _attempt(pending);
  }

  Future<bool> _attempt(
    PendingDebtCommand pending, {
    bool first = false,
  }) async {
    final lifecycle = ref;
    if (state.saving || _restoring) return false;
    state = state.copyWith(saving: true, writeError: null);
    final attempted = pending.copyWith(attempt: pending.attempt + 1);
    // 发送前锁住页面并持久化次数。重开后也能区分首次拒绝与重试拒绝。
    try {
      if (first) {
        await _store.write(encodePendingDebt(attempted));
      } else {
        final stored = await _store.read();
        if (!lifecycle.mounted) return false;
        if (stored == null ||
            stored['request_id'] != pending.key ||
            stored['attempt'] != pending.attempt ||
            stored['kind'] != pending.command.kind ||
            stored['target'] != pending.command.target ||
            jsonEncode(stored['command']) !=
                jsonEncode(pending.command.toJson())) {
          throw const PendingWriteException();
        }
        await _store.write({...stored, 'attempt': attempted.attempt});
      }
    } catch (_) {
      if (!lifecycle.mounted) return false;
      state = state.copyWith(
        saving: false,
        storageBlocked: true,
        writeError: '无法安全保存待确认记录，尚未发送。',
      );
      return false;
    }
    if (!lifecycle.mounted) return false;
    state = state.copyWith(pending: attempted);
    var sent = false;
    try {
      final capabilities = await _repository.capabilities();
      if (!capabilities.supported) {
        throw const _DebtWriteRejected('当前服务未确认支持分期操作，尚未发送');
      }
      final command = attempted.command;
      if (command is DebtPaymentCommand &&
          command.sourceKind == 'external' &&
          !capabilities.externalCashInterest &&
          command.allocations.any((part) => part.cashInterestCents > 0)) {
        throw const _DebtWriteRejected('当前服务不支持外部付款计入现金利息，尚未发送');
      }
      if (!lifecycle.mounted) return false;
      sent = true;
      final result = await _repository.send(command, attempted.key);
      if (result is! Map ||
          result['id'] is! String ||
          (result['id'] as String).trim().isEmpty) {
        throw const FormatException('未收到完整凭证，请重试原操作');
      }
      if (!lifecycle.mounted) {
        return false;
      }
      // 已确认。清理失败时保留原记录，仅可按同一幂等键再次核对。
      final cleared = await _clearQuietly(attempted.key);
      if (!lifecycle.mounted) return false;
      state = state.copyWith(
        saving: false,
        pending: cleared ? null : attempted.copyWith(confirmed: true),
        writeError: cleared ? null : '操作已确认，但本地记录尚未清除，请再次核对。',
      );
      _onLedgerChanged();
      await load();
      return true;
    } catch (error) {
      if (!lifecycle.mounted) {
        return false;
      }
      final definite = _isDefiniteRejection(error);
      // 后续被拒绝只能说明本次没成功，不能据此清除上一次的未知结果。
      if (first && definite && (sent || error is _DebtWriteRejected)) {
        // 明确未生效：可安全清除原记录并允许新的操作。
        final cleared = await _clearQuietly(attempted.key);
        if (!lifecycle.mounted) return false;
        state = state.copyWith(
          saving: false,
          pending: cleared ? null : attempted,
          storageBlocked: !cleared,
          writeError: cleared
              ? _message(error, fallback: '操作未被接受')
              : '操作未被接受，但本地记录尚未清除，请重新读取。',
        );
        return false;
      }
      // 结果不明：保留原目标、原内容与同一幂等键，等待手动确认。
      state = state.copyWith(
        saving: false,
        pending: attempted,
        writeError: _message(error, fallback: '操作结果尚未确认，请重试'),
      );
      return false;
    }
  }

  Future<bool> _clearQuietly(String requestId) async {
    try {
      await _store.clear(requestId);
      return true;
    } catch (_) {
      return false;
    }
  }
}

class _DebtWriteRejected implements Exception {
  const _DebtWriteRejected(this.message);

  final String message;

  @override
  String toString() => message;
}

bool _isDefiniteRejection(Object error) {
  if (error is _DebtWriteRejected) {
    return true;
  }
  if (error is ApiException) {
    final status = error.statusCode;
    if (status == null) {
      return false;
    }
    return status >= 400 &&
        status < 500 &&
        status != 408 &&
        status != 429 &&
        error.code != 40903;
  }
  return false;
}

String _message(Object error, {required String fallback}) {
  if (error is ApiException) {
    return error.message.isEmpty ? fallback : error.message;
  }
  if (error is DebtValidationException) {
    return error.message;
  }
  if (error is _DebtWriteRejected) {
    return error.message;
  }
  if (error is FormatException) {
    return error.message;
  }
  return fallback;
}

const int _pendingRecordVersion = 1;

/// 待确认记录：顶层必须含 `request_id`（即命令幂等键）。
Map<String, dynamic> encodePendingDebt(PendingDebtCommand pending) {
  return {
    'request_id': pending.key,
    'scope': 'debt',
    'record_version': _pendingRecordVersion,
    'kind': pending.command.kind,
    'target': pending.command.target,
    'command': pending.command.toJson(),
    'attempt': pending.attempt,
    'phase': pending.confirmed ? 'confirmed_cleanup' : 'result_unknown',
    'saved_at': DateTime.now().toUtc().toIso8601String(),
  };
}

/// 严格校验并重建原命令；无法核对时抛异常，由调用方阻断写入。
PendingDebtCommand decodePendingDebt(Map<String, dynamic> record) {
  final rawKey = record['request_id'];
  if (rawKey is! String || rawKey.trim().isEmpty) {
    throw const FormatException('待确认记录缺少请求编号');
  }
  if (record['record_version'] != _pendingRecordVersion) {
    throw const FormatException('待确认记录版本不支持');
  }
  final rawCommand = record['command'];
  if (rawCommand is! Map) {
    throw const FormatException('待确认记录缺少命令内容');
  }
  final json = Map<String, dynamic>.from(rawCommand);
  final target = record['target']?.toString() ?? '';
  final command = switch (record['kind']) {
    'plan' => _planFromRecord(json),
    'payment' => _paymentFromRecord(json),
    'allocation' => _allocationFromRecord(json, target),
    'interest' => _interestFromRecord(json, target),
    'reversal' => _reversalFromRecord(target),
    _ => throw const FormatException('待确认记录类型未知'),
  };
  final attempt = record['attempt'];
  if (record['scope'] != 'debt' ||
      attempt is! int ||
      attempt < 0 ||
      !{'confirmed_cleanup', 'result_unknown'}.contains(record['phase']) ||
      target != command.target ||
      jsonEncode(json) != jsonEncode(command.toJson())) {
    throw const FormatException('待确认记录与原操作不一致');
  }
  return PendingDebtCommand(
    command: command,
    key: rawKey,
    attempt: attempt,
    restored: true,
    confirmed: record['phase'] == 'confirmed_cleanup',
  );
}

DebtCommand _planFromRecord(Map<String, dynamic> json) {
  return DebtPlanCommand(
    name: json['name']?.toString() ?? '',
    scope: json['scope']?.toString() ?? '',
    accountId: _recordString(json['account_id']),
    originalCents: _recordCents(json['original_principal']),
    openingCents: _recordCents(json['opening_principal']),
    bookedCents: _recordCents(json['booked_interest']),
    estimatedCents: json['estimated_interest'] == null
        ? null
        : _recordCents(json['estimated_interest']),
  );
}

DebtCommand _paymentFromRecord(Map<String, dynamic> json) {
  final rawAllocations = json['allocations'];
  if (rawAllocations is! List) {
    throw const FormatException('待确认付款记录缺少分配明细');
  }
  final allocations = rawAllocations.map((raw) {
    if (raw is! Map) {
      throw const FormatException('待确认付款分配格式不正确');
    }
    return DebtPaymentPartInput(
      planId: raw['plan_id']?.toString() ?? '',
      principalCents: _recordCents(raw['principal']),
      bookedInterestCents: _recordCents(raw['booked_interest']),
      cashInterestCents: raw['cash_interest'] == null
          ? 0
          : _recordCents(raw['cash_interest']),
    );
  }).toList();
  final hasCash = allocations.any((part) => part.cashInterestCents > 0);
  return DebtPaymentCommand(
    amountCents: _recordCents(json['amount']),
    sourceKind: json['source_kind']?.toString() ?? '',
    allocations: allocations,
    unplannedCents: _recordCents(json['unplanned_amount']),
    unappliedCents: _recordCents(json['unapplied_amount']),
    accountId: _recordString(json['account_id']),
    standalonePlanId: _recordString(json['standalone_plan_id']),
    sourceAccountId: _recordString(json['source_account_id']),
    occurredAt: _recordDate(json['occurred_at']),
    // 重建时放行现金利息，是否支持由发送前的能力核对再次拦截。
    externalCashInterest: hasCash,
  );
}

DebtCommand _allocationFromRecord(Map<String, dynamic> json, String target) {
  final rawAllocations = json['allocations'];
  if (rawAllocations is! List) {
    throw const FormatException('待确认分配记录缺少分配明细');
  }
  final allocations = rawAllocations.map((raw) {
    if (raw is! Map) {
      throw const FormatException('待确认分配格式不正确');
    }
    return DebtPaymentPartInput(
      planId: raw['plan_id']?.toString() ?? '',
      principalCents: _recordCents(raw['principal']),
      bookedInterestCents: _recordCents(raw['booked_interest']),
      cashInterestCents: raw['cash_interest'] == null
          ? 0
          : _recordCents(raw['cash_interest']),
    );
  }).toList();
  return DebtAllocationCommand(
    operationId: target,
    allocations: allocations,
    unplannedCents: _recordCents(json['unplanned_amount']),
    replaceOperationId: _recordString(json['replace_operation_id']),
  );
}

DebtCommand _interestFromRecord(Map<String, dynamic> json, String target) {
  return DebtInterestCommand(
    planId: target,
    amountCents: _recordCents(json['amount']),
    occurredAt: _recordDate(json['occurred_at']),
  );
}

DebtCommand _reversalFromRecord(String target) {
  return DebtReversalCommand(target);
}

String? _recordString(Object? value) {
  final text = value?.toString();
  return text == null || text.isEmpty ? null : text;
}

int _recordCents(Object? value) {
  if (value == null) {
    throw const FormatException('待确认记录缺少金额');
  }
  if (value is num) {
    return debtCentsOf(value);
  }
  final parsed = double.tryParse(value.toString());
  if (parsed == null) {
    throw const FormatException('待确认记录金额格式不正确');
  }
  return debtCentsOf(parsed);
}

DateTime? _recordDate(Object? value) {
  final text = value?.toString();
  if (text == null || text.isEmpty) {
    return null;
  }
  final parsed = DateTime.tryParse(text);
  if (parsed == null) {
    throw const FormatException('待确认记录时间格式不正确');
  }
  return parsed.toLocal();
}

final debtWorkspaceProvider =
    NotifierProvider<DebtWorkspaceController, DebtState>(
      DebtWorkspaceController.new,
    );
