import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import 'transaction_models.dart';
import 'transaction_repository.dart';

bool batchEditable(TransactionItem row) {
  final raw = row.coreSnapshot;
  return row.id.isNotEmpty &&
      row.type != TransactionType.transfer &&
      (raw['type'] ?? row.type.value) == row.type.value &&
      const {'manual', 'import', 'template'}.contains(row.source) &&
      !row.isSystemSeed &&
      !row.isManagedTransaction &&
      row.toAccountId == null &&
      raw['debt_operation_id'] == null &&
      raw['recurring_id'] == null &&
      (raw['principal_amount'] ?? 0) == 0 &&
      (raw['interest_amount'] ?? 0) == 0;
}

enum BatchField {
  category('分类', 'category_id'),
  account('账户', 'account_id'),
  tags('替换标签', 'tags');

  const BatchField(this.label, this.key);
  final String label;
  final String key;
}

class BatchUpdateRepository {
  const BatchUpdateRepository(this.client, this.transactions);
  final ApiClient client;
  final TransactionRepository transactions;

  Future<List<TransactionItem>> read(
    List<String> ids,
    bool Function() active,
  ) async {
    if (ids.isEmpty || ids.length > 100 || ids.toSet().length != ids.length) {
      throw const ApiException(message: '请选择 1 至 100 笔不同的交易');
    }
    final rows = <TransactionItem>[];
    for (var i = 0; i < ids.length; i += 5) {
      if (!active()) throw const SessionChangedException();
      rows.addAll(
        await Future.wait(
          ids.skip(i).take(5).map((id) async {
            final row = await transactions.getById(id);
            if (row.id != id ||
                !batchEditable(row) ||
                row.editVersion.trim().isEmpty) {
              throw const ApiException(message: '交易已变化或缺少版本，请重新选择普通收支');
            }
            return row;
          }),
        ),
      );
    }
    return rows;
  }

  Future<Map<String, String>> options(
    BatchField field,
    TransactionType type,
  ) async {
    switch (field) {
      case BatchField.category:
        return {
          for (final c in await transactions.listCategories(type: type.value))
            if (c.type == type.value) c.id: c.name,
        };
      case BatchField.tags:
        return {
          for (final tag in await transactions.listTags()) tag.name: tag.name,
        };
      case BatchField.account:
        // LedgerAccount omits debt_tracking_mode, which excludes managed accounts here.
        final data = await client.get<Map<String, dynamic>>(
          '/accounts',
          queryParameters: const {'include_archived': 'false'},
        );
        final accounts = (data?['list'] as List)
            .whereType<Map<String, dynamic>>();
        return {
          for (final a in accounts)
            if (a['is_archived'] != true &&
                a['debt_tracking_mode'] != 'managed')
              a['id'] as String: a['name'] as String,
        };
    }
  }

  Future<int> submit(
    List<TransactionItem> rows,
    BatchField field,
    List<String> values,
  ) async {
    if (rows.isEmpty ||
        rows.length > 100 ||
        rows.map((row) => row.id).toSet().length != rows.length ||
        rows.any(
          (row) => !batchEditable(row) || row.editVersion.trim().isEmpty,
        ) ||
        field != BatchField.tags && values.length != 1 ||
        field == BatchField.category &&
            rows.any((row) => row.type != rows.first.type)) {
      throw const ApiException(message: '请重新核对所选交易');
    }
    final data = await client.post<Map<String, dynamic>>(
      '/transactions/batch-update',
      data: {
        'items': [
          for (final row in rows)
            {'id': row.id, 'expected_revision': row.editVersion},
        ],
        field.key: field == BatchField.tags ? values : values.single,
      },
    );
    final updated = data?['updated'];
    if (updated is! int || updated < 0 || updated > rows.length) {
      throw const FormatException('修改结果待核对');
    }
    return updated;
  }
}
