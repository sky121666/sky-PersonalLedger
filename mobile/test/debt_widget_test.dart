import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/storage/pending_write_store.dart';
import 'package:personal_ledger/features/debt/application/debt_controller.dart';
import 'package:personal_ledger/features/debt/data/debt_models.dart';
import 'package:personal_ledger/features/debt/data/debt_money.dart';
import 'package:personal_ledger/features/debt/data/debt_repository.dart';
import 'package:personal_ledger/features/debt/presentation/debt_page.dart';

DebtWorkspaceController _debt(
  DebtRepository repository,
  PendingWriteStore store,
) {
  return ProviderContainer.test(
    overrides: [
      debtRepositoryProvider.overrideWithValue(repository),
      pendingWriteStoreProvider('debt').overrideWithValue(store),
    ],
  ).read(debtWorkspaceProvider.notifier);
}

void main() {
  group('DebtPage', () {
    test('响应缺少凭证不能当成功，待确认时不能用新命令覆盖', () async {
      final repo = _FakeDebtRepository()..emptyResponse = true;
      final controller = _debt(repo, MemoryPendingWriteStore());
      await controller.load();
      final command = DebtInterestCommand(planId: 'plan-1', amountCents: 1);
      expect(await controller.execute(command), isFalse);
      expect(controller.state.pending, isNotNull);
      expect(await controller.execute(command), isFalse);
      expect(repo.attempts, hasLength(1));
      repo.emptyResponse = false;
      expect(await controller.retryPending(), isTrue);
      expect(repo.attempts.last, repo.attempts.first);
      expect(controller.state.pending, isNull);
    });
    testWidgets('能力未开放时如实提示，不展示写入入口', (tester) async {
      final repository = _FakeDebtRepository(
        capabilitiesValue: const DebtCapabilities(
          contractVersion: 0,
          multiplePlans: false,
          explicitAllocation: false,
          reversal: false,
          managedAccounts: 'unknown',
          externalCashInterest: false,
        ),
      );
      await _pumpPage(tester, repository);

      expect(find.text('当前后端尚未开放多分期管理'), findsOneWidget);
      expect(find.byKey(const ValueKey('debt-pay')), findsNothing);
      expect(find.byKey(const ValueKey('debt-add-plan')), findsNothing);
      expect(repository.sent, isEmpty);
    });

    testWidgets('剩余一分不显示已还完，超额和本金不一致显示提示', (tester) async {
      final repository = _FakeDebtRepository(
        plansValue: [
          for (final (paid, remaining) in [
            (799.99, 0.01),
            (801, 0),
            (100, 701),
          ])
            DebtPlan.fromJson({
              'id': 'p$paid',
              'name': '分期$paid',
              'status': 'active',
              'original_principal': 1000,
              'opening_principal': 800,
              'principal_paid': paid,
              'principal_balance': remaining,
            }),
        ],
      );
      await _pumpPage(tester, repository);
      expect(find.text('追踪以来已还本金 >99.9%'), findsOneWidget);
      expect(find.textContaining('追踪以来已还本金'), findsOneWidget);
      expect(find.textContaining('已付本金超过追踪起点'), findsOneWidget);
      expect(find.textContaining('本金构成不一致'), findsOneWidget);
    });

    testWidgets('负数未分配付款保留符号，同时显示差额和异常', (tester) async {
      await _pumpPage(
        tester,
        _FakeDebtRepository(
          accountsValue: const [
            DebtAccount(
              id: 'acc-1',
              name: '信用卡',
              type: 'credit',
              currentBalance: 1220,
              unplannedDebt: 500,
              unappliedPayment: -10,
              debtUnclassified: 0,
              debtTrackingMode: 'managed',
              isArchived: false,
            ),
          ],
        ),
        size: const Size(320, 1800),
        largeText: true,
      );
      await _selectAccountScope(tester, '信用卡');
      expect(find.text('-¥10.00'), findsOneWidget);
      expect(find.textContaining('未分配付款为负，构成合计与账户欠款相差 ¥10.00'), findsOneWidget);
      expect(find.text('待还本金 ¥700.00'), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('展示账户欠款构成、计划与操作记录', (tester) async {
      final repository = _FakeDebtRepository();
      await _pumpPage(tester, repository);
      await _selectAccountScope(tester, '信用卡');

      expect(find.text('分期管理'), findsOneWidget);
      expect(find.text('账户欠款'), findsOneWidget);
      expect(find.text('¥1,220.00'), findsAtLeastNWidgets(1));
      expect(find.text('待还本金 ¥700.00'), findsOneWidget);
      expect(find.text('追踪以来已还本金 12.5%'), findsOneWidget);
      expect(find.text('已入账未付利息 ¥20.00'), findsOneWidget);
      expect(find.text('未归计划欠款 ¥500.00'), findsOneWidget);
      expect(find.text('12 期'), findsAtLeastNWidgets(1));
      expect(find.text('登记付款'), findsAtLeastNWidgets(1));
      expect(find.byKey(const ValueKey('debt-operation-op-1')), findsOneWidget);
    });

    testWidgets('新建计划先校验再二次确认，命令使用后端合同', (tester) async {
      final repository = _FakeDebtRepository();
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('debt-add-plan')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('debt-plan-name')),
        '装修分期',
      );
      await tester.enterText(
        find.byKey(const ValueKey('debt-plan-original')),
        '1000',
      );
      await tester.enterText(
        find.byKey(const ValueKey('debt-plan-opening')),
        '800',
      );
      await tester.enterText(
        find.byKey(const ValueKey('debt-plan-booked')),
        '10.50',
      );
      await tester.tap(find.byKey(const ValueKey('debt-form-submit')));
      await tester.pumpAndSettle();

      expect(find.text('确认新建计划'), findsOneWidget);
      expect(find.textContaining('装修分期'), findsAtLeastNWidgets(1));
      expect(repository.sent, isEmpty, reason: '二次确认前不得发送');

      await tester.tap(find.text('确认创建'));
      await tester.pumpAndSettle();

      expect(repository.sent, hasLength(1));
      final sent = repository.sent.single;
      expect(sent.command, isA<DebtPlanCommand>());
      final command = sent.command as DebtPlanCommand;
      expect(command.name, '装修分期');
      expect(command.scope, 'standalone');
      expect(command.openingCents, 80000);
      expect(command.bookedCents, 1050);
      expect(sent.key, isNotEmpty);
    });

    testWidgets('登记付款按分分配并提交完整付款合同', (tester) async {
      final repository = _FakeDebtRepository();
      await _pumpPage(tester, repository);
      await _selectAccountScope(tester, '信用卡');

      await tester.tap(find.byKey(const ValueKey('debt-pay')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('debt-payment-amount')),
        '100',
      );
      await tester.enterText(
        find.byKey(const ValueKey('debt-part-principal-plan-1')),
        '100',
      );
      await tester.tap(find.byKey(const ValueKey('debt-form-submit')));
      await tester.pumpAndSettle();

      expect(find.text('确认登记付款'), findsOneWidget);
      await tester.tap(find.text('确认付款'));
      await tester.pumpAndSettle();

      expect(repository.sent, hasLength(1));
      final command = repository.sent.single.command as DebtPaymentCommand;
      expect(command.accountId, 'acc-1');
      expect(command.sourceKind, 'account');
      expect(command.sourceAccountId, 'acc-2');
      expect(command.amountCents, 10000);
      expect(command.allocations.single.planId, 'plan-1');
      expect(command.allocations.single.principalCents, 10000);
      expect(command.toJson()['unapplied_amount'], 0.0);
    });

    testWidgets('失败保留原请求与幂等键，确认后重发同一请求', (tester) async {
      final repository = _FakeDebtRepository()..failuresRemaining = 1;
      await _pumpPage(tester, repository);

      await tester.ensureVisible(
        find.byKey(const ValueKey('debt-plan-interest-plan-1')),
      );
      await tester.tap(find.byKey(const ValueKey('debt-plan-interest-plan-1')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('debt-interest-amount')),
        '5',
      );
      await tester.tap(find.byKey(const ValueKey('debt-form-submit')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('确认入账'));
      await tester.pumpAndSettle();

      expect(repository.attempts, hasLength(1));
      expect(find.text('上次操作结果尚未确认'), findsOneWidget);
      expect(find.text('12 期 · 利息入账 · ¥5.00'), findsOneWidget);
      expect(find.text('重试原操作'), findsOneWidget);
      expect(find.byKey(const ValueKey('debt-pending')), findsOneWidget);
      expect(repository.sent, isEmpty);

      final navigator = tester.state<NavigatorState>(find.byType(Navigator));
      navigator.pushReplacement<void, void>(
        MaterialPageRoute(builder: (_) => const Scaffold()),
      );
      await tester.pumpAndSettle();
      navigator.pushReplacement<void, void>(
        MaterialPageRoute(builder: (_) => const DebtPage()),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('debt-pending')), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('debt-retry')));
      await tester.pumpAndSettle();

      expect(repository.attempts, hasLength(2));
      expect(repository.attempts.first, repository.attempts.last);
      expect(repository.sent, hasLength(1));
      expect(repository.sent.single.key, repository.attempts.last);
      expect(
        (repository.sent.single.command as DebtInterestCommand).amountCents,
        500,
      );
      expect(find.byKey(const ValueKey('debt-pending')), findsNothing);
    });

    for (final revoked in [false, true]) {
      testWidgets(revoked ? '已被冲正的分配不能再次替换' : '重新分配核实原付款，带回旧分配并限额提交一次', (
        tester,
      ) async {
        final repo = _FakeDebtRepository();
        final payment = repo.detailsValue.operation;
        DebtOperation child(bool reversed) => DebtOperation.fromJson({
          'id': 'a-1',
          'kind': 'allocation',
          'payment_id': payment.id,
          'amount': 60,
          'account_id': payment.accountId,
          if (reversed) 'reversed_by': 'reverse-1',
        });
        repo.detailsValue = DebtOperationDetails(
          operation: payment,
          allocations: const [],
          accountEffects: const [],
          transactions: const [],
          unallocatedAmount: 40,
          activeAllocations: [child(false)],
        );
        repo.previous = DebtOperationDetails(
          operation: child(revoked),
          allocations: [
            DebtAllocation.fromJson({
              'id': 'part-1',
              'operation_id': 'a-1',
              'plan_id': 'plan-1',
              'principal_paid_delta': 60,
            }),
          ],
          accountEffects: const [],
          transactions: const [],
          unallocatedAmount: null,
          activeAllocations: null,
        );
        await _pumpPage(tester, repo);
        await tester.tap(find.byKey(const ValueKey('debt-operation-op-1')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const ValueKey('debt-replace-a-1')));
        await tester.pumpAndSettle();
        if (revoked) {
          expect(find.text('原分配已变化，请刷新凭证'), findsOneWidget);
          expect(repo.attempts, isEmpty);
          return;
        }
        expect(find.text('可分配额度 ¥100.00'), findsOneWidget);
        final field = find.byKey(const ValueKey('debt-part-principal-plan-1'));
        expect(tester.widget<TextField>(field).controller!.text, '60.00');
        await tester.enterText(field, '100.01');
        await tester.tap(find.byKey(const ValueKey('debt-form-submit')));
        await tester.pumpAndSettle();
        expect(repo.attempts, isEmpty);
        expect(find.text('确认重新分配'), findsNothing);
        await tester.enterText(field, '75.35');
        await tester.tap(find.byKey(const ValueKey('debt-form-submit')));
        await tester.pumpAndSettle();
        expect(repo.attempts, isEmpty);
        await tester.tap(find.text('确认分配'));
        await tester.pumpAndSettle();
        final allocation = repo.sent.single.command as DebtAllocationCommand;
        expect(allocation.operationId, payment.id);
        expect(allocation.allocations.single.principalCents, 7535);
        expect(allocation.toJson()['replace_operation_id'], 'a-1');
      });
    }
    testWidgets('未分配付款可继续分配且不改变原付款金额', (tester) async {
      final repository = _FakeDebtRepository();
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('debt-operation-op-1')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('debt-operation-allocate')));
      await tester.pumpAndSettle();

      expect(find.text('分配付款'), findsAtLeastNWidgets(1));
      expect(find.text('可分配额度 ¥40.00'), findsOneWidget);
      await tester.enterText(
        find.byKey(const ValueKey('debt-part-principal-plan-1')),
        '40',
      );
      await tester.tap(find.byKey(const ValueKey('debt-form-submit')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('确认分配'));
      await tester.pumpAndSettle();

      expect(repository.sent, hasLength(1));
      final command = repository.sent.single.command;
      expect(command, isA<DebtAllocationCommand>());
      final allocation = command as DebtAllocationCommand;
      expect(allocation.operationId, 'op-1');
      expect(allocation.allocations.single.principalCents, 4000);
      expect(allocation.unplannedCents, 0);
      expect(allocation.replaceOperationId, isNull);
    });

    testWidgets('查看操作凭证并二次确认冲正', (tester) async {
      final repository = _FakeDebtRepository();
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('debt-operation-op-1')));
      await tester.pumpAndSettle();

      expect(find.text('仍可分配'), findsOneWidget);
      expect(find.text('¥40.00'), findsAtLeastNWidgets(1));

      await tester.ensureVisible(
        find.byKey(const ValueKey('debt-operation-reverse')),
      );
      await tester.tap(find.byKey(const ValueKey('debt-operation-reverse')));
      await tester.pumpAndSettle();

      expect(find.text('确认撤销操作'), findsOneWidget);
      expect(repository.sent, isEmpty);
      await tester.tap(find.text('确认撤销'));
      await tester.pumpAndSettle();

      expect(repository.sent, hasLength(1));
      final command = repository.sent.single.command;
      expect(command, isA<DebtReversalCommand>());
      expect((command as DebtReversalCommand).operationId, 'op-1');
    });
    testWidgets('大字窄屏和减少动态下可查看付款入口与本金进度', (tester) async {
      await _pumpPage(
        tester,
        _FakeDebtRepository(),
        size: const Size(320, 900),
        dark: true,
        largeText: true,
      );
      await _selectAccountScope(tester, '信用卡');
      expect(find.byKey(const ValueKey('debt-pay')), findsOneWidget);
      await tester.scrollUntilVisible(
        find.text('追踪以来已还本金 12.5%'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('窄屏与深色主题下可滚动查看计划与凭证', (tester) async {
      final repository = _FakeDebtRepository();
      await _pumpPage(
        tester,
        repository,
        size: const Size(390, 844),
        dark: true,
      );

      expect(find.text('分期管理'), findsOneWidget);
      expect(find.text('待还合计'), findsOneWidget);
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('debt-operation-op-1')),
        260,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.byKey(const ValueKey('debt-operation-op-1')), findsOneWidget);
    });
  });
}

