import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/theme/motion_tokens.dart';
import '../../transactions/presentation/offline_sync_bar.dart';
import '../../transactions/presentation/quick_transaction_sheet.dart';
import '../navigation_preferences.dart';

part 'main_bottom_navigation.dart';
part 'navigation_editor.dart';

/// Lets the function page host navigation settings and any displaced tabs
/// without reserving a second toolbar above the dock.
class ShellNavigation extends InheritedWidget {
  const ShellNavigation({
    required this.slots,
    required this.customize,
    required this.openTab,
    required super.child,
    super.key,
  });

  final List<ShellDestination> slots;
  final VoidCallback customize;
  final ValueChanged<int> openTab;

  static ShellNavigation? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ShellNavigation>();

  @override
  bool updateShouldNotify(ShellNavigation oldWidget) =>
      oldWidget.slots != slots || oldWidget.customize != customize;
}

class MainShellPage extends ConsumerStatefulWidget {
  const MainShellPage({
    required this.navigationShell,
    this.quickTransactionBuilder,
    super.key,
  });

  final StatefulNavigationShell navigationShell;
  final WidgetBuilder? quickTransactionBuilder;

  @override
  ConsumerState<MainShellPage> createState() => _MainShellPageState();
}

class _MainShellPageState extends ConsumerState<MainShellPage> {
  StatefulNavigationShell get navigationShell => widget.navigationShell;
  bool _presenting = false;
  // The four navigators keep independent scroll positions. Do not take over
  // the controllers used for pagination and restoration inside each branch.
  final _scrollers = <int, WeakReference<ScrollableState>>{};

  bool _rememberScroll(ScrollUpdateNotification event) {
    final source = event.context;
    if (source != null &&
        event.depth == 0 &&
        event.metrics.axis == Axis.vertical &&
        TickerMode.getValuesNotifier(source).value.enabled) {
      final scrollable = Scrollable.maybeOf(source);
      if (scrollable != null &&
          _scrollers[navigationShell.currentIndex]?.target != scrollable) {
        _scrollers[navigationShell.currentIndex] = WeakReference(scrollable);
      }
    }
    return false;
  }

  Future<void> _present(Future<void> Function() open) async {
    if (_presenting) return;
    _presenting = true;
    try {
      await open();
    } finally {
      _presenting = false;
    }
  }

  /// 构建移动端主框架，包含底部导航和快速记账按钮。
  @override
  Widget build(BuildContext context) {
    final key = ref.watch(navigationKeyProvider);
    final preferences = key == null
        ? null
        : ref.watch(navigationPreferencesProvider(key)).value;
    final slots = preferences?.slots ?? ShellDestination.defaults;
    final destinations = [
      ShellDestination.home,
      ...slots,
      ShellDestination.profile,
    ];
    final index = destinations.indexWhere(
      (d) => d.branch == navigationShell.currentIndex,
    );
    final selected = index < 0 ? destinations.length - 1 : index;
    void select(int position) {
      final destination = destinations[position];
      if (destination.branch != null) {
        _selectTab(destination.branch!);
      } else {
        _present(() {
          FocusManager.instance.primaryFocus?.unfocus();
          return context.push<void>(destination.path!);
        });
      }
    }

    final isWideLayout = _shouldUseNavigationRail(MediaQuery.sizeOf(context));
    final tabs = PopScope(
      canPop: index >= 0,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && index < 0) _selectTab(ShellDestination.profile.branch!);
      },
      child: ShellNavigation(
        slots: slots,
        customize: () => _present(() => _editNavigation(key, preferences)),
        openTab: _selectTab,
        child: NotificationListener<ScrollUpdateNotification>(
          onNotification: _rememberScroll,
          child: _BranchContentTransition(
            navigationShell: navigationShell,
            position: selected,
          ),
        ),
      ),
    );
    final content = Column(
      children: [
        const OfflineSyncBar(),
        Expanded(child: tabs),
      ],
    );
    return Scaffold(
      // Each branch has its own Scaffold and already accounts for the IME.
      resizeToAvoidBottomInset: false,
      extendBody: !isWideLayout,
      body: isWideLayout
          ? Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _PremiumNavigationRail(
                  destinations: destinations,
                  selectedIndex: selected,
                  onDestinationSelected: select,
                  onQuickTransaction: _openQuickTransaction,
                ),
                Expanded(child: SizedBox.expand(child: content)),
              ],
            )
          : content,
      bottomNavigationBar:
          isWideLayout ||
              (MediaQuery.viewInsetsOf(context).bottom > 0 &&
                  ModalRoute.isCurrentOf(context) == true)
          ? null
          : _PremiumBottomNavigation(
              destinations: destinations,
              selectedIndex: selected,
              onDestinationSelected: select,
              onQuickTransaction: _openQuickTransaction,
            ),
    );
  }

  Future<void> _editNavigation(
    String? key,
    NavigationPreferences? preferences,
  ) async {
    if (key == null || preferences == null || preferences.readOnly) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            preferences?.readOnly == true
                ? '导航由新版保存，请升级后编辑'
                : '暂时无法读取当前账号的导航，请稍后重试',
          ),
        ),
      );
      if (key != null && preferences == null) {
        ref.invalidate(navigationPreferencesProvider(key));
      }
      return;
    }
    final result = await showModalBottomSheet<List<ShellDestination>>(
      context: context,
      useRootNavigator: true,
      useSafeArea: true,
      isScrollControlled: true,
      showDragHandle: false,
      constraints: const BoxConstraints(maxWidth: 530),
      sheetAnimationStyle: MediaQuery.disableAnimationsOf(context)
          ? AnimationStyle.noAnimation
          : null,
      builder: (_) => NavigationEditor(initial: preferences.slots),
    );
    if (result == null || !mounted || ref.read(navigationKeyProvider) != key) {
      return;
    }
    final saved = await NavigationPreferences.save(key, result);
    if (!mounted || ref.read(navigationKeyProvider) != key) return;
    ref.invalidate(navigationPreferencesProvider(key));
    if (!saved) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('导航保存失败，请重试')));
    }
  }

  static bool _shouldUseNavigationRail(Size size) {
    return size.width >= 720 && size.shortestSide >= 600;
  }

  /// 切换底部导航标签页。
  void _selectTab(int index) {
    FocusManager.instance.primaryFocus?.unfocus();
    if (index == navigationShell.currentIndex) {
      final list = _scrollers[index]?.target;
      if (list == null || !list.mounted) return;
      final position = list.position;
      if (!position.hasContentDimensions ||
          position.pixels <= position.minScrollExtent) {
        return;
      }
      if (MediaQuery.disableAnimationsOf(context)) {
        position.jumpTo(position.minScrollExtent);
      } else {
        position.animateTo(
          position.minScrollExtent,
          duration: MotionTokens.medium,
          curve: MotionTokens.curveStandard,
        );
      }
      return;
    }
    navigationShell.goBranch(index);
  }

  void _openQuickTransaction() {
    _present(() {
      FocusManager.instance.primaryFocus?.unfocus();
      return showQuickTransactionSheet(
        context,
        builder: widget.quickTransactionBuilder,
      );
    });
  }
}

