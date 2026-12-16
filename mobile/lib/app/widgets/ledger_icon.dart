import 'package:material_ui/material_ui.dart';

/// Keep the saved hue, but temper saturated swatches with the theme ink.
/// Only presentation changes. The editor keeps the original category color.
Color ledgerCategoryColor(String raw, Color fallback, ColorScheme scheme) {
  var hex = raw.trim().replaceFirst(RegExp(r'^#'), '');
  if (hex.length == 3) {
    hex = hex.split('').map((c) => '$c$c').join();
  }
  if (!RegExp(r'^(?:[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$').hasMatch(hex)) {
    return fallback;
  }
  final value = int.parse(hex, radix: 16);
  if (hex.length == 8 && value < 0x01000000) return fallback;
  final color = Color.lerp(Color(0xFF000000 | value), scheme.onSurface, .32)!;
  final surface = scheme.surface.computeLuminance();
  final raised = scheme.surfaceContainerHigh.computeLuminance();
  final dark = scheme.brightness == Brightness.dark;
  final background = dark
      ? (surface > raised ? surface : raised)
      : (surface < raised ? surface : raised);
  for (var step = 0; step <= 12; step++) {
    final ink = Color.lerp(color, scheme.onSurface, step / 12)!;
    final ratio = (ink.computeLuminance() + .05) / (background + .05);
    if (dark ? ratio >= 3 : ratio <= 1 / 3) return ink;
  }
  return scheme.onSurface;
}

/// Keep a readable glyph on a tinted tile for light and dark custom colors.
Color ledgerGlyphColor(Color accent, Color surface) {
  final tile = Color.alphaBlend(accent.withValues(alpha: .12), surface);
  final luminance = tile.computeLuminance();
  final target = luminance > .18 ? Colors.black : Colors.white;
  for (var i = 0; i < 10; i++) {
    final color = Color.lerp(accent, target, i / 10)!;
    final glyph = color.computeLuminance();
    final contrast = (glyph + .05) / (luminance + .05);
    if (contrast >= 3 || contrast <= 1 / 3) return color;
  }
  return target;
}

class LedgerIcon extends StatelessWidget {
  const LedgerIcon({
    required this.icon,
    super.key,
    this.size = 20,
    this.color,
    this.fallback = Icons.account_balance_wallet_outlined,
    this.semanticLabel,
  });

  final String icon;
  final double size;
  final Color? color;
  final IconData fallback;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final value = icon.trim();
    final Widget iconWidget;
    if (_isEmojiIcon(value)) {
      iconWidget = Text(
        value,
        textAlign: TextAlign.center,
        style: TextStyle(fontSize: size, height: 1),
      );
    } else {
      iconWidget = Icon(
        _ledgerIconData(value, fallback),
        size: size,
        color: color,
      );
    }
    final label = semanticLabel?.trim();
    if (label == null || label.isEmpty) {
      return iconWidget;
    }
    return Semantics(
      label: label,
      child: ExcludeSemantics(child: iconWidget),
    );
  }
}

class LedgerIconLabel extends StatelessWidget {
  const LedgerIconLabel({
    required this.icon,
    required this.label,
    super.key,
    this.fallback = Icons.category_outlined,
    this.semanticLabel,
  });

  final String icon;
  final String label;
  final IconData fallback;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final effectiveLabel = semanticLabel?.trim().isNotEmpty == true
        ? semanticLabel!.trim()
        : label;
    return Semantics(
      label: effectiveLabel,
      child: ExcludeSemantics(
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            LedgerIcon(icon: icon, size: 18, fallback: fallback),
            const SizedBox(width: 8),
            Text(label, overflow: TextOverflow.ellipsis),
          ],
        ),
      ),
    );
  }
}

/// 账本分类图标回退映射：按「已有图标原值 → 分类名」顺序解析稳定的 Material 图标。
/// 交易行与统计排行共用同一份映射，保证同一分类显示同一图标。
///
/// 未知但已分类落到通用分类图标（[Icons.category_outlined]）；真正的「未分类」
/// 由调用方单独处理为问号。这里只做分类图标解析，不影响账户等非分类图标。
IconData ledgerCategoryFallbackIcon(String icon, {String? categoryName}) {
  final byIcon = _categoryIconFor(icon.trim().toLowerCase());
  if (byIcon != null) return byIcon;
  final byName = _categoryIconFor((categoryName ?? '').trim().toLowerCase());
  return byName ?? Icons.category_outlined;
}

