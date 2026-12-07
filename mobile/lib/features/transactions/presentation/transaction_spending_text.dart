import '../../../core/formatters/money_formatter.dart';
import '../data/transaction_models.dart';

String transactionSpendingText(TransactionItem item) {
  if (!item.hasSpendingPolicy) return '';
  final spending = item.consumptionAmount;
  return '实际付款 ${formatMoney(item.amount)} · 计入消费 ${spending == null ? '待确认' : formatMoney(spending)}';
}
