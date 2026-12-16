import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

final deviceProtectionStoreProvider = Provider<DeviceProtectionStore>(
  (ref) => const DeviceProtectionStore(),
);

/// Device-wide preference, independent of the current account and server.
class DeviceProtectionStore {
  const DeviceProtectionStore();

  static const _storage = FlutterSecureStorage();
  static const _key = 'device_protection_v1';
  static const channel = MethodChannel('personal_ledger/device_protection');

  Future<bool> read() async => switch (await _storage.read(key: _key)) {
    null || '0' => false,
    '1' => true,
    _ => throw const FormatException('Invalid device protection preference'),
  };

  Future<void> write(bool enabled) =>
      _storage.write(key: _key, value: enabled ? '1' : '0');

  Future<bool> available() async =>
      await channel.invokeMethod<bool>('available') == true;

  Future<bool> authenticate() async =>
      await channel.invokeMethod<bool>('authenticate') == true;
}
