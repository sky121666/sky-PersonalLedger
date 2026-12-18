import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

enum SecureStorageUpgradeCheckFailure { timeout, error }

@immutable
class SecureStorageUpgradeCheckResult {
  const SecureStorageUpgradeCheckResult.completed(this.status)
    : checkFailure = null;

  const SecureStorageUpgradeCheckResult.failed(
    SecureStorageUpgradeCheckFailure this.checkFailure,
  ) : status = SecureStorageUpgradeStatus.unsupported;

  static const unsupported = SecureStorageUpgradeCheckResult.completed(
    SecureStorageUpgradeStatus.unsupported,
  );

  final SecureStorageUpgradeStatus status;
  final SecureStorageUpgradeCheckFailure? checkFailure;

  bool get shouldShowNotice => checkFailure != null || status.hasDataLoss;
}

Future<SecureStorageUpgradeCheckResult> checkInitialSecureStorageUpgradeStatus({
  FlutterSecureStorage? storage,
}) async {
  try {
    final status = await (storage ?? const FlutterSecureStorage())
        .checkUpgradeStatus()
        .timeout(const Duration(seconds: 3));
    return SecureStorageUpgradeCheckResult.completed(status);
  } on MissingPluginException {
    // Headless tests and platforms without the plugin quietly report unsupported.
    return SecureStorageUpgradeCheckResult.unsupported;
  } on TimeoutException {
    return const SecureStorageUpgradeCheckResult.failed(
      SecureStorageUpgradeCheckFailure.timeout,
    );
  } on Object {
    return const SecureStorageUpgradeCheckResult.failed(
      SecureStorageUpgradeCheckFailure.error,
    );
  }
}

final initialSecureStorageUpgradeResultProvider =
    Provider<SecureStorageUpgradeCheckResult>(
      (ref) => SecureStorageUpgradeCheckResult.unsupported,
    );

final initialSecureStorageUpgradeStatusProvider =
    Provider<SecureStorageUpgradeStatus>(
      (ref) => ref.watch(initialSecureStorageUpgradeResultProvider).status,
    );

@immutable
class SecureStorageUpgradeNotice {
  SecureStorageUpgradeNotice.fromResult(SecureStorageUpgradeCheckResult result)
    : state = result.status.state,
      reason = result.status.reason,
      entryCount = result.status.entryCount,
      willDiscardOnNextAccess = result.status.willDiscardOnNextAccess,
      checkFailure = result.checkFailure;

  final SecureStorageUpgradeState state;
  final SecureStorageUpgradeReason reason;
  final int entryCount;
  final bool willDiscardOnNextAccess;
  final SecureStorageUpgradeCheckFailure? checkFailure;

  String get title => switch (checkFailure) {
    SecureStorageUpgradeCheckFailure.timeout => '本机加密存储升级检查超时',
    SecureStorageUpgradeCheckFailure.error => '本机加密存储升级检查异常',
    null =>
      state == SecureStorageUpgradeState.legacyDataDiscarded
          ? '存储引擎升级后，本机加密存储已重置'
          : '存储引擎升级后，无法读取本机加密数据',
  };

  String get message => checkFailure != null
      ? '启动时未能确认本机加密存储状态，请核对登录会话、本机应用锁设置与尚未同步的离线账目。'
      : '请重新连接服务器并登录，检查本机应用锁设置，并核对尚未同步的离线账目。';
}

final secureStorageUpgradeNoticeProvider =
    NotifierProvider<
      SecureStorageUpgradeNoticeController,
      SecureStorageUpgradeNotice?
    >(SecureStorageUpgradeNoticeController.new);

class SecureStorageUpgradeNoticeController
    extends Notifier<SecureStorageUpgradeNotice?> {
  @override
  SecureStorageUpgradeNotice? build() {
    final result = ref.watch(initialSecureStorageUpgradeResultProvider);
    return result.shouldShowNotice
        ? SecureStorageUpgradeNotice.fromResult(result)
        : null;
  }

  void dismiss() => state = null;
}
