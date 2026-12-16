import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../data/home_layout.dart';
import '../../data/home_preset.dart';
import '../../data/home_repository.dart';
import 'home_card_content.dart';

AnimationStyle? homeSheetAnimation(BuildContext context) =>
    MediaQuery.disableAnimationsOf(context)
    ? const AnimationStyle(
        duration: Duration.zero,
        reverseDuration: Duration.zero,
      )
    : null;

/// 当前预设月度卡片的编辑区：上下移动、隐藏/恢复、密度和恢复预设。
///
/// 直接嵌在首页布局面板里，不新开路由，也不改动任何卡片自身的行为。
class HomeLayoutEditor extends ConsumerWidget {
  const HomeLayoutEditor({
    super.key,
    required this.preset,
    this.accounts = const [],
  });
  final List<Account> accounts;

  final HomePreset preset;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final layout = ref.watch(homeLayoutProvider(preset));
    final controller = ref.read(homeLayoutProvider(preset).notifier);
    final owner = ref.watch(homeLayoutOwnerProvider);
    final store = ref.watch(homeLayoutStoreProvider);
    Future<void> save(Future<bool> change) async {
      final saved = await change;
      if (!context.mounted || saved) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('本机布局保存失败，请重试')));
    }

    final used = layout.accountIds;
    final available = [...layout.available];
    if (layout.order.contains(HomeLayoutCard.account) &&
        !layout.isHidden(HomeLayoutCard.account) &&
        accounts.any((a) => !used.contains(a.id))) {
      available.add(HomeLayoutCard.account);
    }
    Future<String?> selectAccount([String? current]) {
      final choices = accounts.where(
        (a) => a.id == current || !used.contains(a.id),
      );
      return showModalBottomSheet<String>(
        context: context,
        sheetAnimationStyle: homeSheetAnimation(context),
        useRootNavigator: true,
        useSafeArea: true,
        isScrollControlled: true,
        builder: (sheet) => SafeArea(
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: MediaQuery.sizeOf(sheet).height * .72,
            ),
            child: ListView(
              shrinkWrap: true,
              children: [
                const ListTile(title: Text('选择账户')),
                if (choices.isEmpty) const ListTile(title: Text('暂无可用账户')),
                for (final account in choices)
                  ListTile(
                    key: ValueKey('home-account-choice-${account.id}'),
                    title: Text(
                      account.name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                    selected: account.id == current,
                    onTap: () => Navigator.pop(sheet, account.id),
                  ),
              ],
            ),
          ),
        ),
      );
    }

    bool stillEditing() =>
        context.mounted &&
        ref.read(homeLayoutOwnerProvider) == owner &&
        identical(ref.read(homeLayoutStoreProvider), store) &&
        ref.read(homeLayoutProvider(preset).notifier) == controller;

    Future<void> addCard() async {
      final card = await showModalBottomSheet<HomeLayoutCard>(
        context: context,
        sheetAnimationStyle: homeSheetAnimation(context),
        useRootNavigator: true,
        useSafeArea: true,
        isScrollControlled: true,
        builder: (sheet) => SafeArea(
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: MediaQuery.sizeOf(sheet).height * .76,
            ),
            child: ListView(
              shrinkWrap: true,
              children: [
                const ListTile(title: Text('添加卡片')),
                for (final item in available)
                  ListTile(
                    key: ValueKey('home-catalog-${item.name}'),
                    leading: Icon(item.icon),
                    title: Text(item.label),
                    trailing: Icon(
                      item == HomeLayoutCard.account
                          ? Icons.chevron_right_rounded
                          : Icons.add_rounded,
                    ),
                    onTap: () => Navigator.pop(sheet, item),
                  ),
              ],
            ),
          ),
        ),
      );
      if (card == null || !stillEditing()) return;
      final id = card == HomeLayoutCard.account ? await selectAccount() : null;
      if (!stillEditing() || (card == HomeLayoutCard.account && id == null)) {
        return;
      }
      await save(controller.add(card, accountId: id));
    }

    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          children: [
            Expanded(child: Text('首页卡片', style: theme.textTheme.titleSmall)),
            if (!layout.readOnly && available.isNotEmpty)
              IconButton(
                key: const ValueKey('home-add-card'),
                tooltip: '添加卡片',
                icon: const Icon(Icons.add_circle_outline_rounded),
                onPressed: addCard,
              ),
            TextButton.icon(
              key: const ValueKey('home-layout-reset'),
              onPressed: layout.readOnly || layout.isDefault
                  ? null
                  : () => save(controller.reset()),
              icon: const Icon(Icons.restart_alt_rounded, size: 18),
              label: const Text('重置'),
            ),
          ],
        ),
        if (layout.readOnly)
          Padding(
            key: const ValueKey('home-layout-readonly'),
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Text(
              '本机布局来自更新的版本，暂时只读；不会覆盖已有安排',
              style: theme.textTheme.bodySmall?.copyWith(
                color: scheme.onSurfaceVariant,
              ),
            ),
          )
        else ...[
          ReorderableListView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            buildDefaultDragHandles: false,
            itemCount: layout.slots.length,
            onReorderItem: (oldIndex, index) {
              final newIndex = index > oldIndex ? index + 1 : index;
              if (newIndex == oldIndex || newIndex == oldIndex + 1) return;
              save(controller.moveTo(oldIndex, newIndex));
            },
            itemBuilder: (context, index) {
              final slot = layout.slots[index];
              final card = slot.card;
              return _LayoutTile(
                key: ValueKey('home-layout-card-${slot.id}'),
                index: index,
                slot: slot,
                onDensity: (density) {
                  if (stillEditing()) {
                    save(controller.setCardDensity(slot.id, density));
                  }
                },
                hidden: layout.isHidden(card),
                optional: !HomeLayout.defaultsFor(preset).contains(card),
                accountName: card == HomeLayoutCard.account
                    ? accounts
                              .where((a) => a.id == slot.accountId)
                              .firstOrNull
                              ?.name ??
                          '重新选择'
                    : null,
                onSelectAccount: () async {
                  final id = await selectAccount(slot.accountId);
                  if (id != null && stillEditing()) {
                    await save(controller.changeAccount(id, slotId: slot.id));
                  }
                },
                first: index == 0,
                last: index == layout.slots.length - 1,
                canHide: layout.visible.length > 1,
                onUp: () => save(controller.move(card, -1, id: slot.id)),
                onDown: () => save(controller.move(card, 1, id: slot.id)),
                onToggle: () => save(
                  HomeLayout.defaultsFor(preset).contains(card) ||
                          layout.isHidden(card)
                      ? controller.toggle(card)
                      : controller.remove(card, id: slot.id),
                ),
              );
            },
          ),
          const SizedBox(height: 4),
          Align(
            alignment: Alignment.centerLeft,
            child: SegmentedButton<HomeLayoutDensity>(
              key: const ValueKey('home-layout-density'),
              showSelectedIcon: false,
              segments: [
                for (final density in HomeLayoutDensity.values)
                  ButtonSegment(
                    value: density,
                    label: Text(density.label, maxLines: 1),
                  ),
              ],
              selected: {layout.density},
              onSelectionChanged: (values) =>
                  save(controller.setDensity(values.first)),
            ),
          ),
        ],
      ],
    );
  }
}

