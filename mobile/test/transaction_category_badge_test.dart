import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/presentation/widgets/transaction_category_badge.dart';

TransactionItem _item({
  required TransactionType type,
  LedgerCategory? category,
  String? lendingId,
}) {
  return TransactionItem(
    id: 'tx-1',
    type: type,
    amount: 20,
    accountId: 'account-1',
    transactionDate: DateTime(2026, 5, 20),
    category: category,
    lendingId: lendingId,
  );
}

Widget _badge(TransactionItem item, {ThemeData? theme}) {
  return MaterialApp(
    theme: theme ?? ThemeData.light(),
    home: Scaffold(
      body: Center(
        child: TransactionCategoryBadge(item: item, color: Colors.red),
      ),
    ),
  );
}

void main() {
  testWidgets(
    'uses the ledger category emoji instead of a generic direction arrow',
    (tester) async {
      await tester.pumpWidget(
        _badge(
          _item(
            type: TransactionType.expense,
            category: const LedgerCategory(
              id: 'c',
              name: '餐饮',
              type: 'expense',
              icon: '🍽️',
            ),
          ),
        ),
      );
      expect(find.text('🍽️'), findsOneWidget);
      expect(find.byIcon(Icons.north_east_rounded), findsNothing);
      expect(find.byIcon(Icons.south_west_rounded), findsNothing);
    },
  );

  testWidgets('maps a known category slug to its material icon', (
    tester,
  ) async {
    await tester.pumpWidget(
      _badge(
        _item(
          type: TransactionType.expense,
          category: const LedgerCategory(
            id: 'c',
            name: '餐饮',
            type: 'expense',
            icon: 'food',
          ),
        ),
      ),
    );
    expect(find.byIcon(Icons.restaurant_outlined), findsOneWidget);
  });

  testWidgets('distinguishes transfers, unknown categories and lending rows', (
    tester,
  ) async {
    await tester.pumpWidget(_badge(_item(type: TransactionType.transfer)));
    expect(find.byIcon(Icons.swap_horiz_rounded), findsOneWidget);
    expect(find.byIcon(Icons.help_outline_rounded), findsNothing);

    await tester.pumpWidget(_badge(_item(type: TransactionType.expense)));
    expect(find.byIcon(Icons.help_outline_rounded), findsOneWidget);
    expect(find.byIcon(Icons.swap_horiz_rounded), findsNothing);

    await tester.pumpWidget(
      _badge(_item(type: TransactionType.expense, lendingId: 'loan-1')),
    );
    expect(find.byIcon(Icons.handshake_outlined), findsOneWidget);
  });

  testWidgets('exposes a category semantics label', (tester) async {
    final semantics = tester.ensureSemantics();
    await tester.pumpWidget(
      _badge(
        _item(
          type: TransactionType.expense,
          category: const LedgerCategory(
            id: 'c',
            name: '餐饮',
            type: 'expense',
            icon: 'food',
          ),
        ),
      ),
    );
    expect(find.bySemanticsLabel('餐饮分类'), findsOneWidget);
    semantics.dispose();
  });

  testWidgets('renders in dark theme without overflow', (tester) async {
    await tester.pumpWidget(
      _badge(
        _item(
          type: TransactionType.expense,
          category: const LedgerCategory(
            id: 'c',
            name: '餐饮',
            type: 'expense',
            icon: '🍽️',
          ),
        ),
        theme: ThemeData.dark(),
      ),
    );
    expect(tester.takeException(), isNull);
    expect(find.text('🍽️'), findsOneWidget);
  });

  testWidgets(
    'falls back by category name when an existing category has no icon',
    (tester) async {
      final semantics = tester.ensureSemantics();
      await tester.pumpWidget(
        _badge(
          _item(
            type: TransactionType.expense,
            category: const LedgerCategory(
              id: 'c',
              name: '交通',
              type: 'expense',
              icon: '',
            ),
          ),
        ),
      );
      expect(find.byIcon(Icons.directions_car_outlined), findsOneWidget);
      expect(find.byIcon(Icons.help_outline_rounded), findsNothing);
      expect(find.bySemanticsLabel('交通分类'), findsOneWidget);
      semantics.dispose();
    },
  );

  testWidgets(
    'maps the ledger utensils slug and keeps transport/shopping distinct',
    (tester) async {
      await tester.pumpWidget(
        _badge(
          _item(
            type: TransactionType.expense,
            category: const LedgerCategory(
              id: 'c',
              name: '餐饮',
              type: 'expense',
              icon: 'utensils',
            ),
          ),
        ),
      );
      expect(find.byIcon(Icons.restaurant_outlined), findsOneWidget);

      await tester.pumpWidget(
        _badge(
          _item(
            type: TransactionType.expense,
            category: const LedgerCategory(
              id: 'c',
              name: '交通',
              type: 'expense',
              icon: 'directions_car',
            ),
          ),
        ),
      );
      expect(find.byIcon(Icons.directions_car_outlined), findsOneWidget);

      await tester.pumpWidget(
        _badge(
          _item(
            type: TransactionType.expense,
            category: const LedgerCategory(
              id: 'c',
              name: '购物',
              type: 'expense',
              icon: 'shopping_bag',
            ),
          ),
        ),
      );
      expect(find.byIcon(Icons.shopping_bag_outlined), findsOneWidget);
    },
  );

  testWidgets(
    'unknown but categorized rows use the generic icon and real name',
    (tester) async {
      final semantics = tester.ensureSemantics();
      await tester.pumpWidget(
        _badge(
          _item(
            type: TransactionType.expense,
            category: const LedgerCategory(
              id: 'c',
              name: '宠物',
              type: 'expense',
              icon: '',
            ),
          ),
        ),
      );
      expect(find.byIcon(Icons.category_outlined), findsOneWidget);
      expect(find.byIcon(Icons.help_outline_rounded), findsNothing);
      expect(find.bySemanticsLabel('宠物分类'), findsOneWidget);
      semantics.dispose();
    },
  );

  testWidgets('only rows without a category keep the question mark', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    await tester.pumpWidget(_badge(_item(type: TransactionType.expense)));
    expect(find.byIcon(Icons.help_outline_rounded), findsOneWidget);
    expect(find.bySemanticsLabel('未分类'), findsOneWidget);
    semantics.dispose();
  });
}
