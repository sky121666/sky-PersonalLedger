import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/theme/app_theme.dart';
import '../../../app/widgets/finance_dashboard_widgets.dart';
import '../../../app/widgets/premium_surface.dart';
import '../../../core/formatters/money_formatter.dart';
import '../data/asset_trend_models.dart';
import '../data/net_worth_repository.dart';

/// 可单独嵌入的账户资产趋势卡片。
///
/// 数据来自账户余额日志，与“确认后净值”分开呈现；窄屏、暗色模式下均按
/// 单列布局，不依赖父级滚动或外部状态。
class AssetTrendCard extends ConsumerWidget {
  const AssetTrendCard({
    this.months = 12,
    this.chartHeight = 148,
    this.showBalances = true,
    super.key,
  });

  final bool showBalances;

  final int months;
  final double chartHeight;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colorScheme = Theme.of(context).colorScheme;
    final financeColors = AppTheme.financeColors(context);
    final assetColor = financeColors.series[1];
    final debtColor = financeColors.expense;
    final netColor = colorScheme.primary;
    final state = ref.watch(assetTrendProvider(months));
    return PremiumSurface(
      key: const ValueKey('asset-trend-card'),
      semanticLabel: '资产趋势',
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              IconBadge(
                icon: Icons.show_chart,
                color: assetColor,
                size: 36,
                iconSize: 19,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '资产趋势',
                      style: Theme.of(context).textTheme.titleSmall
                          ?.copyWith(fontWeight: FontWeight.w700),
                    ),
                    Text(
                      '近 $months 月 · 账户余额',
                      style: Theme.of(context).textTheme.labelSmall
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                  ],
                ),
              ),
              IconButton(
                key: const ValueKey('asset-trend-refresh'),
                tooltip: '刷新资产趋势',
                visualDensity: VisualDensity.compact,
                onPressed: state.isLoading
                    ? null
                    : () => ref.invalidate(assetTrendProvider(months)),
                icon: const Icon(Icons.refresh, size: 18),
              ),
            ],
          ),
          const SizedBox(height: 10),
          state.when(
            loading: () => SizedBox(
              height: chartHeight,
              child: Center(
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: assetColor,
                      ),
                    ),
                    const SizedBox(width: 10),
                    Text(
                      '趋势加载中',
                      style: Theme.of(context).textTheme.labelMedium
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                  ],
                ),
              ),
            ),
            error: (error, _) => SizedBox(
              height: chartHeight,
              child: Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      '趋势暂不可用',
                      style: Theme.of(context).textTheme.labelMedium
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                    const SizedBox(height: 4),
                    TextButton.icon(
                      key: const ValueKey('asset-trend-retry'),
                      onPressed: () =>
                          ref.invalidate(assetTrendProvider(months)),
                      icon: const Icon(Icons.refresh, size: 16),
                      label: const Text('重试'),
                    ),
                  ],
                ),
              ),
            ),
            data: (trend) => trend.isEmpty
                ? SizedBox(
                    height: chartHeight,
                    child: Center(
                      child: Text(
                        '暂无账户余额历史',
                        key: const ValueKey('asset-trend-empty'),
                        style: Theme.of(context).textTheme.labelMedium
                            ?.copyWith(color: colorScheme.onSurfaceVariant),
                      ),
                    ),
                  )
                : _AssetTrendBody(
                    showBalances: showBalances,
                    trend: trend,
                    chartHeight: chartHeight,
                    assetColor: assetColor,
                    debtColor: debtColor,
                    netColor: netColor,
                  ),
          ),
        ],
      ),
    );
  }
}

class _AssetTrendBody extends StatelessWidget {
  const _AssetTrendBody({
    required this.showBalances,
    required this.trend,
    required this.chartHeight,
    required this.assetColor,
    required this.debtColor,
    required this.netColor,
  });

  final AssetTrend trend;
  final bool showBalances;
  final double chartHeight;
  final Color assetColor;
  final Color debtColor;
  final Color netColor;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final items = trend.items;
    final labelStyle = Theme.of(context).textTheme.labelSmall
        ?.copyWith(color: colorScheme.onSurfaceVariant, fontSize: 10);
    final middle = items[items.length ~/ 2];
    final last = items.last;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (showBalances)
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '当前净值',
                      style: Theme.of(context).textTheme.labelSmall
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                    ),
                    Text(
                      formatMoney(trend.currentNetWorth),
                      key: const ValueKey('asset-trend-current-net-worth'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w800,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Wrap(
                spacing: 10,
                runSpacing: 4,
                alignment: WrapAlignment.end,
                children: [
                  _TrendLegend(label: '资产', color: assetColor),
                  _TrendLegend(label: '负债', color: debtColor),
                  _TrendLegend(label: '净值', color: netColor),
                ],
              ),
            ],
          )
        else
          Wrap(
            spacing: 16,
            runSpacing: 4,
            children: [
              _TrendLegend(label: '资产', color: assetColor),
              _TrendLegend(label: '负债', color: debtColor),
              _TrendLegend(label: '净值', color: netColor),
            ],
          ),
        const SizedBox(height: 10),
        Semantics(
          container: true,
          label: !showBalances
              ? '账户趋势，${items.first.month} 至 ${items.last.month}，期末净值 ${formatMoney(last.netWorth)}'
              : '资产趋势，${items.length} 个月，当前资产 ${formatMoney(trend.currentAssets)}，'
                    '负债 ${formatMoney(trend.currentDebts)}，净值 ${formatMoney(trend.currentNetWorth)}',
          child: SizedBox(
            key: const ValueKey('asset-trend-chart'),
            height: chartHeight,
            width: double.infinity,
            child: CustomPaint(
              painter: _AssetTrendPainter(
                items: items,
                assetColor: assetColor,
                debtColor: debtColor,
                netColor: netColor,
                gridColor: colorScheme.outlineVariant.withValues(alpha: 0.42),
              ),
            ),
          ),
        ),
        const SizedBox(height: 6),
        if (items.length == 1)
          Center(child: Text(items.first.shortLabel, style: labelStyle))
        else
          Row(
            children: [
              Expanded(child: Text(items.first.shortLabel, style: labelStyle)),
              if (items.length >= 3)
                Expanded(
                  child: Text(
                    middle.shortLabel,
                    textAlign: TextAlign.center,
                    style: labelStyle,
                  ),
                ),
              Expanded(
                child: Text(
                  last.shortLabel,
                  textAlign: TextAlign.right,
                  style: labelStyle,
                ),
              ),
            ],
          ),
        if (showBalances) const Divider(height: 18),
        if (showBalances)
          Row(
            children: [
              Expanded(
                child: _TrendStat(
                  label: '账户资产',
                  amount: trend.currentAssets,
                  color: assetColor,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: _TrendStat(
                  label: '账户负债',
                  amount: trend.currentDebts,
                  color: debtColor,
                ),
              ),
            ],
          ),
      ],
    );
  }
}

