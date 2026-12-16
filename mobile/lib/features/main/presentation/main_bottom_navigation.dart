part of 'main_shell_page.dart';

class _PremiumBottomNavigation extends StatelessWidget {
  const _PremiumBottomNavigation({
    required this.destinations,
    required this.selectedIndex,
    required this.onDestinationSelected,
    required this.onQuickTransaction,
  });

  final List<ShellDestination> destinations;
  final int selectedIndex;
  final ValueChanged<int> onDestinationSelected;
  final VoidCallback onQuickTransaction;

  @override
  Widget build(BuildContext context) {
    // Content can pass beneath the dock while scrolling. The Scaffold
    // reports its full extent to each branch for the last item's clearance.
    final canvas = Theme.of(context).scaffoldBackgroundColor;
    // Mirror a one-sided cutout while there is room for five 48 dp targets.
    final safe = MediaQuery.paddingOf(context);
    final cutout = safe.left > safe.right ? safe.left : safe.right;
    const minDockWidth = 5 * 48.0 + 2 * 6.0;
    final remaining = MediaQuery.sizeOf(context).width - minDockWidth - cutout;
    final side = remaining.clamp(0.0, cutout < 12 ? 12.0 : cutout);
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Fade the content to the canvas over the same distance regardless
        // of keyboard, font scale and gesture inset. Drags still reach it.
        IgnorePointer(
          child: Container(
            height: 20,
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [canvas.withValues(alpha: 0), canvas],
              ),
            ),
          ),
        ),
        ColoredBox(
          color: canvas,
          child: SafeArea(
            top: false,
            maintainBottomViewPadding: true,
            minimum: EdgeInsets.fromLTRB(side, 0, side, 10),
            child: Center(
              heightFactor: 1,
              child: _DockSurface(
                key: const ValueKey('main-shell-dock'),
                children: [
                  for (final (i, destination) in destinations.indexed) ...[
                    if (i == 2)
                      Expanded(child: _DockKey(onTap: onQuickTransaction)),
                    Expanded(
                      child: _DockKey(
                        destination: destination,
                        selected: selectedIndex == i,
                        onTap: () => onDestinationSelected(i),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _DockSurface extends StatelessWidget {
  const _DockSurface({required this.children, super.key});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final dark = colors.brightness == Brightness.dark;
    final extra = (MediaQuery.textScalerOf(context).scale(12) - 12).clamp(
      0.0,
      12.0,
    );
    return Container(
      constraints: const BoxConstraints(maxWidth: 520),
      height: 64 + extra,
      padding: const EdgeInsets.symmetric(horizontal: 6),
      decoration: ShapeDecoration(
        color: dark ? colors.surfaceContainerLow : colors.surface,
        shape: StadiumBorder(
          side: BorderSide(
            color: colors.onSurface.withValues(alpha: dark ? .12 : .065),
            width: .7,
            strokeAlign: BorderSide.strokeAlignOutside,
          ),
        ),
        shadows: [
          BoxShadow(
            color: colors.shadow.withValues(alpha: dark ? .24 : .075),
            offset: const Offset(0, 3),
            blurRadius: 14,
          ),
        ],
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: children,
      ),
    );
  }
}

/// One fixed hit area per key. Only its face responds to pressure.
class _DockKey extends StatefulWidget {
  const _DockKey({
    required this.onTap,
    this.destination,
    this.selected = false,
  });

  final VoidCallback onTap;
  final ShellDestination? destination;
  final bool selected;

  @override
  State<_DockKey> createState() => _DockKeyState();
}

class _DockKeyState extends State<_DockKey> {
  bool _down = false;

  void _setDown(bool down) {
    if (down != _down) setState(() => _down = down);
  }

  @override
  Widget build(BuildContext context) {
    final entry = widget.destination;
    final reduced = MediaQuery.disableAnimationsOf(context);
    final quick = entry == null;
    final colors = Theme.of(context).colorScheme;
    final label = entry?.title ?? '记一笔';
    final face = quick
        ? _AddFace(colors: colors, down: _down)
        : _DestinationFace(entry: entry, selected: widget.selected);
    return Semantics(
      button: true,
      selected: quick ? null : widget.selected,
      label: label,
      onTap: widget.onTap,
      excludeSemantics: true,
      child: Material(
        type: MaterialType.transparency,
        child: Listener(
          onPointerDown: (_) => _setDown(true),
          onPointerUp: (_) => _setDown(false),
          onPointerCancel: (_) => _setDown(false),
          child: InkWell(
            key: ValueKey(
              quick
                  ? 'main-shell-quick-transaction'
                  : 'main-shell-tab-${entry.id}',
            ),
            onTap: widget.onTap,
            onTapCancel: () => _setDown(false),
            customBorder: const StadiumBorder(),
            splashFactory: NoSplash.splashFactory,
            highlightColor: colors.primary.withValues(alpha: .07),
            child: AnimatedScale(
              alignment: const Alignment(0, .35),
              scale: reduced || !_down ? 1 : (quick ? .925 : .95),
              duration: reduced
                  ? Duration.zero
                  : (_down ? MotionTokens.instant : MotionTokens.short),
              curve: MotionTokens.curveStandard,
              child: Center(child: face),
            ),
          ),
        ),
      ),
    );
  }
}

class _DestinationFace extends StatelessWidget {
  const _DestinationFace({
    required this.entry,
    required this.selected,
    this.preview = false,
  });
  final bool preview;

  final ShellDestination entry;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final foreground = selected ? colors.primary : colors.onSurfaceVariant;
    final reduced = MediaQuery.disableAnimationsOf(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 72),
        child: Stack(
          fit: StackFit.expand,
          alignment: Alignment.center,
          children: [
            // Cross-fade in place so the highlight never runs across Add.
            AnimatedOpacity(
              duration: reduced ? Duration.zero : MotionTokens.instant,
              curve: MotionTokens.curveStandard,
              opacity: selected ? 1 : 0,
              child: DecoratedBox(
                key: selected && !preview
                    ? const ValueKey('main-shell-selection-indicator')
                    : null,
                decoration: ShapeDecoration(
                  shape: const StadiumBorder(),
                  color: colors.primary.withValues(
                    alpha: colors.brightness == Brightness.dark ? .22 : .145,
                  ),
                ),
              ),
            ),
            Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(
                  selected ? entry.selectedIcon : entry.icon,
                  size: 23,
                  color: foreground,
                ),
                const SizedBox(height: 2),
                Flexible(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      entry.label,
                      maxLines: 1,
                      style: theme.textTheme.labelMedium?.copyWith(
                        fontSize: 12,
                        height: 1.18,
                        letterSpacing: 0,
                        fontWeight: selected
                            ? FontWeight.w700
                            : FontWeight.w500,
                        color: foreground,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _AddFace extends StatelessWidget {
  const _AddFace({required this.colors, required this.down});

  final ColorScheme colors;
  final bool down;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: '记一笔',
      excludeFromSemantics: true,
      child: Container(
        key: const ValueKey('main-shell-add-face'),
        width: 48,
        height: 48,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: down
              ? Color.lerp(colors.primary, colors.onPrimary, .14)
              : colors.primary,
          boxShadow: [
            BoxShadow(
              color: colors.primary.withValues(alpha: down ? .06 : .16),
              offset: Offset(0, down ? 1 : 3),
              blurRadius: down ? 2 : 7,
            ),
          ],
        ),
        child: Icon(Icons.add_rounded, color: colors.onPrimary, size: 31),
      ),
    );
  }
}