IconData? _categoryIconFor(String value) {
  if (value.isEmpty) return null;
  return switch (value) {
    'utensils' ||
    'meal' ||
    'food' ||
    'restaurant' ||
    '餐饮' ||
    '🍽️' => Icons.restaurant_outlined,
    'car' ||
    'car-front' ||
    'directions_car' ||
    'transport' ||
    '交通' ||
    '🚗' => Icons.directions_car_outlined,
    'shopping_bag' ||
    'shopping-bag' ||
    'shopping_cart' ||
    'shopping-cart' ||
    'cart' ||
    'shopping' ||
    '购物' ||
    '🛒' => Icons.shopping_bag_outlined,
    'home' ||
    'house' ||
    'housing' ||
    '居住' ||
    '住房' ||
    '🏠' => Icons.home_outlined,
    'game' ||
    'gamepad' ||
    'entertainment' ||
    '娱乐' ||
    '🎮' => Icons.sports_esports_outlined,
    'medical' || 'health' || '医疗' || '💊' => Icons.medical_services_outlined,
    'phone' || 'communication' || '通讯' || '📞' => Icons.phone_outlined,
    'repayment' || '还款' || '💳' => Icons.credit_card,
    'salary' ||
    'income' ||
    'payments' ||
    '工资' ||
    '💰' => Icons.payments_outlined,
    'investment' || 'finance' || '理财' || '📈' => Icons.trending_up,
    'education' || 'study' || '学习' || '教育' || '📚' => Icons.school_outlined,
    // 「其他」本身即是通用分类，落到通用分类图标而非问号。
    'note' || '其他' || '📝' || '💵' => Icons.category_outlined,
    _ => null,
  };
}

IconData _ledgerIconData(String icon, IconData fallback) {
  return switch (icon) {
    'banknote' || 'banknot' || 'cash' => Icons.payments_outlined,
    'landmark' || 'bank_card' || 'savings' => Icons.account_balance_outlined,
    'credit-card' || 'credit_card' || 'credit' => Icons.credit_card,
    'circle-dot' || 'alipay' => Icons.radio_button_checked,
    'message-circle' || 'wechat' => Icons.chat_bubble_outline,
    'message-square' || 'qq_pay' => Icons.chat_outlined,
    'shopping-bag' ||
    'jd_pay' ||
    'consumer_loan' => Icons.shopping_bag_outlined,
    'smartphone' || 'apple_pay' => Icons.smartphone_outlined,
    'flower-2' || 'huabei' => Icons.local_florist_outlined,
    'scroll' || 'baitiao' => Icons.receipt_long_outlined,
    'building-2' || 'loan' => Icons.account_balance,
    'home' || 'house' || 'mortgage' => Icons.house_outlined,
    'car' || 'car_loan' => Icons.directions_car_outlined,
    'wallet' ||
    'payable' ||
    'receivable' => Icons.account_balance_wallet_outlined,
    'trending-up' || 'investment' => Icons.trending_up,
    'pie-chart' || 'fund' => Icons.pie_chart_outline,
    'bar-chart-2' || 'stock' => Icons.bar_chart,
    'bitcoin' || 'crypto' => Icons.currency_bitcoin,
    'ticket' || 'prepaid' => Icons.confirmation_number_outlined,
    'clipboard-list' => Icons.checklist_outlined,
    'file-text' => Icons.description_outlined,
    'repeat' => Icons.repeat,
    'receipt' => Icons.receipt_long_outlined,
    'calendar' => Icons.calendar_month_outlined,
    'star' => Icons.star_outline,
    'label' => Icons.label_outline,
    _ => fallback,
  };
}

bool _isEmojiIcon(String value) {
  if (value.isEmpty) {
    return false;
  }
  return value.runes.any(_isEmojiRune);
}

bool _isEmojiRune(int rune) {
  return (rune >= 0x1F000 && rune <= 0x1FAFF) ||
      (rune >= 0x2600 && rune <= 0x27BF) ||
      (rune >= 0x2300 && rune <= 0x23FF) ||
      rune == 0x2B50 ||
      rune == 0x2B55 ||
      rune == 0x3030 ||
      rune == 0x303D ||
      rune == 0x3297 ||
      rune == 0x3299;
}