class _TrendLegend extends StatelessWidget {
  const _TrendLegend({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 7,
          height: 7,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
        const SizedBox(width: 4),
        Text(
          label,
          style: Theme.of(context).textTheme.labelSmall
              ?.copyWith(color: Theme.of(context).colorScheme.onSurfaceVariant),
        ),
      ],
    );
  }
}

class _TrendStat extends StatelessWidget {
  const _TrendStat({
    required this.label,
    required this.amount,
    required this.color,
  });

  final String label;
  final double amount;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(color: color, shape: BoxShape.circle),
            ),
            const SizedBox(width: 5),
            Text(
              label,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
        const SizedBox(height: 2),
        Text(
          formatMoney(amount),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context).textTheme.titleSmall?.copyWith(
            fontWeight: FontWeight.w700,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}

class _AssetTrendPainter extends CustomPainter {
  const _AssetTrendPainter({
    required this.items,
    required this.assetColor,
    required this.debtColor,
    required this.netColor,
    required this.gridColor,
  });

  final List<AssetTrendItem> items;
  final Color assetColor;
  final Color debtColor;
  final Color netColor;
  final Color gridColor;

  @override
  void paint(Canvas canvas, Size size) {
    if (items.isEmpty || size.width <= 0 || size.height <= 0) return;
    const topPadding = 6.0;
    const bottomPadding = 4.0;
    final chartHeight = math.max(1.0, size.height - topPadding - bottomPadding);
    final values = <double>[
      for (final item in items) ...[
        item.totalAssets,
        item.totalDebts,
        item.netWorth,
      ],
    ];
    var minValue = values.reduce(math.min);
    var maxValue = values.reduce(math.max);
    if (minValue == maxValue) {
      minValue -= 1;
      maxValue += 1;
    }
    final range = maxValue - minValue;
    minValue -= range * 0.08;
    maxValue += range * 0.08;

    double yOf(double value) {
      final ratio = (value - minValue) / (maxValue - minValue);
      return topPadding + chartHeight * (1 - ratio);
    }

    final gridPaint = Paint()
      ..color = gridColor
      ..strokeWidth = 1;
    for (var index = 0; index < 3; index++) {
      final y = topPadding + chartHeight * (index / 2);
      canvas.drawLine(Offset(0, y), Offset(size.width, y), gridPaint);
    }

    final step = items.length == 1 ? 0.0 : size.width / (items.length - 1);
    double xOf(int index) => items.length == 1 ? size.width / 2 : step * index;

    Path buildPath(double Function(AssetTrendItem item) pick) {
      final path = Path();
      for (var index = 0; index < items.length; index++) {
        final point = Offset(xOf(index), yOf(pick(items[index])));
        if (index == 0) {
          path.moveTo(point.dx, point.dy);
        } else {
          path.lineTo(point.dx, point.dy);
        }
      }
      return path;
    }

    // 净值线下方的淡色填充让净值为负时也能看清基线关系。
    final netPath = buildPath((item) => item.netWorth);
    final fillPath = Path.from(netPath)
      ..lineTo(xOf(items.length - 1), size.height)
      ..lineTo(xOf(0), size.height)
      ..close();
    canvas.drawPath(
      fillPath,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            netColor.withValues(alpha: 0.16),
            netColor.withValues(alpha: 0.01),
          ],
        ).createShader(Offset.zero & size),
    );

    void drawSeries(Path path, Color color, double width, {double? lastValue}) {
      canvas.drawPath(
        path,
        Paint()
          ..color = color
          ..style = PaintingStyle.stroke
          ..strokeWidth = width
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round,
      );
      if (lastValue == null) return;
      canvas.drawCircle(
        Offset(xOf(items.length - 1), yOf(lastValue)),
        3,
        Paint()..color = color,
      );
    }

    drawSeries(buildPath((item) => item.totalAssets), assetColor, 1.7);
    drawSeries(buildPath((item) => item.totalDebts), debtColor, 1.7);
    drawSeries(netPath, netColor, 2.3, lastValue: items.last.netWorth);
  }

  @override
  bool shouldRepaint(covariant _AssetTrendPainter oldDelegate) {
    return oldDelegate.items != items ||
        oldDelegate.assetColor != assetColor ||
        oldDelegate.debtColor != debtColor ||
        oldDelegate.netColor != netColor ||
        oldDelegate.gridColor != gridColor;
  }
}
