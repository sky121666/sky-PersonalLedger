import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config/server_config_service.dart';
import '../network/api_client.dart';
import '../storage/secure_storage_service.dart';

final secureStorageServiceProvider = Provider<SecureStorageService>((ref) {
  return SecureStorageService();
});

final serverConfigServiceProvider = Provider<ServerConfigService>((ref) {
  return ServerConfigService(ref.watch(secureStorageServiceProvider));
});

final apiClientProvider = Provider<ApiClient>((ref) {
  return ApiClient(serverConfigService: ref.watch(serverConfigServiceProvider));
});

class RevisionNotifier extends Notifier<int> {
  @override
  int build() => 0;
  void bump() => state++;
  void set(int value) => state = value;
}

// Changes at both the end of an old session and the start of an authenticated
// one. Business repositories get a new, session-bound client in either case.
final ledgerSessionRevisionProvider = NotifierProvider<RevisionNotifier, int>(
  RevisionNotifier.new,
);

// Restoring replaces business data without clearing valid authentication.
final ledgerDataRevisionProvider = NotifierProvider<RevisionNotifier, int>(
  RevisionNotifier.new,
);

final ledgerApiClientProvider = Provider<ApiClient>((ref) {
  ref.watch(ledgerSessionRevisionProvider);
  ref.watch(ledgerDataRevisionProvider);
  return ref.watch(apiClientProvider).forCurrentSession();
});
