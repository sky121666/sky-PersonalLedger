import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../../../app/widgets/premium_surface.dart';
import '../data/device_protection_store.dart';

bool get _supported =>
    !kIsWeb &&
    (defaultTargetPlatform == TargetPlatform.iOS ||
        defaultTargetPlatform == TargetPlatform.android);

_DeviceProtectionGateState? _gate;

/// Check both when receiving a shortcut and immediately before navigating.
bool get deviceProtectionLocked => _supported && (_gate?._blocked ?? true);

class DeviceProtectionGate extends StatefulWidget {
  const DeviceProtectionGate({
    super.key,
    required this.child,
    this.store = const DeviceProtectionStore(),
  });

  final Widget child;
  final DeviceProtectionStore store;

  @override
  State<DeviceProtectionGate> createState() => _DeviceProtectionGateState();
}

class _DeviceProtectionGateState extends State<DeviceProtectionGate>
    with WidgetsBindingObserver {
  bool? _enabled;
  bool _locked = true;
  bool _busy = false;
  String? _message;
  int _generation = 0;
  bool _authenticating = false;
  bool _credentialPauseAllowed = false;
  late bool _active;
  Completer<void>? _resume;

  bool get _blocked => _locked || (!_active && (_enabled != false || _busy));
  static const _setup = '请在系统设置中设置锁屏密码，再返回重试。';

  @override
  void initState() {
    super.initState();
    if (!_supported) return;
    _gate = this;
    final binding = WidgetsBinding.instance;
    _active = binding.lifecycleState == AppLifecycleState.resumed;
    binding.addObserver(this);
    DeviceProtectionStore.channel.setMethodCallHandler(_handleChannelCall);
    unawaited(_load());
  }

  Future<void> _handleChannelCall(MethodCall call) async {
    if (call.method != 'credentialPause') return;
    final allowed = call.arguments == true && _authenticating;
    _credentialPauseAllowed = allowed;
    if (!allowed && !_active) {
      _generation++;
      _resume?.complete();
      _resume = null;
    }
  }

  Future<void> _load() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      final enabled = await widget.store.read();
      if (!mounted) return;
      _enabled = enabled;
      _locked = enabled;
    } catch (_) {
      _message = '无法读取本机应用锁，请解锁设备后重试。';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  void dispose() {
    if (identical(_gate, this)) {
      _gate = null;
      DeviceProtectionStore.channel.setMethodCallHandler(null);
    }
    WidgetsBinding.instance.removeObserver(this);
    _resume?.complete();
    super.dispose();
  }

  @override
  Future<bool> didPopRoute() async => _blocked;

  @override
  bool handleStartBackGesture(PredictiveBackEvent backEvent) => _blocked;

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final wasBlocked = _blocked;
    _active = state == AppLifecycleState.resumed;
    final allowCredentialPause =
        _authenticating &&
        _credentialPauseAllowed &&
        state != AppLifecycleState.detached;
    if (state == AppLifecycleState.hidden ||
        state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached) {
      if (!allowCredentialPause) {
        _generation++;
      }
      if (_enabled == true) _locked = true;
      _message = null;
    }
    if (_active) {
      _credentialPauseAllowed = false;
    }
    if (_active ||
        (!allowCredentialPause && state != AppLifecycleState.inactive)) {
      _resume?.complete();
      _resume = null;
    }
    if (!wasBlocked && _blocked) {
      FocusManager.instance.primaryFocus?.unfocus();
      unawaited(SystemChannels.textInput.invokeMethod<void>('TextInput.hide'));
    }
    if (_blocked || wasBlocked) setState(() {});
  }

  Future<void> _verify({bool? changeTo}) async {
    if (_busy ||
        !_active ||
        _enabled == null ||
        (changeTo != null && (_locked || changeTo == _enabled))) {
      return;
    }
    final generation = _generation;
    bool current() => mounted && generation == _generation;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      if (!await widget.store.available().timeout(
        const Duration(seconds: 10),
      )) {
        if (current()) _message = _setup;
        return;
      }
      if (!current() || !_active) return;
      _authenticating = true;
      _credentialPauseAllowed = false;
      final success = await widget.store.authenticate().timeout(
        const Duration(seconds: 90),
      );
      if (!current()) return;
      if (!success) {
        _message = '未通过系统验证，请重试。';
        return;
      }
      // Face ID may reply just before the app becomes active again.
      if (!_active) await (_resume = Completer<void>()).future;
      if (!current() || !_active) return;
      if (changeTo == null) {
        _locked = false;
        return;
      }
      try {
        await widget.store.write(changeTo);
        if (!mounted) return;
        _enabled = changeTo;
        _locked = changeTo && !current();
      } catch (_) {
        // A storage error can arrive after the value has already changed.
        _enabled = null;
        _locked = true;
        _message = '无法确认应用锁状态，请重新读取。';
      }
    } catch (_) {
      if (current()) _message = '系统验证不可用。$_setup';
    } finally {
      _authenticating = false;
      _credentialPauseAllowed = false;
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_supported) return widget.child;
    return _ProtectionScope(
      gate: this,
      enabled: _enabled,
      busy: _busy,
      message: _message,
      child: Stack(
        fit: StackFit.expand,
        children: [
          ExcludeFocus(
            excluding: _blocked,
            child: Offstage(
              offstage: _blocked,
              child: TickerMode(enabled: !_blocked, child: widget.child),
            ),
          ),
          if (_blocked)
            Material(
              color: Theme.of(context).scaffoldBackgroundColor,
              child: SafeArea(
                child: Center(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.lock_outline, size: 40),
                        const SizedBox(height: 16),
                        Text(
                          _enabled == null ? '本机应用锁' : '账本已锁定',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                        if (_message != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 12),
                            child: Semantics(
                              liveRegion: true,
                              child: Text(
                                _message!,
                                textAlign: TextAlign.center,
                              ),
                            ),
                          ),
                        const SizedBox(height: 20),
                        if (_busy)
                          const CircularProgressIndicator()
                        else
                          FilledButton(
                            onPressed: !_active
                                ? null
                                : _enabled == null
                                ? _load
                                : () => _verify(),
                            child: Text(_enabled == null ? '重新读取' : '解锁'),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _ProtectionScope extends InheritedWidget {
  const _ProtectionScope({
    required this.gate,
    required this.enabled,
    required this.busy,
    required this.message,
    required super.child,
  });
  final _DeviceProtectionGateState gate;
  final bool? enabled;
  final bool busy;
  final String? message;

  @override
  bool updateShouldNotify(_ProtectionScope oldWidget) =>
      enabled != oldWidget.enabled ||
      busy != oldWidget.busy ||
      message != oldWidget.message;
}

class DeviceProtectionSetting extends StatelessWidget {
  const DeviceProtectionSetting({super.key});

  @override
  Widget build(BuildContext context) {
    final scope = context
        .dependOnInheritedWidgetOfExactType<_ProtectionScope>();
    if (scope == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: PremiumSurface(
        padding: EdgeInsets.zero,
        child: SwitchListTile.adaptive(
          title: const Text('本机应用锁'),
          subtitle: Text(scope.message ?? '打开应用或从后台返回时验证身份'),
          value: scope.enabled == true,
          onChanged: scope.busy
              ? null
              : (value) => scope.gate._verify(changeTo: value),
        ),
      ),
    );
  }
}
