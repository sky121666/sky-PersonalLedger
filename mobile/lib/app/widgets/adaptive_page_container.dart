import 'package:material_ui/material_ui.dart';

class AdaptivePageContainer extends StatelessWidget {
  const AdaptivePageContainer({
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.semanticLabel,
    this.bottomSafeArea = true,
    super.key,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final String? semanticLabel;

  /// Scrollable pages can apply the bottom inset to their final item instead.
  final bool bottomSafeArea;

  /// 构建适配手机和平板宽度的页面容器。
  @override
  Widget build(BuildContext context) {
    final content = Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 960),
        child: Padding(padding: padding, child: child),
      ),
    );
    final label = semanticLabel?.trim();
    return SafeArea(
      bottom: bottomSafeArea,
      child: label == null || label.isEmpty
          ? content
          : Semantics(container: true, label: label, child: content),
    );
  }
}
