import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:personal_ledger/app/widgets/secure_storage_upgrade_banner.dart';
import 'package:personal_ledger/core/storage/secure_storage_upgrade.dart';

class _Storage extends Fake implements FlutterSecureStorage {
  _Storage(this.result);
  final Future<SecureStorageUpgradeStatus> Function() result;

  @override
  Future<SecureStorageUpgradeStatus> checkUpgradeStatus({
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) => result();
}

void main() {
  Future<ProviderContainer> show(
    WidgetTester tester,
    SecureStorageUpgradeStatus status,
  ) async {
    final scope = ProviderContainer.test(
      overrides: [
        initialSecureStorageUpgradeStatusProvider.overrideWithValue(status),
      ],
    );
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: scope,
        child: MaterialApp(
          builder: (_, child) => SecureStorageUpgradeBanner(child: child!),
          home: const Scaffold(body: Text('账本')),
        ),
      ),
    );
    return scope;
  }

  for (final status in [
    const SecureStorageUpgradeStatus(state: SecureStorageUpgradeState.ok),
    SecureStorageUpgradeStatus.unsupported,
    const SecureStorageUpgradeStatus(state: SecureStorageUpgradeState.unknown),
  ]) {
    testWidgets('无需提示 ${status.state} ${status.reason}', (tester) async {
      await show(tester, status);
      expect(find.byType(MaterialBanner), findsNothing);
      expect(find.text('账本'), findsOneWidget);
    });
  }

  for (final status in [
    for (final reason in [
      SecureStorageUpgradeReason.missingAlgorithmMarkers,
      SecureStorageUpgradeReason.removedCipher,
    ])
      SecureStorageUpgradeStatus(
        state: SecureStorageUpgradeState.legacyDataUnreadable,
        reason: reason,
        entryCount: 4,
        willDiscardOnNextAccess: true,
      ),
    const SecureStorageUpgradeStatus(
      state: SecureStorageUpgradeState.legacyDataDiscarded,
    ),
  ]) {
    testWidgets('升级提示可关闭 ${status.state} ${status.reason}', (tester) async {
      final scope = await show(tester, status);
      final notice = scope.read(secureStorageUpgradeNoticeProvider)!;
      expect(notice.state, status.state);
      expect(notice.reason, status.reason);
      expect(notice.entryCount, status.entryCount);
      expect(notice.willDiscardOnNextAccess, status.willDiscardOnNextAccess);
      expect(
        find.textContaining(status.willDiscardOnNextAccess ? '无法读取' : '已重置'),
        findsOneWidget,
      );
      for (final text in ['服务器', '登录', '应用锁', '离线账目']) {
        expect(find.textContaining(text), findsOneWidget);
      }
      final child = tester.element(find.text('账本'));
      await tester.tap(find.text('知道了'));
      await tester.pumpAndSettle();
      expect(scope.read(secureStorageUpgradeNoticeProvider), isNull);
      expect(find.byType(MaterialBanner), findsNothing);
      expect(tester.element(find.text('账本')), same(child));
    });
  }

  test('预检保留平台返回的升级结果', () async {
    const status = SecureStorageUpgradeStatus(
      state: SecureStorageUpgradeState.legacyDataUnreadable,
      reason: SecureStorageUpgradeReason.removedCipher,
      entryCount: 3,
    );
    expect(
      await checkInitialSecureStorageUpgradeStatus(
        storage: _Storage(() async => status),
      ),
      same(status),
    );
  });

  for (final error in [
    PlatformException(code: 'unavailable'),
    MissingPluginException(),
    StateError('failure'),
  ]) {
    test('升级检查异常时继续启动 ${error.runtimeType}', () async {
      expect(
        await checkInitialSecureStorageUpgradeStatus(
          storage: _Storage(() async => throw error),
        ),
        same(SecureStorageUpgradeStatus.unsupported),
      );
    });
  }

  testWidgets('平台无响应时继续启动', (tester) async {
    final result = checkInitialSecureStorageUpgradeStatus(
      storage: _Storage(() => Completer<SecureStorageUpgradeStatus>().future),
    );
    await tester.pump(const Duration(seconds: 4));
    expect(await result, same(SecureStorageUpgradeStatus.unsupported));
  });
}