/// Keeps the IndexedStack alive while giving branch changes a small, directional cue.
class _BranchContentTransition extends StatefulWidget {
  const _BranchContentTransition({
    required this.navigationShell,
    required this.position,
  });

  final int position;

  final StatefulNavigationShell navigationShell;

  @override
  State<_BranchContentTransition> createState() =>
      _BranchContentTransitionState();
}

class _BranchContentTransitionState extends State<_BranchContentTransition>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;
  int _direction = 1;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: MotionTokens.medium,
      value: 1,
    );
  }

  @override
  void didUpdateWidget(covariant _BranchContentTransition oldWidget) {
    super.didUpdateWidget(oldWidget);
    final previous = oldWidget.navigationShell.currentIndex;
    final next = widget.navigationShell.currentIndex;
    if (previous == next) return;
    _direction = widget.position >= oldWidget.position ? 1 : -1;
    if (MediaQuery.maybeOf(context)?.disableAnimations ?? false) {
      _controller.value = 1;
    } else {
      _controller.forward(from: 0);
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final reduceMotion =
        MediaQuery.maybeOf(context)?.disableAnimations ?? false;
    return AnimatedBuilder(
      animation: _controller,
      child: widget.navigationShell,
      builder: (context, child) {
        final progress = reduceMotion
            ? 1.0
            : MotionTokens.curveStandard.transform(_controller.value);
        return Opacity(
          opacity: 0.86 + 0.14 * progress,
          child: Transform.translate(
            offset: Offset((1 - progress) * 12 * _direction, 0),
            child: child,
          ),
        );
      },
    );
  }
}

class _PremiumNavigationRail extends StatelessWidget {
  const _PremiumNavigationRail({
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
    final colorScheme = Theme.of(context).colorScheme;
    return SafeArea(
      right: false,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: colorScheme.surface,
          border: Border(
            right: BorderSide(
              color: colorScheme.outlineVariant.withValues(alpha: 0.68),
              width: 0.6,
            ),
          ),
        ),
        child: NavigationRail(
          key: const ValueKey('main-shell-navigation-rail'),
          minWidth: 92,
          scrollable: true,
          backgroundColor: Colors.transparent,
          selectedIndex: selectedIndex,
          indicatorColor: colorScheme.surfaceContainerHigh,
          selectedIconTheme: IconThemeData(color: colorScheme.primary),
          unselectedIconTheme: IconThemeData(
            color: colorScheme.onSurfaceVariant,
          ),
          onDestinationSelected: onDestinationSelected,
          labelType: NavigationRailLabelType.all,
          leading: Padding(
            padding: const EdgeInsets.only(top: 12, bottom: 18),
            child: Column(
              children: [
                Icon(
                  Icons.account_balance_wallet_outlined,
                  color: colorScheme.primary,
                ),
                const SizedBox(height: 16),
                Semantics(
                  button: true,
                  label: '记一笔',
                  child: IconButton.filled(
                    key: const ValueKey('main-shell-quick-transaction'),
                    onPressed: onQuickTransaction,
                    tooltip: '记一笔',
                    icon: const Icon(Icons.add_rounded),
                  ),
                ),
              ],
            ),
          ),
          destinations: [
            for (final entry in destinations)
              NavigationRailDestination(
                icon: Icon(entry.icon),
                selectedIcon: Icon(entry.selectedIcon),
                label: Text(
                  entry.label,
                  semanticsLabel: entry.title,
                  key: ValueKey('main-shell-rail-${entry.id}'),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
