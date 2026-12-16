import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/widgets/premium_surface.dart';
import '../data/inventory_attention.dart';
import '../data/inventory_models.dart';
import '../data/inventory_rules.dart';

class InventoryAttentionCard extends ConsumerWidget {
  const InventoryAttentionCard({
    super.key,
    required this.items,
    required this.title,
    required this.onAction,
    this.onOpen,
    this.busy = false,
  });
  final List<InventoryItem> items;
  final String title;
  final VoidCallback? onOpen;
  final bool busy;
  final void Function(InventoryItem item, StockBatch? batch) onAction;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final today = formatInventoryDate(DateTime.now());
    return PremiumSurface(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  title,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              ),
              if (onOpen != null)
                TextButton(onPressed: onOpen, child: const Text('查看物品')),
            ],
          ),
          for (final item in items.take(3))
            Builder(
              builder: (context) {
                final rows = inventoryExpiryRows(items: [item], today: today);
                final alert = inventoryItemExpiryAlert(item, today);
                final batch = alert != null
                    ? rows.first.batch
                    : item.batches
                          .where((b) => b.status == StockStatus.low)
                          .firstOrNull;
                final reason = [
                  if (alert != null)
                    alert.label
                  else if (!item.needRestock)
                    inventoryStockSummary(item).label,
                  if (item.needRestock) '待买',
                  if (batch != null && batch.location.isNotEmpty)
                    batch.location,
                ].join(' · ');
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Divider(),
                    Text(
                      '${item.name} · $reason',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                    Wrap(
                      children: [
                        if (batch != null)
                          TextButton(
                            onPressed: busy
                                ? null
                                : () => onAction(item, batch),
                            child: const Text('用完'),
                          ),
                        if (!item.needRestock)
                          TextButton(
                            onPressed: busy ? null : () => onAction(item, null),
                            child: const Text('加入待买'),
                          ),
                        TextButton(
                          onPressed: () async {
                            try {
                              await snoozeInventoryItem(item.id);
                              if (context.mounted) {
                                ref.invalidate(inventorySnoozesProvider);
                              }
                            } catch (_) {
                              if (context.mounted) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(content: Text('无法保存稍后提醒')),
                                );
                              }
                            }
                          },
                          child: const Text('稍后'),
                        ),
                      ],
                    ),
                  ],
                );
              },
            ),
        ],
      ),
    );
  }
}
