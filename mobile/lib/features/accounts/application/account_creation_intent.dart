import 'dart:math';

import '../data/account.dart';

class AccountCreationIntent {
  CreateAccountRequest? request;
  int attempt = 0;
  bool saving = false;
  bool terminal = false;

  void complete() {
    request = null;
    attempt = 0;
    terminal = false;
  }
}

String newAccountCreationKey() {
  final random = Random.secure();
  final bytes = List<int>.generate(16, (_) => random.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = bytes
      .map((value) => value.toRadixString(16).padLeft(2, '0'))
      .join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
      '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}