class _SentDebtCommand {
  const _SentDebtCommand(this.command, this.key);

  final DebtCommand command;
  final String key;
}

class _FakeDebtRepository implements DebtRepository {
  _FakeDebtRepository({
    DebtCapabilities? capabilitiesValue,
    List<DebtAccount>? accountsValue,
    List<DebtPlan>? plansValue,
    List<DebtOperation>? operationsValue,
    DebtOperationDetails? detailsValue,
  }) : capabilitiesValue = capabilitiesValue ?? _capabilities,
       accountsValue = accountsValue ?? _accounts,
       plansValue = plansValue ?? _plans,
       operationsValue = operationsValue ?? _operations,
       detailsValue = detailsValue ?? _details;

  static const _capabilities = DebtCapabilities(
    contractVersion: 1,
    multiplePlans: true,
    explicitAllocation: true,
    reversal: true,
    managedAccounts: 'new_accounts_only',
    externalCashInterest: false,
    operationHistory: true,
    reminderSpendingPolicyVersion: 1,
  );

  static const _accounts = [
    DebtAccount(
      id: 'acc-1',
      name: '信用卡',
      type: 'credit',
      currentBalance: 1220,
      unplannedDebt: 500,
      unappliedPayment: 0,
      debtUnclassified: 0,
      debtTrackingMode: 'managed',
      isArchived: false,
    ),
    DebtAccount(
      id: 'acc-2',
      name: '工资卡',
      type: 'bank_card',
      currentBalance: 5000,
      unplannedDebt: 0,
      unappliedPayment: 0,
      debtUnclassified: 0,
      debtTrackingMode: 'legacy',
      isArchived: false,
    ),
  ];

