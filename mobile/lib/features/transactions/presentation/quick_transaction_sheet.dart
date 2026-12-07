import 'package:flutter/material.dart';

import '../data/transaction_models.dart';
import 'quick_transaction_page.dart';

/// Opens the existing quick form as a sheet so list rows keep their context.
Future<void> showQuickTransactionSheet(
  BuildContext context, {
  TransactionItem? transaction,
  String heroScope = 'default',
  WidgetBuilder? builder,
}) {
  return showModalBottomSheet<void>(
    context: context,
    constraints: const BoxConstraints(maxWidth: 640),
    isScrollControlled: true,
    useSafeArea: true,
    enableDrag: true,
    showDragHandle: false,
    sheetAnimationStyle: const AnimationStyle(
      duration: Duration(milliseconds: 160),
      reverseDuration: Duration(milliseconds: 120),
    ),
    builder: (context) =>
        builder?.call(context) ??
        QuickTransactionPage(
          embedded: true,
          editingTransaction: transaction,
          heroScope: heroScope,
        ),
  );
}
