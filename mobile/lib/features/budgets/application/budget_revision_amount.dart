import 'dart:convert';

BigInt? _decimalCents(String text) {
  if (!RegExp(r'^\d+(\.\d{1,2})?$').hasMatch(text)) return null;
  final parts = text.split('.');
  final fractional = parts.length == 1 ? '' : parts[1];
  return BigInt.parse(parts[0]) * BigInt.from(100) +
      BigInt.parse(fractional.padRight(2, '0'));
}

double? parseBudgetRevisionAmount(String input) {
  final trimmed = input.trim();
  final text = trimmed.startsWith('.') ? '0$trimmed' : trimmed;
  final cents = _decimalCents(text);
  if (cents == null ||
      cents <= BigInt.zero ||
      cents > BigInt.parse('9007199254740991')) {
    return null;
  }
  final amount = double.tryParse(text);
  if (amount == null || !amount.isFinite) return null;
  final persisted = cents.toDouble() / 100;
  if (BigInt.from((amount * 100).round()) != cents ||
      BigInt.from((persisted * 100).round()) != cents ||
      _decimalCents(jsonEncode(amount)) != cents ||
      _decimalCents(jsonEncode(persisted)) != cents) {
    return null;
  }
  return amount;
}
