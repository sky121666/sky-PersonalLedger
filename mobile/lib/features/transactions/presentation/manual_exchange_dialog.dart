import 'package:material_ui/material_ui.dart';

import '../data/transaction_draft_store.dart' show validLedgerAmount;

const _currencies = [
  'USD',
  'HKD',
  'JPY',
  'EUR',
  'GBP',
  'SGD',
  'THB',
  'KRW',
  'AUD',
  'CAD',
  'TWD',
];
final _marker = RegExp(
  r'【折算 [A-Z]{3} \d{1,14}(?:\.\d{1,2})? × \d{1,14}(?:\.\d{1,8})? CNY】',
);

typedef ExchangeValue = ({String amount, String remark});

ExchangeValue manualExchange(
  String currency,
  String foreign,
  String rate,
  String remark,
) {
  if (!_currencies.contains(currency)) throw const FormatException('请选择原币');
  if (!RegExp(r'^\d{1,14}(?:\.\d{1,2})?$').hasMatch(foreign)) {
    throw const FormatException('请输入正数金额，最多两位小数');
  }
  if (!RegExp(r'^\d{1,14}(?:\.\d{1,8})?$').hasMatch(rate)) {
    throw const FormatException('请输入正数汇率，最多八位小数');
  }
  final parts = foreign.split('.');
  final minor = BigInt.parse(
    parts.first + (parts.length == 1 ? '00' : parts.last.padRight(2, '0')),
  );
  final scale = BigInt.from(10)
      .pow(rate.contains('.') ? rate.split('.').last.length : 0);
  final units = BigInt.parse(rate.replaceFirst('.', ''));
  if (minor == BigInt.zero || units == BigInt.zero) {
    throw const FormatException('金额和汇率须大于 0');
  }
  if (minor > BigInt.from(9007199254740991)) {
    throw const FormatException('原币金额超出范围');
  }
  final cents = (minor * units + scale ~/ BigInt.two) ~/ scale;
  if (cents == BigInt.zero) throw const FormatException('折算后不足一分');
  final hundred = BigInt.from(100);
  final amount =
      '${cents ~/ hundred}.${(cents % hundred).toString().padLeft(2, '0')}';
  // The legacy API converts its decimal DTO back to cents on write.
  if (!validLedgerAmount(amount) ||
      BigInt.from((double.parse(amount) * 100).round()) != cents) {
    throw const FormatException('人民币金额超出可精确记账范围');
  }
  final stamp = '【折算 $currency $foreign × $rate CNY】';
  final updated = _marker.hasMatch(remark)
      ? remark.replaceFirst(_marker, stamp)
      : remark.isEmpty
      ? stamp
      : '$remark $stamp';
  if (updated.runes.length > 500) {
    throw const FormatException('折算后备注超过 500 字，请先精简原备注');
  }
  return (amount: amount, remark: updated);
}

class ManualExchangeDialog extends StatefulWidget {
  const ManualExchangeDialog({super.key, required this.remark});
  final String remark;

  @override
  State<ManualExchangeDialog> createState() => _ManualExchangeDialogState();
}

class _ManualExchangeDialogState extends State<ManualExchangeDialog> {
  String currency = _currencies.first;
  String foreign = '';
  String rate = '';

  @override
  Widget build(BuildContext context) {
    ExchangeValue? value;
    String preview = '折算信息将写入备注';
    if (foreign.isNotEmpty && rate.isNotEmpty) {
      try {
        value = manualExchange(currency, foreign, rate, widget.remark);
        preview = '人民币 ¥${value.amount}';
      } on FormatException catch (error) {
        preview = error.message;
      }
    }
    return Dialog(
      insetAnimationDuration: MediaQuery.disableAnimationsOf(context)
          ? Duration.zero
          : const Duration(milliseconds: 100),
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('外币折算', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 6),
            const Text('本位币为人民币（CNY），请手动输入汇率。'),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: currency,
              onTap: () => FocusScope.of(context).focusedChild?.unfocus(),
              isExpanded: true,
              decoration: const InputDecoration(labelText: '原币'),
              items: [
                for (final code in _currencies)
                  DropdownMenuItem(value: code, child: Text(code)),
              ],
              onChanged: (code) {
                if (code != null) setState(() => currency = code);
              },
            ),
            const SizedBox(height: 12),
            TextField(
              decoration: const InputDecoration(labelText: '原币金额'),
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              textInputAction: TextInputAction.next,
              onChanged: (text) => setState(() => foreign = text),
            ),
            const SizedBox(height: 12),
            Text('汇率（1 $currency 兑人民币元）'),
            TextField(
              decoration: const InputDecoration(hintText: '手动汇率'),
              textInputAction: TextInputAction.done,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              onChanged: (text) => setState(() => rate = text),
            ),
            const SizedBox(height: 12),
            Semantics(liveRegion: true, child: Text(preview)),
            const SizedBox(height: 12),
            Wrap(
              alignment: WrapAlignment.end,
              spacing: 8,
              children: [
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('取消'),
                ),
                FilledButton(
                  onPressed: value == null
                      ? null
                      : () => Navigator.pop(context, value),
                  child: const Text('填入人民币'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