  static final _plans = [
    DebtPlan(
      id: 'plan-1',
      accountId: 'acc-1',
      name: '12 期',
      originalPrincipal: 1000,
      openingPrincipal: 800,
      principalBalance: 700,
      interestBalance: 20,
      estimatedInterest: 50,
      principalPaid: 100,
      interestPaid: 10,
      status: 'active',
      version: 3,
      createdAt: DateTime(2026, 1, 1),
    ),
    DebtPlan(
      id: 'plan-2',
      accountId: null,
      name: '独立计划',
      originalPrincipal: 500,
      openingPrincipal: 500,
      principalBalance: 200,
      interestBalance: 0,
      estimatedInterest: null,
      principalPaid: 300,
      interestPaid: 0,
      status: 'active',
      version: 1,
      createdAt: DateTime(2026, 1, 1),
    ),
  ];

  static final _operations = [
    DebtOperation(
      id: 'op-1',
      kind: 'payment',
      accountId: 'acc-1',
      standalonePlanId: null,
      sourceAccountId: 'acc-2',
      sourceKind: 'account',
      amount: 100,
      unappliedAmount: 40,
      unplannedPayment: 0,
      paymentId: null,
      reversalOf: null,
      reversedBy: null,
      occurredAt: DateTime(2026, 1, 2),
      createdAt: DateTime(2026, 1, 2),
    ),
  ];

