import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

Future<SecureStorageUpgradeStatus> checkInitialSecureStorageUpgradeStatus({
  FlutterSecureStorage? storage,
}) async {
  try {
    return await (storage ?? const FlutterSecureStorage())
        .checkUpgradeStatus()
        .timeout(const Duration(seconds: 3));
  } on Object {
    // Some platforms lack the plugin or never answer its method channel.
    return SecureStorageUpgradeStatus.unsupported;
  }
}

final initialSecureStorageUpgradeStatusProvider =
    Provider<SecureStorageUpgradeStatus>(
      (ref) => SecureStorageUpgradeStatus.unsupported,
    );

@immutable
class SecureStorageUpgradeNotice {
  SecureStorageUpgradeNotice(SecureStorageUpgradeStatus status)
    : state = status.state,
      reason = status.reason,
      entryCount = status.entryCount,
      willDiscardOnNextAccess = status.willDiscardOnNextAccess;

  final SecureStorageUpgradeState state;
  final SecureStorageUpgradeReason reason;
  final int entryCount;
  final bool willDiscardOnNextAccess;

  String get title => state == SecureStorageUpgradeState.legacyDataDiscarded
      ? '存储引擎升级后，本机加密存储已重置'
      : '存储引擎升级后，无法读取本机加密数据';

  String get message => '请重新连接服务器并登录，检查本机应用锁设置，并核对尚未同步的离线账目。';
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
    final status = ref.watch(initialSecureStorageUpgradeStatusProvider);
    return status.hasDataLoss ? SecureStorageUpgradeNotice(status) : null;
  }

  void dismiss() => state = null;
}
