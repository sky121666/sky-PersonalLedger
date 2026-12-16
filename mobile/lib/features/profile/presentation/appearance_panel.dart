import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/theme/app_theme.dart';
import '../../../app/theme/theme_mode_controller.dart';
import '../../../app/widgets/premium_surface.dart';
import 'custom_color_editor.dart';

class AppearancePanel extends ConsumerWidget {
  const AppearancePanel({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final saved = ref.watch(themeControllerProvider);
    // 只在保存值改变时重置预览草稿。
    return _Editor(key: ObjectKey(saved), saved: saved);
  }
}

class _Editor extends ConsumerStatefulWidget {
  const _Editor({super.key, required this.saved});

  final AppThemeSettings saved;

  @override
  ConsumerState<_Editor> createState() => _EditorState();
}

class _EditorState extends ConsumerState<_Editor> {
  late AppThemeSettings draft = widget.saved;
  bool saving = false;
  bool failed = false;

  static const prefix = 'profile-theme';

  void change(AppThemeSettings value) => setState(() {
    draft = value;
    failed = false;
  });

  Future<void> apply() async {
    setState(() {
      saving = true;
      failed = false;
    });
    final ok = await ref
        .read(themeControllerProvider.notifier)
        .apply(draft, expected: widget.saved);
    if (mounted) {
      setState(() {
        saving = false;
        failed = !ok;
      });
    }
  }