class _LayoutTile extends StatelessWidget {
  const _LayoutTile({
    super.key,
    required this.index,
    required this.slot,
    required this.onDensity,
    required this.hidden,
    required this.optional,
    required this.accountName,
    required this.onSelectAccount,
    required this.first,
    required this.last,
    required this.canHide,
    required this.onUp,
    required this.onDown,
    required this.onToggle,
  });

  final int index;
  final HomeCardSlot slot;
  final ValueChanged<HomeLayoutDensity?> onDensity;
  final bool hidden;
  final bool optional;
  final String? accountName;
  final VoidCallback onSelectAccount;
  final bool first;
  final bool last;
  final bool canHide;
  final VoidCallback onUp;
  final VoidCallback onDown;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final card = slot.card;
    final label = accountName ?? card.label;
    final title = <Widget>[
      ReorderableDragStartListener(
        index: index,
        child: SizedBox.square(
          dimension: 48,
          child: Icon(
            Icons.drag_indicator_rounded,
            size: 20,
            color: scheme.outline,
          ),
        ),
      ),
      const SizedBox(width: 4),
      Expanded(
        child: accountName == null
            ? Text(
                card.label,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: hidden ? scheme.onSurfaceVariant : scheme.onSurface,
                  decoration: hidden ? TextDecoration.lineThrough : null,
                ),
              )
            : TextButton(
                key: ValueKey('home-change-${slot.id}'),
                style: TextButton.styleFrom(
                  padding: EdgeInsets.zero,
                  alignment: Alignment.centerLeft,
                ),
                onPressed: onSelectAccount,
                child: Text(
                  accountName!,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
      ),
    ];
    final actions = <Widget>[
      PopupMenuButton<String>(
        key: ValueKey('home-density-${slot.id}'),
        tooltip: '$label · 卡片密度 · ${slot.density?.label ?? '跟随整体'}',
        icon: Icon(
          switch (slot.density) {
            null => Icons.tune_rounded,
            HomeLayoutDensity.compact => Icons.unfold_less_rounded,
            HomeLayoutDensity.expanded => Icons.unfold_more_rounded,
          },
          size: 20,
          color: slot.density == null
              ? scheme.onSurfaceVariant
              : scheme.primary,
        ),
        itemBuilder: (_) => [
          for (final density in [null, ...HomeLayoutDensity.values])
            CheckedPopupMenuItem(
              value: density?.name ?? 'inherit',
              checked: slot.density == density,
              child: Text(density?.label ?? '跟随整体'),
            ),
        ],
        onSelected: (value) => onDensity(
          value == 'inherit' ? null : HomeLayoutDensity.values.byName(value),
        ),
      ),
      IconButton(
        key: ValueKey('home-layout-up-${slot.id}'),
        tooltip: '上移$label',
        onPressed: first ? null : onUp,
        icon: const Icon(Icons.keyboard_arrow_up_rounded, size: 20),
      ),
      IconButton(
        key: ValueKey('home-layout-down-${slot.id}'),
        tooltip: '下移$label',
        onPressed: last ? null : onDown,
        icon: const Icon(Icons.keyboard_arrow_down_rounded, size: 20),
      ),
      IconButton(
        key: ValueKey('home-layout-toggle-${slot.id}'),
        tooltip: optional && !hidden
            ? '移除$label'
            : hidden
            ? '恢复${card.label}'
            : '隐藏${card.label}',
        onPressed: !hidden && !canHide ? null : onToggle,
        icon: Icon(
          optional && !hidden
              ? Icons.remove_circle_outline_rounded
              : hidden
              ? Icons.visibility_off_outlined
              : Icons.visibility_outlined,
          size: 20,
        ),
      ),
    ];
    return LayoutBuilder(
      builder: (context, constraints) {
        if (constraints.maxWidth <
            244 + MediaQuery.textScalerOf(context).scale(88)) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Row(children: title),
              Wrap(children: actions),
            ],
          );
        }
        return Row(children: [...title, ...actions]);
      },
    );
  }
}
