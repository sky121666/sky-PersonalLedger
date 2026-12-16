import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../data/home_preset.dart';
import '../../data/home_repository.dart';
import 'home_layout_editor.dart';

class HomePresetButton extends ConsumerWidget {
  const HomePresetButton({super.key, this.accounts = const []});
  final List<Account> accounts;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(homePresetProvider);
    if (state.value == null && !state.hasError) {
      return const SizedBox.shrink();
    }
    final ledgerKey = ref.watch(homePresetProvider.notifier).ledgerKey;
    return IconButton(
      tooltip: '首页布局',
      key: const ValueKey('home-preset-picker'),
      icon: const Icon(Icons.tune_rounded),
      onPressed: () => showModalBottomSheet<void>(
        context: context,
        sheetAnimationStyle: homeSheetAnimation(context),
        useRootNavigator: true,
        useSafeArea: true,
        isScrollControlled: true,
        constraints: const BoxConstraints(maxWidth: 520),
        builder: (_) => _PresetSheet(ledgerKey: ledgerKey, accounts: accounts),
      ),
    );
  }
}

class _PresetSheet extends ConsumerStatefulWidget {
  const _PresetSheet({required this.ledgerKey, required this.accounts});
  final List<Account> accounts;
  final Object ledgerKey;

  @override
  ConsumerState<_PresetSheet> createState() => _PresetSheetState();
}

class _PresetSheetState extends ConsumerState<_PresetSheet> {
  HomePreset? _saving;
  bool _failed = false;

  Future<void> _choose(HomePreset value) async {
    if (_saving != null ||
        ref.read(homePresetProvider.notifier).ledgerKey != widget.ledgerKey) {
      return;
    }
    setState(() {
      _saving = value;
      _failed = false;
    });
    final saved = await ref.read(homePresetProvider.notifier).select(value);
    if (!mounted ||
        ref.read(homePresetProvider.notifier).ledgerKey != widget.ledgerKey) {
      return;
    }
    if (saved) {
      Navigator.pop(context);
    } else {
      setState(() {
        _saving = null;
        _failed = true;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(homePresetProvider);
    final current = state.value;
    final scheme = Theme.of(context).colorScheme;
    final changed =
        ref.watch(homePresetProvider.notifier).ledgerKey != widget.ledgerKey;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 18),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    '首页布局',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                ),
                IconButton(
                  tooltip: '关闭',
                  onPressed: () => Navigator.pop(context),
                  icon: const Icon(Icons.close_rounded),
                ),
              ],
            ),
            if (changed)
              const Text('账号已变化，请重新打开')
            else if (current == null && !state.hasError)
              const Text('当前版本暂不支持此布局')
            else if (current == null)
              TextButton.icon(
                onPressed: ref.read(homePresetProvider.notifier).reload,
                icon: const Icon(Icons.refresh_rounded),
                label: const Text('重新读取首页布局'),
              )
            else ...[
              for (final value in HomePreset.values)
                ListTile(
                  key: ValueKey('home-preset-${value.name}'),
                  selected: current == value,
                  selectedTileColor: scheme.primaryContainer,
                  selectedColor: scheme.onPrimaryContainer,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                  ),
                  leading: Icon(switch (value) {
                    HomePreset.overview => Icons.donut_large_rounded,
                    HomePreset.budget => Icons.track_changes_rounded,
                    HomePreset.transactions => Icons.receipt_long_outlined,
                  }),
                  title: Text(value.label),
                  trailing: _saving == value
                      ? const SizedBox.square(
                          dimension: 20,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : current == value
                      ? const Icon(Icons.check_rounded)
                      : null,
                  onTap: _saving == null ? () => _choose(value) : null,
                ),
              if (_failed)
                Semantics(
                  liveRegion: true,
                  child: Text(
                    '保存失败，请重试',
                    style: TextStyle(color: scheme.error),
                  ),
                ),
              const Divider(height: 24),
              HomeLayoutEditor(preset: current, accounts: widget.accounts),
            ],
          ],
        ),
      ),
    );
  }
}
