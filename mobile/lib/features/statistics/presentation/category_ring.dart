part of 'mobile_statistics_page.dart';

int _categoryCents(double amount) =>
    int.tryParse(amount.toStringAsFixed(2).replaceFirst('.', '')) ?? -1;

bool _canPlotCategories(List<CategoryStatItem> items, double total) {
  final cents = _categoryCents(total);
  if (cents <= 0) return false;
  var remaining = cents;
  for (final item in items) {
    final value = _categoryCents(item.amount);
    if (value < 0 || value > remaining || (value == 0 && item.amount != 0)) {
      return false;
    }
    remaining -= value;
  }
  return remaining < cents;
}

String _categoryShare(double value) =>
    value < 0.05 ? '<0.1%' : _formatPercent(value);

class _CategoryRing extends StatelessWidget {
  const _CategoryRing({
    required this.items,
    required this.total,
    required this.selected,
    required this.rows,
    required this.onSelect,
    required this.onOpen,
  });

  final List<CategoryStatItem> items;
  final double total;
  final int selected;
  final Widget rows;
  final ValueChanged<int> onSelect;
  final ValueChanged<CategoryStatItem> onOpen;

  @override
  Widget build(BuildContext context) {
    // The ranking already orders the positive sectors by amount. Preview the
    // leader without selecting a row or persisting a selection across months.
    final displayedIndex = selected < 0 ? 0 : selected;
    final item = items[displayedIndex];
    final multiple = items.length > 1;
    final headline = selected >= 0 || !multiple
        ? '占比'
        : items[0].amount == items[1].amount
        ? '并列最高'
        : '占比最高';
    final totalCents = _categoryCents(total);
    final share = _categoryShare(
      _categoryCents(item.amount) / totalCents * 100,
    );
    final readout =
        '${_categoryDisplayName(item)} · ${item.count} 笔\n${_formatCurrency(item.amount)}';
    final scheme = Theme.of(context).colorScheme;
    // Paint and hit testing share the same cumulative angles, including tiny slices.
    var sum = 0;
    final ends = items.map((entry) {
      sum += _categoryCents(entry.amount);
      return sum / totalCents * 2 * math.pi;
    }).toList();
    final colors = items
        .map((entry) => _categoryAccentColor(context, entry))
        .toList();
    final large = MediaQuery.textScalerOf(context).scale(14) > 18;
    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 650;
        final vertical = wide || large || constraints.maxWidth < 300;
        final diameter = wide || large ? 184.0 : 136.0;
        final chart = GestureDetector(
          key: const ValueKey('statistics-category-ring'),
          excludeFromSemantics: true,
          behavior: HitTestBehavior.opaque,
          onTapUp: (event) {
            final offset =
                event.localPosition - Offset(diameter / 2, diameter / 2);
            if (offset.distance > diameter / 2) return;
            if (offset.distance < diameter / 2 - _RingPainter.stroke) {
              onSelect(-1);
              return;
            }
            final angle = (offset.direction + math.pi / 2) % (2 * math.pi);
            final index = ends.indexWhere((end) => angle < end);
            if (index >= 0) onSelect(index);
          },
          child: CustomPaint(
            painter: _RingPainter(
              ends,
              colors,
              selected,
              scheme.surface,
              scheme.onSurface,
            ),
            child: SizedBox.square(
              dimension: diameter,
              child: ExcludeSemantics(
                child: Center(
                  child: SizedBox.square(
                    dimension: diameter - _RingPainter.stroke * 2 - 12,
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            headline,
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(color: scheme.onSurfaceVariant),
                          ),
                          Text(
                            share,
                            style: Theme.of(context).textTheme.titleMedium
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        final controls = Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Semantics(
              liveRegion: true,
              child: Text(
                readout,
                semanticsLabel: '$headline $share，$readout',
                key: const ValueKey('statistics-category-readout'),
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium,
              ),
            ),
            if (multiple)
              Wrap(
                alignment: WrapAlignment.center,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  IconButton(
                    tooltip: '上一分类',
                    onPressed: () =>
                        onSelect((displayedIndex - 1) % items.length),
                    icon: const Icon(Icons.chevron_left),
                  ),
                  if (selected >= 0)
                    IconButton(
                      tooltip: '清除分类选择',
                      onPressed: () => onSelect(-1),
                      icon: const Icon(Icons.close, size: 18),
                    )
                  else
                    const SizedBox.square(dimension: 48),
                  IconButton(
                    tooltip: '下一分类',
                    onPressed: () =>
                        onSelect((displayedIndex + 1) % items.length),
                    icon: const Icon(Icons.chevron_right),
                  ),
                ],
              ),
            // Reserve the action inside the ring height so the arrows stay
            // under the thumb after the first selection.
            if (selected >= 0 || !multiple)
              TextButton(
                onPressed: () => onOpen(item),
                child: const Text('查看明细'),
              )
            else if (!vertical)
              const SizedBox(height: 48),
          ],
        );
        final panel = Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: vertical
              ? Column(children: [chart, const SizedBox(height: 8), controls])
              : Row(
                  children: [
                    chart,
                    const SizedBox(width: 8),
                    Expanded(child: controls),
                  ],
                ),
        );
        if (wide) {
          return Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(width: 220, child: panel),
              const SizedBox(width: 16),
              Expanded(child: rows),
            ],
          );
        }
        return Column(children: [panel, rows]);
      },
    );
  }
}

class _RingPainter extends CustomPainter {
  const _RingPainter(
    this.ends,
    this.colors,
    this.selected,
    this.surface,
    this.ink,
  );
  static const stroke = 28.0;
  final List<double> ends;
  final List<Color> colors;
  final int selected;
  final Color surface;
  final Color ink;

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final radius = (size.shortestSide - stroke) / 2;
    final bounds = Rect.fromCircle(center: center, radius: radius);
    final brush = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke;
    if (ends.last < math.pi * 2) {
      canvas.drawArc(
        bounds,
        ends.last - math.pi / 2,
        math.pi * 2 - ends.last,
        false,
        brush..color = ink.withValues(alpha: .09),
      );
    }
    var start = 0.0;
    for (final (index, end) in ends.indexed) {
      final gap = ends.length == 1
          ? 0.0
          : math.min(1.5 / radius, (end - start) / 8);
      canvas.drawArc(
        bounds,
        start - math.pi / 2,
        end - start - gap,
        false,
        brush..color = colors[index],
      );
      start = end;
    }
    if (selected >= 0) {
      final from = selected == 0 ? 0.0 : ends[selected - 1];
      final point =
          center +
          Offset.fromDirection(
            (from + ends[selected]) / 2 - math.pi / 2,
            radius,
          );
      canvas.drawCircle(point, 7, Paint()..color = surface);
      canvas.drawCircle(point, 4, Paint()..color = ink);
    }
  }

  @override
  bool shouldRepaint(_RingPainter oldDelegate) =>
      oldDelegate.ends != ends ||
      oldDelegate.colors != colors ||
      oldDelegate.selected != selected ||
      oldDelegate.surface != surface ||
      oldDelegate.ink != ink;
}
