part of 'main_shell_page.dart';

class NavigationEditor extends StatefulWidget {
  const NavigationEditor({required this.initial, super.key});
  final List<ShellDestination> initial;

  @override
  State<NavigationEditor> createState() => _NavigationEditorState();
}

class _NavigationEditorState extends State<NavigationEditor> {
  late List<ShellDestination> slots = [...widget.initial];
  int active = 0;

  void swap() => setState(() => slots = slots.reversed.toList());

  void choose(ShellDestination entry) {
    if (slots[active] == entry) return;
    if (slots[1 - active] == entry) return swap();
    setState(() {
      slots[active] = entry;
      active = 1 - active;
    });
  }

  Widget _slot(int index) {
    final selected = active == index;
    final entry = slots[index];
    void activate() => setState(() => active = index);
    return Expanded(
      child: Semantics(
        key: ValueKey('navigation-slot-$index'),
        button: true,
        selected: selected,
        label: '记一笔${index == 0 ? '左侧' : '右侧'}，${entry.title}',
        excludeSemantics: true,
        onTap: activate,
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            onTap: activate,
            customBorder: const StadiumBorder(),
            child: Center(
              child: _DestinationFace(
                entry: entry,
                selected: selected,
                preview: true,
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _fixed(Widget child) => Expanded(
    child: ExcludeSemantics(
      child: IgnorePointer(
        child: Opacity(opacity: .42, child: Center(child: child)),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
    final short = MediaQuery.sizeOf(context).height < 400;
    final changed =
        slots[0] != widget.initial[0] || slots[1] != widget.initial[1];
    final defaults =
        slots[0] == ShellDestination.defaults[0] &&
        slots[1] == ShellDestination.defaults[1];
    return SafeArea(
      top: false,
      child: Padding(
        padding: EdgeInsets.fromLTRB(12, short ? 0 : 8, 12, short ? 4 : 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    '自定义导航',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                IconButton(
                  tooltip: '交换顺序',
                  onPressed: swap,
                  icon: const Icon(Icons.swap_horiz_rounded),
                ),
                const CloseButton(),
              ],
            ),
            if (!short) const SizedBox(height: 8),
            _DockSurface(
              key: const ValueKey('navigation-preview'),
              children: [
                _fixed(
                  const _DestinationFace(
                    entry: ShellDestination.home,
                    selected: false,
                  ),
                ),
                _slot(0),
                _fixed(_AddFace(colors: colors, down: false)),
                _slot(1),
                _fixed(
                  const _DestinationFace(
                    entry: ShellDestination.profile,
                    selected: false,
                  ),
                ),
              ],
            ),
            SizedBox(height: short ? 6 : 14),
            Flexible(
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final columns = (constraints.maxWidth / (98 * scale))
                      .floor()
                      .clamp(1, 4);
                  final width =
                      (constraints.maxWidth - 6 * (columns - 1)) / columns;
                  return SingleChildScrollView(
                    child: Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      children: [
                        for (final item in ShellDestination.choices)
                          SizedBox(
                            width: width,
                            child: _NavigationChoice(
                              entry: item,
                              selected: slots[active] == item,
                              onTap: () => choose(item),
                            ),
                          ),
                      ],
                    ),
                  );
                },
              ),
            ),
            SizedBox(height: short ? 4 : 12),
            Row(
              children: [
                Expanded(
                  child: TextButton(
                    onPressed: defaults
                        ? null
                        : () => setState(() {
                            slots = [...ShellDestination.defaults];
                            active = 0;
                          }),
                    child: const FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text('恢复默认'),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: FilledButton(
                    onPressed: changed
                        ? () => Navigator.pop(context, slots)
                        : null,
                    child: const Text('保存'),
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

class _NavigationChoice extends StatelessWidget {
  const _NavigationChoice({
    required this.entry,
    required this.selected,
    required this.onTap,
  });
  final ShellDestination entry;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final ink = selected ? colors.primary : colors.onSurfaceVariant;
    return Semantics(
      selected: selected,
      button: true,
      label: entry.title,
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        color: selected ? ink.withValues(alpha: .11) : Colors.transparent,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          key: ValueKey('navigation-choice-${entry.id}'),
          borderRadius: BorderRadius.circular(14),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 50),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
              child: Row(
                children: [
                  Icon(
                    selected ? Icons.check_circle_rounded : entry.icon,
                    size: 19,
                    color: ink,
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      entry.title,
                      style: theme.textTheme.labelLarge?.copyWith(
                        color: selected ? ink : colors.onSurface,
                        fontWeight: selected
                            ? FontWeight.w700
                            : FontWeight.w500,
                        letterSpacing: 0,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
