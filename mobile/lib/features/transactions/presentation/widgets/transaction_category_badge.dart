import 'package:material_ui/material_ui.dart';

import '../../../../app/widgets/ledger_icon.dart'
    show
        LedgerIcon,
        ledgerCategoryFallbackIcon,
        ledgerCategoryColor,
        ledgerGlyphColor;
import '../../data/transaction_models.dart';

/// 分类沿用账本色，金额仍用收支色。转账、借贷和未分类各有独立图标。
class TransactionCategoryBadge extends StatelessWidget {
  const TransactionCategoryBadge({
    required this.item,
    required this.color,
    this.size = 30,
    this.iconSize = 16,
    this.semanticLabel,
    this.includeSemantics = true,
    super.key,
  });

  final TransactionItem item;
  final Color color;
  final double size;
  final double iconSize;

  /// 显式语义；留空时按交易内容自动生成。外层已有完整语义的行可传空串。
  final String? semanticLabel;
  final bool includeSemantics;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final isLending = item.isLendingLinked;
    final isTransfer = item.type == TransactionType.transfer;
    final category = item.category;
    final categoryIcon = category?.icon.trim() ?? '';
    final categoryName = category?.name.trim() ?? '';
    // 已有分类（即便图标为空）也走分类图标分支；只有确实没有分类才用问号。
    final hasCategory =
        !isLending &&
        !isTransfer &&
        category != null &&
        (categoryName.isNotEmpty || categoryIcon.isNotEmpty);

    final accent = hasCategory && !item.isManagedTransaction
        ? ledgerCategoryColor(category.color, color, colorScheme)
        : color;
    final Color glyphColor;
    final Widget glyph;
    if (isLending) {
      glyphColor = color;
      glyph = Icon(Icons.handshake_outlined, size: iconSize, color: glyphColor);
    } else if (isTransfer) {
      glyphColor = color;
      glyph = Icon(Icons.swap_horiz_rounded, size: iconSize, color: glyphColor);
    } else if (hasCategory) {
      glyphColor = ledgerGlyphColor(accent, colorScheme.surface);
      // 图标原值优先；为空或未知时按分类名回退，同一映射供统计排行复用。
      final fallback = ledgerCategoryFallbackIcon(
        categoryIcon,
        categoryName: categoryName,
      );
      glyph = categoryIcon.isEmpty
          ? Icon(fallback, size: iconSize, color: glyphColor)
          : LedgerIcon(
              icon: categoryIcon,
              size: iconSize,
              color: glyphColor,
              fallback: fallback,
            );
    } else {
      // 未分类/未知：中性色 + 问号，和转账、已分类交易明确区分。
      glyphColor = colorScheme.onSurfaceVariant;
      glyph = Icon(
        Icons.help_outline_rounded,
        size: iconSize,
        color: glyphColor,
      );
    }

    final badge = Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: hasCategory
            ? accent.withValues(alpha: .12)
            : colorScheme.surfaceContainerHigh,
        borderRadius: BorderRadius.circular(size <= 34 ? 9 : 10),
      ),
      child: Center(child: glyph),
    );

    if (!includeSemantics) return ExcludeSemantics(child: badge);
    final explicit = semanticLabel?.trim();
    final label = explicit != null && explicit.isNotEmpty
        ? explicit
        : isLending
        ? '借贷往来'
        : isTransfer
        ? '转账'
        : hasCategory
        ? categoryName.isEmpty
              ? '已分类'
              : '$categoryName分类'
        : '未分类';
    return Semantics(
      label: label,
      child: ExcludeSemantics(child: badge),
    );
  }
}
