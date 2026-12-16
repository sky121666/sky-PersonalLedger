import 'package:material_ui/material_ui.dart';

import '../../../app/theme/motion_tokens.dart';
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
    useRootNavigator: true,
    constraints: const BoxConstraints(maxWidth: 640),
    isScrollControlled: true,
    useSafeArea: true,
    enableDrag: true,
    showDragHandle: false,
    sheetAnimationStyle: MediaQuery.disableAnimationsOf(context)
        ? AnimationStyle.noAnimation
        : const AnimationStyle(
            duration: MotionTokens.short,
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
