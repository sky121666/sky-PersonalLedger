import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/debt/data/debt_models.dart';
import 'package:personal_ledger/features/debt/data/debt_money.dart';

void main() {
  group('金额精度与输入', () {
    test('两位小数精确换算为分', () {
      expect(parseDebtCentsInput('0.1'), 10);
      expect(parseDebtCentsInput('12.34'), 1234);
      expect(parseDebtCentsInput(' 100 '), 10000);
      expect(parseDebtCentsInput(''), 0);
      expect(formatCents(3), '¥0.03');
      expect(formatCents(123456789), '¥1,234,567.89');
    });

    test('拒绝三位小数、负数与超范围金额', () {
      expect(
        () => parseDebtCentsInput('1.234'),
        throwsA(isA<DebtValidationException>()),
      );
      expect(
        () => parseDebtCentsInput('-1'),
        throwsA(isA<DebtValidationException>()),
      );
      expect(
        () => parseDebtCentsInput('99999999999999999'),
        throwsA(isA<DebtValidationException>()),
      );
    });

    test('整数分合计不会产生浮点尾差', () {
      final cents = sumDebtCents([10, 20, 70]);
      expect(cents, 100);
      expect(formatCents(cents), '¥1.00');
    });
  });

  group('余额构成', () {
    test('本金、利息与未归欠款可完整对账', () {
      final breakdown = DebtBalanceBreakdown.from(
        balanceCents: 100000,
        principalCents: 60000,
        interestCents: 30000,
        unplannedCents: 10000,
        unappliedCents: 0,
      );
      expect(breakdown.reconciled, isTrue);
      expect(breakdown.segmentable, isTrue);
      expect(breakdown.differenceCents, 0);
      expect(breakdown.segments.map((segment) => segment.cents), [
        60000,
        30000,
        10000,
      ]);
      expect(breakdown.segments.first.ratio, closeTo(0.6, 0.0001));
    });

    test('未分配付款扣减后仍按净额对账', () {
      final breakdown = DebtBalanceBreakdown.from(
        balanceCents: 89000,
        principalCents: 60000,
        interestCents: 30000,
        unplannedCents: 0,
        unappliedCents: 1000,
      );
      expect(breakdown.reconciled, isTrue);
      expect(breakdown.segmentable, isFalse);
      expect(breakdown.netCents, 89000);
    });

    test('不一致与负值只提示，不篡改账户余额', () {
      final breakdown = DebtBalanceBreakdown.from(
        balanceCents: 50000,
        principalCents: -1,
        interestCents: 10000,
        unplannedCents: 0,
        unappliedCents: 0,
      );
      expect(breakdown.balanceCents, 50000);
      expect(breakdown.reconciled, isFalse);
      expect(breakdown.segmentable, isFalse);
      expect(breakdown.anomalies, contains('待还本金为负'));
      expect(breakdown.differenceCents, isNot(0));
    });
  });

  group('命令合同', () {
    test('计划命令保留范围、本金与可选预计利息', () {
      final command = DebtPlanCommand(
        name: '  招商 12 期 ',
        scope: 'account',
        accountId: 'acc-1',
        originalCents: 500000,
        openingCents: 300000,
        bookedCents: 1000,
        estimatedCents: 20000,
      );
      expect(command.kind, 'plan');
      expect(command.target, 'acc-1');
      expect(command.toJson(), {
        'name': '招商 12 期',
        'scope': 'account',
        'account_id': 'acc-1',
        'original_principal': 5000.0,
        'opening_principal': 3000.0,
        'booked_interest': 10.0,
        'estimated_interest': 200.0,
      });
    });

    test('计划本金不得超过原始本金', () {
      expect(
        () => DebtPlanCommand(
          name: '计划',
          scope: 'standalone',
          accountId: null,
          originalCents: 100,
          openingCents: 101,
          bookedCents: 0,
        ),
        throwsA(isA<DebtValidationException>()),
      );
    });

    test('付款金额必须等于分配、未归与暂不分配之和', () {
      final command = DebtPaymentCommand(
        accountId: 'acc-1',
        amountCents: 10500,
        sourceKind: 'account',
        sourceAccountId: 'acc-2',
        allocations: const [
          DebtPaymentPartInput(
            planId: 'plan-1',
            principalCents: 8000,
            bookedInterestCents: 2000,
          ),
        ],
        unplannedCents: 500,
        unappliedCents: 0,
      );
      expect(command.kind, 'payment');
      expect(command.toJson(), {
        'account_id': 'acc-1',
        'source_kind': 'account',
        'source_account_id': 'acc-2',
        'amount': 105.0,
        'allocations': [
          {
            'plan_id': 'plan-1',
            'principal': 80.0,
            'booked_interest': 20.0,
            'cash_interest': 0.0,
          },
        ],
        'unplanned_amount': 5.0,
        'unapplied_amount': 0.0,
      });
      expect(
        () => DebtPaymentCommand(
          accountId: 'acc-1',
          amountCents: 100,
          sourceKind: 'account',
          sourceAccountId: 'acc-2',
          allocations: const [
            DebtPaymentPartInput(
              planId: 'plan-1',
              principalCents: 90,
              bookedInterestCents: 0,
            ),
          ],
          unplannedCents: 0,
          unappliedCents: 0,
        ),
        throwsA(isA<DebtValidationException>()),
      );
    });

    test('独立计划付款必须全部分配到该计划', () {
      expect(
        () => DebtPaymentCommand(
          standalonePlanId: 'plan-1',
          amountCents: 100,
          sourceKind: 'account',
          sourceAccountId: 'acc-2',
          allocations: const [
            DebtPaymentPartInput(
              planId: 'plan-1',
              principalCents: 50,
              bookedInterestCents: 0,
            ),
            DebtPaymentPartInput(
              planId: 'plan-2',
              principalCents: 50,
              bookedInterestCents: 0,
            ),
          ],
          unplannedCents: 0,
          unappliedCents: 0,
        ),
        throwsA(isA<DebtValidationException>()),
      );
    });

    test('同账户付款与外部现金利息被拒绝', () {
      expect(
        () => DebtPaymentCommand(
          accountId: 'acc-1',
          amountCents: 100,
          sourceKind: 'account',
          sourceAccountId: 'acc-1',
          allocations: const [
            DebtPaymentPartInput(
              planId: 'plan-1',
              principalCents: 100,
              bookedInterestCents: 0,
            ),
          ],
          unplannedCents: 0,
          unappliedCents: 0,
        ),
        throwsA(isA<DebtValidationException>()),
      );
      expect(
        () => DebtPaymentCommand(
          accountId: 'acc-1',
          amountCents: 100,
          sourceKind: 'external',
          allocations: const [
            DebtPaymentPartInput(
              planId: 'plan-1',
              principalCents: 90,
              bookedInterestCents: 0,
              cashInterestCents: 10,
            ),
          ],
          unplannedCents: 0,
          unappliedCents: 0,
        ),
        throwsA(isA<DebtValidationException>()),
      );
    });

    test('后续分配不能改变当次利息', () {
      expect(
        () => DebtAllocationCommand(
          operationId: 'op-1',
          allocations: const [
            DebtPaymentPartInput(
              planId: 'plan-1',
              principalCents: 100,
              bookedInterestCents: 0,
              cashInterestCents: 1,
            ),
          ],
          unplannedCents: 0,
        ),
        throwsA(isA<DebtValidationException>()),
      );
    });

    test('利息入账须大于零', () {
      expect(
        () => DebtInterestCommand(planId: 'plan-1', amountCents: 0),
        throwsA(isA<DebtValidationException>()),
      );
      expect(
        DebtInterestCommand(
          planId: 'plan-1',
          amountCents: 1,
        ).toJson()['amount'],
        0.01,
      );
    });
  });
}
