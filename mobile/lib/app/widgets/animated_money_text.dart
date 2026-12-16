import 'package:material_ui/material_ui.dart';

import '../../core/formatters/money_formatter.dart';
import '../theme/motion_tokens.dart';

class AnimatedMoneyText extends StatefulWidget {
  const AnimatedMoneyText({
    super.key,
    required this.amount,
    this.currencySymbol = '¥',
    this.style,
  });

  final double amount;
  final String currencySymbol;
  final TextStyle? style;

  @override
  State<AnimatedMoneyText> createState() => _AnimatedMoneyTextState();
}

class _AnimatedMoneyTextState extends State<AnimatedMoneyText>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;
  CurvedAnimation? _curvedAnimation;
  late Animation<double> _animation;
  bool _reduceMotion = false;

  static bool _sameAmount(double a, double b) => (a.isNaN && b.isNaN) || a == b;

  void _snapTo(double amount) {
    _controller.stop();
    _controller.value = 1;
    _curvedAnimation?.dispose();
    _curvedAnimation = null;
    _animation = AlwaysStoppedAnimation<double>(amount);
  }

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: MotionTokens.medium,
      value: 1,
    );
    _animation = AlwaysStoppedAnimation<double>(widget.amount);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final reduceMotion =
        MediaQuery.maybeOf(context)?.disableAnimations ?? false;
    if (reduceMotion == _reduceMotion) return;
    _reduceMotion = reduceMotion;
    if (_reduceMotion) {
      _snapTo(widget.amount);
    }
  }

  @override
  void didUpdateWidget(covariant AnimatedMoneyText oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_sameAmount(oldWidget.amount, widget.amount)) return;
    final from = _animation.value;
    if (_reduceMotion || !widget.amount.isFinite || !from.isFinite) {
      _snapTo(widget.amount);
      return;
    }
    _curvedAnimation?.dispose();
    final curved = CurvedAnimation(
      parent: _controller,
      curve: MotionTokens.curveStandard,
    );
    _curvedAnimation = curved;
    _animation = Tween<double>(begin: from, end: widget.amount).animate(curved);
    _controller.forward(from: 0);
  }

  @override
  void dispose() {
    _curvedAnimation?.dispose();
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final effectiveStyle =
        (widget.style ?? Theme.of(context).textTheme.titleLarge)?.copyWith(
          fontFeatures: const [FontFeature.tabularFigures()],
        );
    final semanticValue = _formatMoney(widget.amount);

    return Semantics(
      label: semanticValue,
      child: ExcludeSemantics(
        child: AnimatedBuilder(
          animation: _controller,
          builder: (context, child) =>
              Text(_formatMoney(_animation.value), style: effectiveStyle),
        ),
      ),
    );
  }

  String _formatMoney(double value) {
    return formatMoney(value, currencySymbol: widget.currencySymbol);
  }
}
