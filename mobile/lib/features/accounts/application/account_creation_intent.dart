import '../../../core/network/idempotency_key.dart';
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

String newAccountCreationKey() => newIdempotencyKey();