  static final _details = DebtOperationDetails(
    operation: _operations.single,
    allocations: const [],
    accountEffects: const [],
    transactions: const [],
    unallocatedAmount: 40,
    activeAllocations: const [],
  );

  DebtCapabilities capabilitiesValue;
  List<DebtAccount> accountsValue;
  List<DebtPlan> plansValue;
  List<DebtOperation> operationsValue;
  DebtOperationDetails detailsValue;
  DebtOperationDetails? previous;
  int failuresRemaining = 0;
  bool emptyResponse = false;

  final sent = <_SentDebtCommand>[];
  final attempts = <String>[];

  @override
  Future<DebtCapabilities> capabilities() async => capabilitiesValue;

  @override
  Future<List<DebtAccount>> accounts() async => accountsValue;

  @override
  Future<List<DebtPlan>> plans({String accountId = ''}) async {
    if (accountId.isEmpty) return plansValue;
    return plansValue.where((plan) => plan.accountId == accountId).toList();
  }

  @override
  Future<List<DebtOperation>> operations({
    String accountId = '',
    String planId = '',
    bool standaloneOnly = false,
    String before = '',
  }) async {
    return operationsValue.where((operation) {
      if (accountId.isNotEmpty && operation.accountId != accountId) {
        return false;
      }
      if (standaloneOnly && operation.standalonePlanId == null) {
        return false;
      }
      return true;
    }).toList();
  }

