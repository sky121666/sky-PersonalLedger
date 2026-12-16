import 'dart:convert';

import 'package:material_ui/material_ui.dart';

/// 保存用户实际选取的颜色。适配亮暗和对比度时不回写色值。
@immutable
class CustomPalette {
  const CustomPalette({
    this.enabled = true,
    this.primary = const Color(0xff395b93),
    this.card = const Color(0xff23385c),
    this.income = const Color(0xff16745b),
    this.expense = const Color(0xffae493d),
  });

  final bool enabled;
  final Color primary;
  final Color card;
  final Color income;
  final Color expense;

  CustomPalette copyWith({
    bool? enabled,
    Color? primary,
    Color? card,
    Color? income,
    Color? expense,
  }) => CustomPalette(
    enabled: enabled ?? this.enabled,
    primary: primary ?? this.primary,
    card: card ?? this.card,
    income: income ?? this.income,
    expense: expense ?? this.expense,
  );

  static String _hex(Color color) =>
      '#${color.toARGB32().toRadixString(16).padLeft(8, '0').substring(2)}';

  String encode() => jsonEncode({
    'version': 1,
    'enabled': enabled,
    'primary': _hex(primary),
    'card': _hex(card),
    'income': _hex(income),
    'expense': _hex(expense),
  });

  static CustomPalette? tryParse(String raw) {
    try {
      final data = jsonDecode(raw);
      if (data is! Map<String, dynamic> ||
          data.length != 6 ||
          data['version'] != 1 ||
          data['enabled'] is! bool) {
        return null;
      }
      Color read(String key) {
        final value = data[key];
        if (value is! String || !RegExp(r'^#[0-9a-fA-F]{6}$').hasMatch(value)) {
          throw const FormatException();
        }
        return Color(0xff000000 | int.parse(value.substring(1), radix: 16));
      }

      return CustomPalette(
        enabled: data['enabled'] as bool,
        primary: read('primary'),
        card: read('card'),
        income: read('income'),
        expense: read('expense'),
      );
    } on FormatException {
      return null;
    }
  }

  @override
  bool operator ==(Object other) =>
      other is CustomPalette &&
      enabled == other.enabled &&
      primary == other.primary &&
      card == other.card &&
      income == other.income &&
      expense == other.expense;

  @override
  int get hashCode => Object.hash(enabled, primary, card, income, expense);

  CustomPaletteColors? resolve(Brightness brightness) =>
      enabled ? CustomPaletteColors(this, brightness) : null;
}

/// 与 web 的 customPalette.ts 对齐。以 8 位 sRGB 混色，取最接近原色的可读值。
class CustomPaletteColors {
  CustomPaletteColors(CustomPalette raw, Brightness brightness) {
    final dark = brightness == Brightness.dark;
    // 覆盖四套基底中最浅的深色浮层、最深的浅色表面和选中态。
    Color amount(Color color) => _adjust(color, dark, dark ? .42 : .137);
    primary = amount(raw.primary);
    onPrimary = dark ? const Color(0xff101820) : Colors.white;
    selection = _mix(primary, onPrimary, dark ? 84 : 90);
    selectionText = _adjust(primary, dark, dark ? .52 : .105);
    income = amount(raw.income);
    expense = amount(raw.expense);
    // 收支卡始终使用白字，过亮时降低亮度，反差足够时保留原色。
    flowEnd = _adjust(raw.card, false, .068);
    flowStart = _mix(flowEnd, Colors.black, 32);
    flowIncome = _adjust(raw.income, true, .60);
    flowExpense = _adjust(raw.expense, true, .60);
    flowHighlight = _adjust(raw.primary, true, .68);
  }

  late final Color primary, onPrimary, selection, selectionText;
  late final Color income, expense, flowStart, flowEnd;
  late final Color flowIncome, flowExpense, flowHighlight;

  static Color _mix(Color a, Color b, int percent) {
    final x = a.toARGB32(), y = b.toARGB32();
    int channel(int shift) =>
        ((((x >> shift) & 255) * (100 - percent) +
            ((y >> shift) & 255) * percent +
            50) ~/
        100);
    return Color.fromARGB(255, channel(16), channel(8), channel(0));
  }

  static Color _adjust(Color color, bool lighten, double target) {
    bool readable(Color c) => lighten
        ? c.computeLuminance() >= target
        : c.computeLuminance() <= target;
    if (readable(color)) return color;
    final end = lighten ? Colors.white : Colors.black;
    var low = 1, high = 100;
    while (low < high) {
      final mid = (low + high) ~/ 2;
      if (readable(_mix(color, end, mid))) {
        high = mid;
      } else {
        low = mid + 1;
      }
    }
    return _mix(color, end, low);
  }
}
