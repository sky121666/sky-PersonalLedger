import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:go_router/go_router.dart';
import 'package:personal_ledger/app/router/app_route_paths.dart';
import 'package:personal_ledger/app/router/app_router.dart';
import 'package:personal_ledger/app/shortcuts/ledger_shortcuts.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/auth/application/auth_controller.dart';
import 'package:personal_ledger/features/security/presentation/device_protection.dart';

class _Auth extends AuthController {
  _Auth(this.initial);
  final AuthStage initial;
  @override
  AuthState build() => AuthState(stage: initial);

  void change(AuthStage stage) => state = AuthState(stage: stage);
}

void main() {
  const channel = MethodChannel('personal_ledger/shortcuts');
  late ProviderContainer container;
  late GoRouter router;
  late _Auth auth;
  late int ready;
  late List<String> receiptCalls;

  Future<void> send(int id, String destination, {int ttl = 12000}) async {
    await TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .handlePlatformMessage(
          channel.name,
          channel.codec.encodeMethodCall(
            MethodCall('open', {
              'id': id,
              'destination': destination,
              'expires': DateTime.now().millisecondsSinceEpoch + ttl,
            }),
          ),
          (_) {},
        );
  }

  Future<void> start(
    WidgetTester tester, {
    AuthStage initial = AuthStage.authenticated,
    TargetPlatform platform = TargetPlatform.iOS,
    bool cold = false,
    bool editing = false,
    bool locked = false,
  }) async {
    debugDefaultTargetPlatformOverride = platform;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    ready = 0;
    receiptCalls = [];
    FlutterSecureStorage.setMockInitialValues({
      if (locked) 'device_protection_v1': '1',
    });
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      const MethodChannel('personal_ledger/shared_receipt'),
      (call) async {
        receiptCalls.add(call.method);
        return null;
      },
    );
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (
      call,
    ) async {
      expect(call.method, 'ready');
      ready++;
      if (cold) await send(1, 'transaction');
      return null;
    });
    final refresh = ValueNotifier(0);
    router = GoRouter(
      initialLocation: initial == AuthStage.checking
          ? AppRoutePaths.bootstrap
          : AppRoutePaths.profile,
      refreshListenable: refresh,
      redirect: (_, state) =>
          state.uri.path == AppRoutePaths.bootstrap &&
              container.read(authControllerProvider).isAuthenticated
          ? AppRoutePaths.profile
          : null,
      routes: [
        for (final path in [
          AppRoutePaths.bootstrap,
          AppRoutePaths.profile,
          AppRoutePaths.quickTransaction,
          AppRoutePaths.smartQuickLedger,
        ])
          GoRoute(
            path: path,
            builder: (_, _) => Scaffold(
              body: editing && path == AppRoutePaths.profile
                  ? const TextField(autofocus: true)
                  : Text(path),
            ),
          ),
      ],
    );
    container = ProviderContainer(
      overrides: [
        authControllerProvider.overrideWith(() => auth = _Auth(initial)),
        appRouterProvider.overrideWithValue(router),
      ],
    );
    container.listen(authControllerProvider, (_, _) => refresh.value++);
    addTearDown(() {
      container.dispose();
      router.dispose();
      refresh.dispose();
    });
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp.router(
          routerConfig: router,
          builder: (_, child) =>
              DeviceProtectionGate(child: LedgerShortcuts(child: child!)),
        ),
      ),
    );
    await tester.pumpAndSettle();
    debugDefaultTargetPlatformOverride = null;
  }

  testWidgets(
    'cold event waits for restored session and returns to original tab',
    (tester) async {
      await start(tester, initial: AuthStage.checking, cold: true);
      expect(ready, 1);
      expect(find.text(AppRoutePaths.bootstrap), findsOneWidget);
      container.read(ledgerSessionRevisionProvider.notifier).bump();
      auth.change(AuthStage.authenticated);
      await tester.pumpAndSettle();
      expect(find.text(AppRoutePaths.quickTransaction), findsOneWidget);
      router.pop();
      await tester.pumpAndSettle();
      await send(1, 'transaction');
      await tester.pumpAndSettle();
      expect(find.text(AppRoutePaths.profile), findsOneWidget);
    },
  );

  testWidgets(
    'login and later checking cannot carry a shortcut across sessions',
    (tester) async {
      await start(tester, initial: AuthStage.checking, cold: true);
      auth.change(AuthStage.loginRequired);
      await send(2, 'transaction');
      auth.change(AuthStage.checking);
      await send(3, 'smart');
      auth.change(AuthStage.authenticated);
      await tester.pumpAndSettle();
      expect(find.text(AppRoutePaths.profile), findsOneWidget);
    },
  );

  testWidgets('warm event waits for resume and never stacks over an editor', (
    tester,
  ) async {
    await start(tester);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await send(1, 'smart');
    await tester.pump();
    expect(router.canPop(), isFalse);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(find.text(AppRoutePaths.smartQuickLedger), findsOneWidget);
    await send(2, 'transaction');
    await tester.pumpAndSettle();
    expect(find.text(AppRoutePaths.smartQuickLedger), findsOneWidget);
  });

  testWidgets('focused input on a tab blocks a shortcut', (tester) async {
    await start(tester, editing: true);
    await tester.showKeyboard(find.byType(TextField));
    await tester.pumpAndSettle();
    expect(tester.testTextInput.isVisible, isTrue);
    await send(1, 'transaction');
    await tester.pumpAndSettle();
    expect(router.canPop(), isFalse);
    expect(tester.testTextInput.isVisible, isTrue);
  });

  testWidgets('dialog blocks event without deferring it', (tester) async {
    await start(tester);
    showDialog<void>(
      context: tester.element(find.text(AppRoutePaths.profile)),
      builder: (_) => const AlertDialog(title: Text('editing')),
    );
    await tester.pumpAndSettle();
    await send(1, 'smart');
    await tester.pumpAndSettle();
    expect(find.text('editing'), findsOneWidget);
    router.pop();
    await tester.pumpAndSettle();
    expect(find.text(AppRoutePaths.profile), findsOneWidget);
  });

  testWidgets(
    'drops unknown, stale, replaced ledger and invalidated session events',
    (tester) async {
      await start(tester);
      await send(1, '/home');
      await send(2, 'smart', ttl: -1);
      await tester.pumpAndSettle();
      expect(router.canPop(), isFalse);
      await send(3, 'transaction');
      container.read(ledgerDataRevisionProvider.notifier).bump();
      await tester.pumpAndSettle();
      expect(router.canPop(), isFalse);
      await send(4, 'smart');
      container.read(ledgerSessionRevisionProvider.notifier).bump();
      await tester.pumpAndSettle();
      expect(router.canPop(), isFalse);
    },
  );

  testWidgets('pending event expires while checking', (tester) async {
    await start(tester, initial: AuthStage.checking, cold: true);
    await tester.pump(const Duration(seconds: 16));
    auth.change(AuthStage.authenticated);
    await tester.pumpAndSettle();
    expect(router.canPop(), isFalse);
  });

  testWidgets('Android share opens review once and clears on sign out', (
    tester,
  ) async {
    await start(tester, platform: TargetPlatform.android);
    expect(ready, 1);
    await send(1, 'smart');
    await tester.pumpAndSettle();
    expect(find.text(AppRoutePaths.smartQuickLedger), findsOneWidget);
    expect(
      GoRouterState.of(
        tester.element(find.text(AppRoutePaths.smartQuickLedger)),
      ).extra,
      true,
    );
    expect(receiptCalls, isEmpty);
    auth.change(AuthStage.loginRequired);
    await tester.pumpAndSettle();
    expect(receiptCalls, contains('clear'));
  });

  testWidgets(
    'app lock blocks shortcuts until they expire and clears the photo',
    (tester) async {
      await start(tester, locked: true);
      expect(find.text('账本已锁定'), findsOneWidget);
      await send(1, 'smart');
      await tester.pump();
      await tester.pump(const Duration(seconds: 16));
      expect(router.canPop(), isFalse);
      await tester.pumpAndSettle();
      expect(receiptCalls, ['clear']);
    },
  );

  testWidgets('does not register on desktop', (tester) async {
    await start(tester, platform: TargetPlatform.linux);
    expect(ready, 0);
  });
}