  @override
  Future<DebtOperationDetails> operationDetails(String operationId) async {
    if (operationId == previous?.operation.id) return previous!;
    return detailsValue;
  }

  @override
  Future<Object?> send(DebtCommand command, String idempotencyKey) async {
    attempts.add(idempotencyKey);
    if (failuresRemaining > 0) {
      failuresRemaining -= 1;
      throw const ApiException(message: '网络中断，结果未确认', statusCode: 500);
    }
    if (emptyResponse) return null;
    sent.add(_SentDebtCommand(command, idempotencyKey));
    return {'id': 'created'};
  }
}

Future<void> _selectAccountScope(WidgetTester tester, String name) async {
  await tester.tap(find.byKey(const ValueKey('debt-scope-all')));
  await tester.pumpAndSettle();
  await tester.tap(find.text(name).last);
  await tester.pumpAndSettle();
}

Future<void> _pumpPage(
  WidgetTester tester,
  _FakeDebtRepository repository, {
  Size size = const Size(1000, 2000),
  bool dark = false,
  bool largeText = false,
  PendingWriteStore? store,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  final lightTheme = ThemeData(
    useMaterial3: true,
    colorSchemeSeed: Colors.teal,
  );
  final darkTheme = ThemeData(
    useMaterial3: true,
    brightness: Brightness.dark,
    colorSchemeSeed: Colors.teal,
  );

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        debtRepositoryProvider.overrideWithValue(repository),
        pendingWriteStoreProvider('debt')
            .overrideWithValue(store ?? MemoryPendingWriteStore()),
      ],
      child: MaterialApp(
        theme: lightTheme,
        darkTheme: darkTheme,
        themeMode: dark ? ThemeMode.dark : ThemeMode.light,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: TextScaler.linear(largeText ? 1.6 : 1),
            disableAnimations: largeText,
          ),
          child: child!,
        ),
        home: const DebtPage(),
      ),
    ),
  );
  await tester.pumpAndSettle();
}
