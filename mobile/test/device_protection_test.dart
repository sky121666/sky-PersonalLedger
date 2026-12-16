import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:personal_ledger/features/security/data/device_protection_store.dart';
import 'package:personal_ledger/features/security/presentation/device_protection.dart';

class _Fake implements DeviceProtectionStore {
  bool enabled = false;
  bool configured = true;
  bool failRead = false;
  bool failWrite = false;
  bool success = true;
  int prompts = 0;
  Completer<bool>? prompt;

  @override
  Future<bool> read() async {
    if (failRead) throw StateError('read');
    return enabled;
  }

  @override
  Future<void> write(bool value) async {
    if (failWrite) throw StateError('write');
    enabled = value;
  }

  @override
  Future<bool> available() async => configured;

  @override
  Future<bool> authenticate() async {
    prompts++;
    return prompt?.future ?? Future.value(success);
  }
}

Future<void> _pump(WidgetTester tester, _Fake store) async {
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
  final router = GoRouter(
    routes: [
      GoRoute(
        path: '/',
        builder: (context, _) => Scaffold(
          body: Column(
            children: [
              const DeviceProtectionSetting(),
              TextButton(
                onPressed: () => showDialog<void>(
                  context: context,
                  builder: (_) => const AlertDialog(
                    title: Text('私密弹窗'),
                    content: TextField(autofocus: true),
                  ),
                ),
                child: const Text('私密页面'),
              ),
            ],
          ),
        ),
      ),
    ],
  );
  addTearDown(router.dispose);
  await tester.pumpWidget(
    MaterialApp.router(
      routerConfig: router,
      builder: (_, child) => DeviceProtectionGate(store: store, child: child!),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, String label) async {
  await tester.tap(find.text(label));
  await tester.pumpAndSettle();
}

Future<void> _background(WidgetTester tester) async {
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
  await tester.pump();
}

void main() {
  testWidgets('默认关闭，取消不写入，重启需解锁，关闭须重新验证', (tester) async {
    final store = _Fake()..success = false;
    await _pump(tester, store);
    expect(deviceProtectionLocked, isFalse);
    expect(store.prompts, 0);
    await _tap(tester, '本机应用锁');
    expect(store.enabled, isFalse);
    store.success = true;
    await _tap(tester, '本机应用锁');
    expect(store.enabled, isTrue);
    await tester.pumpWidget(const SizedBox());
    await _pump(tester, store);
    expect(find.text('私密页面'), findsNothing);
    await _tap(tester, '解锁');
    store.success = false;
    await _tap(tester, '本机应用锁');
    expect(store.enabled, isTrue);
    store.success = true;
    await _tap(tester, '本机应用锁');
    expect(store.enabled, isFalse);
    expect(store.prompts, 5);
    await _background(tester);
    expect(deviceProtectionLocked, isFalse);
  });

  testWidgets('后台锁定覆盖导航、语义和键盘，返回键不关闭底层弹窗', (tester) async {
    await _pump(tester, _Fake()..enabled = true);
    await _tap(tester, '解锁');
    await _tap(tester, '私密页面');
    expect(tester.testTextInput.isVisible, isTrue);
    await _background(tester);
    await tester.pumpAndSettle();
    expect(deviceProtectionLocked, isTrue);
    expect(tester.testTextInput.isVisible, isFalse);
    expect(find.text('私密弹窗'), findsNothing);
    expect(find.bySemanticsLabel('私密弹窗'), findsNothing);
    expect(await tester.binding.handlePopRoute(), isTrue);
    await _tap(tester, '解锁');
    expect(find.text('私密弹窗'), findsOneWidget);
  });

  testWidgets('无凭据可重试，取消和跨后台的迟到结果不能解锁', (tester) async {
    final store = _Fake()
      ..enabled = true
      ..configured = false;
    await _pump(tester, store);
    await _tap(tester, '解锁');
    expect(find.textContaining('系统设置'), findsOneWidget);
    expect(store.prompts, 0);
    store.configured = true;
    store.success = false;
    await _tap(tester, '解锁');
    expect(deviceProtectionLocked, isTrue);
    store.prompt = Completer<bool>();
    await tester.tap(find.text('解锁'));
    await tester.tap(find.text('解锁'));
    await tester.pump();
    expect(store.prompts, 2);
    await _background(tester);
    store.prompt!.complete(true);
    await tester.pumpAndSettle();
    expect(deviceProtectionLocked, isTrue);
    store.prompt = Completer<bool>();
    await tester.tap(find.text('解锁'));
    await tester.pump();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    store.prompt!.complete(true);
    await tester.pump();
    expect(deviceProtectionLocked, isTrue);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(deviceProtectionLocked, isFalse);
  });

  testWidgets('安全存储异常不放行，恢复后重新读取', (tester) async {
    final store = _Fake()
      ..enabled = true
      ..failRead = true;
    await _pump(tester, store);
    expect(deviceProtectionLocked, isTrue);
    store.failRead = false;
    await _tap(tester, '重新读取');
    await _tap(tester, '解锁');
    store.failWrite = true;
    await _tap(tester, '本机应用锁');
    expect(deviceProtectionLocked, isTrue);
    await _tap(tester, '重新读取');
    expect(find.text('解锁'), findsOneWidget);
  });

  testWidgets('关闭验证跨后台或门禁销毁后不写入', (tester) async {
    final store = _Fake()..enabled = true;
    await _pump(tester, store);
    await _tap(tester, '解锁');
    store.prompt = Completer<bool>();
    await tester.tap(find.text('本机应用锁'));
    await tester.pump();
    await _background(tester);
    store.prompt!.complete(true);
    await tester.pumpAndSettle();
    expect(store.enabled, isTrue);
    expect(deviceProtectionLocked, isTrue);
    await _tap(tester, '解锁');
    store.prompt = Completer<bool>();
    await tester.tap(find.text('本机应用锁'));
    await tester.pump();
    await tester.pumpWidget(const SizedBox());
    store.prompt!.complete(true);
    await tester.pump();
    expect(store.enabled, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('原生通道无参，仅明确成功放行', (tester) async {
    const channel = MethodChannel('personal_ledger/device_protection');
    final calls = <String>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (
      call,
    ) async {
      expect(call.arguments, isNull);
      calls.add(call.method);
      return call.method == 'available' ? true : null;
    });
    const store = DeviceProtectionStore();
    expect(await store.available(), isTrue);
    expect(await store.authenticate(), isFalse);
    expect(calls, ['available', 'authenticate']);
  });

  testWidgets('系统凭据校验引起的后台暂停在确认放行时保留解锁与开启能力', (tester) async {
    Future<void> emitCredentialPause(bool allowed) async {
      final messenger = tester.binding.defaultBinaryMessenger;
      final data = const StandardMethodCodec().encodeMethodCall(
        MethodCall('credentialPause', allowed),
      );
      await messenger.handlePlatformMessage(
        DeviceProtectionStore.channel.name,
        data,
        (_) {},
      );
    }

    final store = _Fake();
    await _pump(tester, store);
    store.prompt = Completer<bool>();
    await tester.tap(find.text('本机应用锁'));
    await tester.pump();

    await emitCredentialPause(true);
    await _background(tester);
    store.prompt!.complete(true);
    await tester.pumpAndSettle();
    expect(store.enabled, isTrue);

    await tester.pumpWidget(const SizedBox());
    await _pump(tester, store);
    expect(deviceProtectionLocked, isTrue);

    store.prompt = Completer<bool>();
    await tester.tap(find.text('解锁'));
    await tester.pump();
    await emitCredentialPause(true);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    store.prompt!.complete(true);
    await tester.pump();
    expect(deviceProtectionLocked, isTrue);

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(deviceProtectionLocked, isFalse);

    await tester.pumpWidget(const SizedBox());
    await _pump(tester, store);
    store.prompt = Completer<bool>();
    await tester.tap(find.text('解锁'));
    await tester.pump();
    await emitCredentialPause(true);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await emitCredentialPause(false);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    store.prompt!.complete(true);
    await tester.pumpAndSettle();
    expect(deviceProtectionLocked, isTrue);
  });
}
