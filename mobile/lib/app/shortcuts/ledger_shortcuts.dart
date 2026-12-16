import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers/core_providers.dart';
import '../../features/auth/application/auth_controller.dart';
import '../../features/security/presentation/device_protection.dart';
import '../router/app_route_paths.dart';
import '../router/app_router.dart';

class LedgerShortcuts extends ConsumerStatefulWidget {
  const LedgerShortcuts({super.key, required this.child});

  final Widget child;

  @override
  ConsumerState<LedgerShortcuts> createState() => _LedgerShortcutsState();
}

class _LedgerShortcutsState extends ConsumerState<LedgerShortcuts>
    with WidgetsBindingObserver {
  static const _channel = MethodChannel('personal_ledger/shortcuts');
  static const _receipts = MethodChannel('personal_ledger/shared_receipt');
  static const _tabs = {
    AppRoutePaths.home,
    AppRoutePaths.transactions,
    AppRoutePaths.statistics,
    AppRoutePaths.profile,
  };
  final _enabled =
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.iOS ||
          defaultTargetPlatform == TargetPlatform.android);
  bool _bootstrapping = false;
  int _lastId = 0;
  String? _pending;
  Timer? _expiry;
  int _expiresAt = 0;
  bool _scheduled = false;

  @override
  void initState() {
    super.initState();
    if (!_enabled) return;
    _bootstrapping =
        ref.read(authControllerProvider).stage == AuthStage.checking;
    ref.listenManual(authControllerProvider, (previous, next) {
      final restored = _bootstrapping && next.isAuthenticated;
      _bootstrapping = false;
      if (restored) {
        _schedule();
      } else {
        _clear();
      }
    });
    // Initial bootstrap publishes revisions before reporting a valid session.
    ref.listenManual(ledgerSessionRevisionProvider, (_, _) {
      if (!_bootstrapping) _clear();
    });
    ref.listenManual(ledgerDataRevisionProvider, (_, _) => _clear());
    WidgetsBinding.instance.addObserver(this);
    _channel.setMethodCallHandler(_handle);
    unawaited(_ready());
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // The protection gate keeps the navigator mounted offstage. A shortcut
    // may wait for unlock, but cannot outlive its original native deadline.
    if (_enabled && TickerMode.valuesOf(context).enabled) _schedule();
  }

  Future<void> _ready() async {
    try {
      await _channel.invokeMethod<void>('ready');
    } on MissingPluginException {
      // Older builds may not expose the native bridge.
    } on PlatformException {
      // Shortcut availability must never block normal startup.
    }
  }

  Future<void> _handle(MethodCall call) async {
    if (call.method != 'open') return;
    if (call.arguments case {
      'id': int id,
      'destination': String destination,
      'expires': int expires,
    }) {
      if (id <= _lastId) return;
      _lastId = id;
      final remaining = expires - DateTime.now().millisecondsSinceEpoch;
      if (remaining <= 0 || remaining > 15000 || _pending != null) {
        if (destination == 'smart') await _discardImage();
        return;
      }
      if (!_bootstrapping &&
          !ref.read(authControllerProvider).isAuthenticated) {
        await _discardImage();
        return;
      }
      _pending = switch (destination) {
        'transaction' => AppRoutePaths.quickTransaction,
        'smart' => AppRoutePaths.smartQuickLedger,
        _ => null,
      };
      if (_pending == null) return;
      _expiresAt = expires;
      _expiry = Timer(Duration(milliseconds: remaining), _clear);
      if (!deviceProtectionLocked) _schedule();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _schedule();
  }

  void _schedule() {
    if (_pending == null || _scheduled || _bootstrapping) return;
    _scheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _scheduled = false;
      if (!mounted ||
          deviceProtectionLocked ||
          WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) {
        return;
      }
      final target = _pending;
      if (target == null) return;
      final expired = DateTime.now().millisecondsSinceEpoch >= _expiresAt;
      if (expired || !ref.read(authControllerProvider).isAuthenticated) {
        _clear();
        return;
      }
      final router = ref.read(appRouterProvider);
      final delegate = router.routerDelegate;
      final navigator = delegate.navigatorKey.currentState;
      // canPop also checks the active shell branch for sheets and dialogs.
      if (navigator == null ||
          navigator.userGestureInProgress ||
          router.canPop() ||
          !_tabs.contains(delegate.currentConfiguration.uri.path) ||
          FocusManager.instance.primaryFocus?.context
                  ?.findAncestorWidgetOfExactType<EditableText>() !=
              null) {
        _clear();
        return;
      }
      final smart = target == AppRoutePaths.smartQuickLedger;
      _clear(discard: !smart);
      unawaited(router.push<void>(target, extra: smart ? true : null));
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  Future<void> _discardImage() async {
    try {
      await _receipts.invokeMethod<void>('clear');
    } on MissingPluginException {
      // No native inbox on this target.
    } on PlatformException {
      // Native storage also enforces expiry independently.
    }
  }

  void _clear({bool discard = true}) {
    _expiry?.cancel();
    _expiry = null;
    _pending = null;
    if (discard) unawaited(_discardImage());
  }

  @override
  void dispose() {
    if (_enabled) {
      _clear();
      _channel.setMethodCallHandler(null);
      WidgetsBinding.instance.removeObserver(this);
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
