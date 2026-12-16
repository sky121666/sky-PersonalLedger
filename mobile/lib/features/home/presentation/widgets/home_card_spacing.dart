import 'package:material_ui/material_ui.dart';

/// 只调整卡片内部留白，不缩放文字、图表或触控区域。
class HomeCardSpacing extends InheritedWidget {
  const HomeCardSpacing({
    super.key,
    required this.expanded,
    required super.child,
  });
  final bool expanded;

  static EdgeInsets padding(
    BuildContext context, [
    EdgeInsets base = const EdgeInsets.all(16),
  ]) {
    final scope = context.dependOnInheritedWidgetOfExactType<HomeCardSpacing>();
    return scope?.expanded == true
        ? base + const EdgeInsets.symmetric(vertical: 10)
        : base;
  }

  @override
  bool updateShouldNotify(HomeCardSpacing oldWidget) =>
      expanded != oldWidget.expanded;
}