  Widget choice(
    String id,
    String label,
    bool selected,
    AppThemeSettings value, {
    String group = '',
    Color? color,
  }) {
    final tap = saving ? null : () => change(value);
    return Semantics(
      key: ValueKey('$prefix-$id'),
      button: true,
      selected: selected,
      enabled: !saving,
      onTap: tap,
      excludeSemantics: true,
      label: '$group$label${selected ? '，已选择' : ''}',
      child: ChoiceChip(
        showCheckmark: true,
        checkmarkColor: color == null
            ? null
            : ThemeData.estimateBrightnessForColor(color) == Brightness.dark
            ? Colors.white
            : Colors.black,
        label: Text(label),
        avatar: color == null ? null : CircleAvatar(backgroundColor: color),
        selected: selected,
        onSelected: tap == null ? null : (_) => tap(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final brightness = switch (draft.mode) {
      AppThemeMode.system => MediaQuery.platformBrightnessOf(context),
      AppThemeMode.light => Brightness.light,
      AppThemeMode.dark => Brightness.dark,
    };
    ThemeData previewTheme(CustomPalette custom) =>
        brightness == Brightness.dark
        ? AppTheme.darkTheme(draft.palette, draft.appearance, custom)
        : AppTheme.lightTheme(draft.palette, draft.appearance, custom);
    final custom = draft.custom;
    final theme = previewTheme(custom);

    Widget swatch(
      String id,
      String label,
      Color color,
      CustomPalette Function(Color) update,
    ) {
      return OutlinedButton.icon(
        key: ValueKey('$prefix-custom-$id'),
        style: OutlinedButton.styleFrom(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          minimumSize: const Size(0, 48),
        ),
        onPressed: saving
            ? null
            : () async {
                final selected = await showModalBottomSheet<Color>(
                  context: context,
                  isScrollControlled: true,
                  clipBehavior: Clip.antiAlias,
                  useSafeArea: true,
                  builder: (_) => Theme(
                    data: theme,
                    child: Material(
                      color: theme.colorScheme.surface,
                      child: CustomColorEditor(
                        label: label,
                        initial: color,
                        preview: (value) => Theme(
                          data: previewTheme(update(value)),
                          child: const _Preview(showCard: true),
                        ),
                      ),
                    ),
                  ),
                );
                if (mounted && selected != null) {
                  change(draft.copyWith(custom: update(selected)));
                }
              },
        icon: DecoratedBox(
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: color,
            border: Border.all(color: theme.colorScheme.outlineVariant),
          ),
          child: const SizedBox.square(dimension: 22),
        ),
        label: Text(label),
      );
    }

    final edited = !draft.matches(widget.saved) && !saving;
    const labels = ['系统', '浅色', '深色'];
    return Theme(
      data: theme,
      child: Material(
        key: const ValueKey('profile-appearance-panel'),
        color: theme.scaffoldBackgroundColor,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: theme.colorScheme.outlineVariant),
        ),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('外观', style: theme.textTheme.titleMedium),
              Wrap(
                spacing: 6,
                children: [
                  for (final mode in AppThemeMode.values)
                    choice(
                      'mode-${mode.name}',
                      labels[mode.index],
                      draft.mode == mode,
                      draft.copyWith(mode: mode),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              Text('整套外观', style: theme.textTheme.labelLarge),
              Wrap(
                spacing: 6,
                children: [
                  for (final appearance in AppThemeAppearance.values)
                    choice(
                      'appearance-${appearance.id}',
                      appearance.label,
                      draft.appearance == appearance,
                      draft.copyWith(appearance: appearance),
                      group: '整套外观 ',
                      color: appearance.accentColor(brightness),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              SwitchListTile(
                key: const ValueKey('$prefix-custom-toggle'),
                contentPadding: EdgeInsets.zero,
                title: Text('自定义配色', style: theme.textTheme.titleSmall),
                value: custom.enabled,
                onChanged: saving
                    ? null
                    : (enabled) => change(
                        draft.copyWith(
                          custom: custom.copyWith(enabled: enabled),
                        ),
                      ),
              ),
              if (custom.enabled) ...[
                LayoutBuilder(
                  builder: (context, constraints) {
                    final minWidth =
                        64 + MediaQuery.textScalerOf(context).scale(14) * 3;
                    final columns = constraints.maxWidth >= minWidth * 4 + 24
                        ? 4
                        : constraints.maxWidth >= minWidth * 2 + 8
                        ? 2
                        : 1;
                    final width =
                        (constraints.maxWidth - (columns - 1) * 8) / columns;
                    return Wrap(
                      spacing: 8,
                      runSpacing: 4,
                      children: [
                        for (final button in [
                          swatch(
                            'primary',
                            '主色',
                            custom.primary,
                            (c) => custom.copyWith(primary: c),
                          ),
                          swatch(
                            'card',
                            '收支卡',
                            custom.card,
                            (c) => custom.copyWith(card: c),
                          ),
                          swatch(
                            'income',
                            '收入',
                            custom.income,
                            (c) => custom.copyWith(income: c),
                          ),
                          swatch(
                            'expense',
                            '支出',
                            custom.expense,
                            (c) => custom.copyWith(expense: c),
                          ),
                        ])
                          SizedBox(width: width, child: button),
                      ],
                    );
                  },
                ),
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      custom.income == custom.expense
                          ? '收支同色，曲线可能难以区分'
                          : '自动适配明暗和对比度',
                      style: theme.textTheme.labelSmall,
                    ),
                    TextButton(
                      key: const ValueKey('$prefix-custom-reset'),
                      onPressed: saving
                          ? null
                          : () => change(
                              draft.copyWith(custom: const CustomPalette()),
                            ),
                      child: const Text('恢复默认'),
                    ),
                  ],
                ),
              ] else ...[
                Text('收支配色', style: theme.textTheme.labelLarge),
                Wrap(
                  spacing: 6,
                  children: [
                    for (final palette in AppThemePalette.selectableValues)
                      choice(
                        'palette-${palette.id}',
                        palette.label,
                        draft.palette == palette,
                        draft.copyWith(palette: palette),
                        group: '收支配色 ',
                        color: palette.displayAccentColor,
                      ),
                  ],
                ),
              ],
              const SizedBox(height: 10),
              _Preview(
                key: const ValueKey('$prefix-preview'),
                showCard: custom.enabled,
              ),
              if (failed)
                Semantics(
                  liveRegion: true,
                  child: Text(
                    '外观保存失败，请重试',
                    style: TextStyle(color: theme.colorScheme.error),
                  ),
                ),
              const SizedBox(height: 8),
              Wrap(
                alignment: WrapAlignment.end,
                spacing: 8,
                children: [
                  TextButton(
                    key: ValueKey('$prefix-cancel'),
                    onPressed: edited ? () => change(widget.saved) : null,
                    child: const Text('取消'),
                  ),
                  FilledButton(
                    key: ValueKey('$prefix-apply'),
                    onPressed: edited ? apply : null,
                    child: Text(saving ? '保存中' : '应用'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Preview extends StatelessWidget {
  const _Preview({super.key, required this.showCard});
  final bool showCard;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = AppTheme.financeColors(context);
    return PremiumSurface(
      radius: 12,
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              if (showCard)
                CircleAvatar(
                  radius: 16,
                  backgroundColor: theme.colorScheme.primary,
                  foregroundColor: theme.colorScheme.onPrimary,
                  child: const Icon(Icons.bar_chart_rounded, size: 20),
                )
              else
                Icon(Icons.bar_chart_rounded, color: theme.colorScheme.primary),
              Text('收支预览', style: theme.textTheme.titleSmall),
            ],
          ),
          const SizedBox(height: 8),
          if (showCard) ...[
            Container(
              key: const ValueKey('profile-theme-card-preview'),
              width: double.infinity,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(10),
                gradient: LinearGradient(
                  begin: Alignment.topRight,
                  end: Alignment.bottomLeft,
                  colors: [colors.flowEnd, colors.flowStart],
                ),
              ),
              padding: const EdgeInsets.all(12),
              child: Wrap(
                spacing: 12,
                children: [
                  const Text('结余 450', style: TextStyle(color: Colors.white)),
                  Text('+1,200', style: TextStyle(color: colors.flowIncome)),
                  Text('−750', style: TextStyle(color: colors.flowExpense)),
                ],
              ),
            ),
            const SizedBox(height: 8),
          ],
          // 预览与统计折线使用同一套收支色。
          for (final (label, color, ratio) in [
            ('收入 +1,200', colors.income, .8),
            ('支出 −750', colors.expense, .5),
          ]) ...[
            Text(
              label,
              style: theme.textTheme.bodyMedium?.copyWith(color: color),
            ),
            const SizedBox(height: 4),
            ExcludeSemantics(
              child: LinearProgressIndicator(
                value: ratio,
                color: color,
                backgroundColor: colors.chartGrid,
                minHeight: 6,
              ),
            ),
            const SizedBox(height: 6),
          ],
        ],
      ),
    );
  }
}
