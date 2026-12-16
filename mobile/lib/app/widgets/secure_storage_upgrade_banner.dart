import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/storage/secure_storage_upgrade.dart';

class SecureStorageUpgradeBanner extends ConsumerWidget {
  const SecureStorageUpgradeBanner({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final notice = ref.watch(secureStorageUpgradeNoticeProvider);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (notice != null)
          ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: MediaQuery.sizeOf(context).height * .4,
            ),
            child: SafeArea(
              bottom: false,
              child: SingleChildScrollView(
                child: MaterialBanner(
                  content: Text('${notice.title}\n${notice.message}'),
                  actions: [
                    TextButton(
                      onPressed: ref
                          .read(secureStorageUpgradeNoticeProvider.notifier)
                          .dismiss,
                      child: const Text('知道了'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        Expanded(key: const ValueKey('routed-child'), child: child),
      ],
    );
  }
}
