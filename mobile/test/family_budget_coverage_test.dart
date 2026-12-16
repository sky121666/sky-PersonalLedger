import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/budgets/data/budget_repository.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';
import 'package:personal_ledger/features/family/presentation/family_page.dart';

void main() {
  testWidgets('成员总预算覆盖同成员分类预算，其他成员分类仍计入', (tester) async {
    await _pumpBudgets(tester, [
      _budget('total-a', 'a', null, amount: 1000, spent: 450),
      _budget('food-a', 'a', 'food', amount: 300, spent: 100),
      _budget('food-b', 'b', 'food', amount: 200, spent: 50),
    ]);

    expect(find.text('¥1,200.00'), findsOneWidget);
    expect(find.text('已用 ¥500.00'), findsOneWidget);
    expect(find.text('¥700.00'), findsOneWidget);
  });

  testWidgets('明确零额度的成员总预算仍覆盖分类预算', (tester) async {
    await _pumpBudgets(tester, [
      _budget('total-a', 'a', null, amount: 0, spent: 20),
      _budget('food-a', 'a', 'food', amount: 300, spent: 60),
    ]);

    expect(find.text('已用 ¥20.00'), findsOneWidget);
    expect(find.text('-¥20.00'), findsOneWidget);
  });

  testWidgets('没有成员总预算时汇总互不重叠的成员分类预算', (tester) async {
    await _pumpBudgets(tester, [
      _budget('food-a', 'a', 'food', amount: 100, spent: 40),
      _budget('travel-a', 'a', 'travel', amount: 250, spent: 80),
      _budget('food-b', 'b', 'food', amount: 400, spent: 120),
    ]);

    expect(find.text('¥750.00'), findsOneWidget);
    expect(find.text('已用 ¥240.00'), findsOneWidget);
    expect(find.text('¥510.00'), findsOneWidget);
  });

  testWidgets('未知成员总预算覆盖分类额度，汇总不伪装为已知或零', (tester) async {
    await _pumpBudgets(tester, [
      BudgetItem.fromJson({
        'id': 'total-a',
        'member_id': 'a',
        'scope_basis': 'unknown',
        'amount': null,
        'remaining': null,
        'percentage': null,
        'spent': 450,
      }),
      _budget('food-a', 'a', 'food', amount: 300, spent: 100),
    ]);
    expect(find.text('额度未知'), findsWidgets);
    expect(find.text('已用 ¥450.00'), findsOneWidget);
    expect(find.text('¥300.00'), findsNothing);
    final budgetSurface = find.byWidgetPredicate(
      (widget) => widget.runtimeType.toString() == '_FamilyBudgetSurface',
    );
    expect(
      find.descendant(of: budgetSurface, matching: find.text('¥0.00')),
      findsNothing,
    );
  });

  testWidgets('已停用的成员总预算不覆盖仍有效的分类预算', (tester) async {
    await _pumpBudgets(tester, [
      BudgetItem.fromJson({
        'id': 'total-a',
        'member_id': 'a',
        'scope_basis': 'inactive',
        'is_active': false,
        'amount': null,
        'remaining': null,
        'percentage': null,
        'spent': 450,
      }),
      _budget('food-a', 'a', 'food', amount: 300, spent: 100),
    ]);
    expect(find.text('¥300.00'), findsOneWidget);
    expect(find.text('已用 ¥100.00'), findsOneWidget);
    expect(find.text('¥200.00'), findsOneWidget);
    expect(find.text('已停用'), findsOneWidget);
  });
}

BudgetItem _budget(
  String id,
  String memberId,
  String? categoryId, {
  required double amount,
  required double spent,
}) {
  return BudgetItem(
    id: id,
    categoryId: categoryId,
    categoryName: categoryId ?? '',
    memberId: memberId,
    memberName: memberId,
    amount: amount,
    spent: spent,
    remaining: amount - spent,
    percentage: amount == 0 ? 0 : spent / amount * 100,
    alertThreshold: 80,
  );
}

Future<void> _pumpBudgets(WidgetTester tester, List<BudgetItem> budgets) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        familyMembersProvider.overrideWith(
          (ref) async => const [
            FamilyMember(
              id: 'a',
              name: '成员A',
              relationship: '家人',
              avatar: '',
              color: '#2563EB',
              isDefault: true,
              isEnabled: true,
            ),
          ],
        ),
        familySummaryByPeriodProvider.overrideWith(
          (ref, query) async => const FamilySummary(
            month: '2026-11',
            label: '2026年11月',
            totalExpense: 0,
            members: [],
          ),
        ),
        familyStatisticsByPeriodProvider.overrideWith(
          (ref, query) async => const FamilyStatistics(
            month: '2026-11',
            label: '2026年11月',
            totalExpense: 0,
            members: [],
          ),
        ),
        memberBudgetsProvider.overrideWith((ref) async => budgets),
      ],
      child: const MaterialApp(home: FamilyPage()),
    ),
  );
  await tester.pumpAndSettle();
  await tester.scrollUntilVisible(find.text('家庭预算'), 260);
  await tester.pumpAndSettle();
}
