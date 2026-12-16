import 'package:material_ui/material_ui.dart';
import 'package:personal_ledger/core/providers/retry_policy.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter/services.dart';

import 'app/personal_ledger_app.dart';
import 'core/storage/secure_storage_upgrade.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  _configureSystemUi();
  final secureStorageUpgradeStatus =
      await checkInitialSecureStorageUpgradeStatus();
  runApp(
    ProviderScope(
      retry: manualRetryOnly,
      overrides: [
        initialSecureStorageUpgradeStatusProvider.overrideWithValue(
          secureStorageUpgradeStatus,
        ),
      ],
      child: const PersonalLedgerApp(),
    ),
  );
}

void _configureSystemUi() {
  SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      systemNavigationBarColor: Colors.transparent,
      systemNavigationBarContrastEnforced: false,
    ),
  );
}
