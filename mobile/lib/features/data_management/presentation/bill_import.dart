import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/providers/core_providers.dart';
import '../../accounts/application/account_controller.dart';
import '../../accounts/data/account.dart';

typedef TransactionFilePicker = Future<PlatformFile?> Function(bool bill);
final transactionFilePickerProvider = Provider<TransactionFilePicker>((ref) {
  return (bill) async {
    final file = await FilePicker.pickFile(
      type: FileType.custom,
      allowedExtensions: bill ? const ['csv', 'xlsx'] : const ['csv', 'json'],
    );
    return file;
  };
});

final billAccountsProvider = FutureProvider.autoDispose<List<Account>>((
  ref,
) async {
  final result = await ref
      .watch(accountRepositoryProvider)
      .list(includeArchived: false);
  return result.accounts
      .where((account) => !account.isArchived && account.id.isNotEmpty)
      .toList();
});

class BillAccountDialog extends ConsumerWidget {
  const BillAccountDialog({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    void close() => Navigator.of(context).pop();
    ref.listen(ledgerSessionRevisionProvider, (_, _) => close());
    ref.listen(ledgerDataRevisionProvider, (_, _) => close());
    final accounts = ref.watch(billAccountsProvider);
    Widget retry(String message) => TextButton.icon(
      onPressed: () => ref.invalidate(billAccountsProvider),
      icon: const Icon(Icons.refresh),
      label: Text('$message，重新读取'),
    );
    return SimpleDialog(
      title: const Text('选择目标账户'),
      children: [
        const Padding(
          padding: EdgeInsets.symmetric(horizontal: 24, vertical: 8),
          child: Text('请选择解压后的原始账单，最大 5 MB。微信支付支持 CSV、XLSX，支付宝支持 CSV。'),
        ),
        ...accounts.when<List<Widget>>(
          loading: () => [const LinearProgressIndicator()],
          error: (_, _) => [retry('账户读取失败')],
          data: (list) => list.isEmpty
              ? [retry('暂无活跃账户')]
              : [
                  for (final account in list)
                    SimpleDialogOption(
                      onPressed: () => Navigator.of(context).pop(account),
                      child: Text(account.name),
                    ),
                ],
        ),
        TextButton(onPressed: close, child: const Text('取消')),
      ],
    );
  }
}
