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
  Future<ProviderContainer> showResult(
    WidgetTester tester,
    SecureStorageUpgradeCheckResult result,
  ) async {
    final scope = ProviderContainer.test(
      overrides: [
        initialSecureStorageUpgradeResultProvider.overrideWithValue(result),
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
      await showResult(
        tester,
        SecureStorageUpgradeCheckResult.completed(status),
      );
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
      final scope = await showResult(
        tester,
        SecureStorageUpgradeCheckResult.completed(status),
      );
      final notice = scope.read(secureStorageUpgradeNoticeProvider)!;
      expect(notice.state, status.state);
      expect(notice.reason, status.reason);
      expect(notice.entryCount, status.entryCount);
      expect(notice.willDiscardOnNextAccess, status.willDiscardOnNextAccess);
      expect(notice.checkFailure, isNull);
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

  for (final failure in SecureStorageUpgradeCheckFailure.values) {
    testWidgets('预检失败横幅提示并可关闭 $failure', (tester) async {
      final scope = await showResult(
        tester,
        SecureStorageUpgradeCheckResult.failed(failure),
      );
      final notice = scope.read(secureStorageUpgradeNoticeProvider)!;
      expect(notice.checkFailure, failure);
      expect(
        find.textContaining(
          failure == SecureStorageUpgradeCheckFailure.timeout ? '超时' : '异常',
        ),
        findsOneWidget,
      );
      for (final text in ['登录会话', '应用锁', '离线账目']) {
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
    final result = await checkInitialSecureStorageUpgradeStatus(
      storage: _Storage(() async => status),
    );
    expect(result.checkFailure, isNull);
    expect(result.status, same(status));
    expect(result.shouldShowNotice, isTrue);
  });

  test('缺少原生插件时静默降级为 unsupported', () async {
    final result = await checkInitialSecureStorageUpgradeStatus(
      storage: _Storage(() async => throw MissingPluginException()),
    );
    expect(result.checkFailure, isNull);
    expect(result.status, same(SecureStorageUpgradeStatus.unsupported));
    expect(result.shouldShowNotice, isFalse);
  });

  for (final error in [
    PlatformException(code: 'unavailable'),
    StateError('failure'),
  ]) {
    test('升级检查异常时返回失败结果并继续启动 ${error.runtimeType}', () async {
      final result = await checkInitialSecureStorageUpgradeStatus(
        storage: _Storage(() async => throw error),
      );
      expect(result.checkFailure, SecureStorageUpgradeCheckFailure.error);
      expect(result.status, same(SecureStorageUpgradeStatus.unsupported));
      expect(result.shouldShowNotice, isTrue);
    });
  }

  testWidgets('平台无响应时返回超时结果并继续启动', (tester) async {
    final future = checkInitialSecureStorageUpgradeStatus(
      storage: _Storage(() => Completer<SecureStorageUpgradeStatus>().future),
    );
    await tester.pump(const Duration(seconds: 4));
    final result = await future;
    expect(result.checkFailure, SecureStorageUpgradeCheckFailure.timeout);
    expect(result.status, same(SecureStorageUpgradeStatus.unsupported));
    expect(result.shouldShowNotice, isTrue);
  });
}
