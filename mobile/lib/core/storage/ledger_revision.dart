import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../network/api_client.dart';
import '../network/api_exception.dart';

/// Unknown restore outcomes fence stale writes even after the process exits.
const _unresolved = ApiException(message: '请先在数据管理中核对账本恢复结果');

String ledgerOwner(ApiClient client, int userId) {
  final base = client.dio.options.baseUrl.trim().replaceFirst(
    RegExp(r'/+$'),
    '',
  );
  final uri = Uri.tryParse(base);
  if (userId <= 0 ||
      uri == null ||
      !{'https', 'http'}.contains(uri.scheme) ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty ||
      uri.hasQuery ||
      uri.hasFragment) {
    throw _unresolved;
  }
  return '$base#$userId';
}

// Kept byte-for-byte compatible with the existing restore journal.
String restoreJournalKey(String owner) {
  var hash = 0x811c9dc5;
  for (final byte in utf8.encode(owner)) {
    hash = ((hash ^ byte) * 0x01000193).toUnsigned(32);
  }
  return 'ledger.pending.restore.v1.$hash';
}

String _revisionKey(String owner) =>
    'ledger.revision.v1.${sha256.convert(utf8.encode(owner))}';

final _operation = RegExp(
  r'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$',
);

/// Record the commit before clearing the pending journal. A failed write
/// therefore leaves recovery blocked, including when the app is restarted.
Future<void> recordLedgerRevision(
  FlutterSecureStorage storage,
  String owner,
  String operation,
) async {
  if (!_operation.hasMatch(operation)) throw _unresolved;
  final key = _revisionKey(owner);
  await storage.write(key: key, value: operation);
  if (await storage.read(key: key) != operation) throw _unresolved;
}

Future<String> ledgerRevision(ApiClient client, int userId) async {
  final generation = client.session.generation;
  final owner = ledgerOwner(client, userId);
  void check() {
    client.session.check(generation, requireActive: true);
    if (ledgerOwner(client, userId) != owner) {
      throw const SessionChangedException();
    }
  }

  check();
  final revision = await storedLedgerRevision(owner);
  check();
  return revision;
}

Future<String> storedLedgerRevision(String owner) async {
  const storage = FlutterSecureStorage();
  final pendingKey = restoreJournalKey(owner);
  final raw = await storage.read(key: pendingKey);
  if (raw != null) {
    final journal = jsonDecode(raw);
    if (journal is! Map ||
        journal['owner'] != owner ||
        journal['id'] is! String ||
        !_operation.hasMatch(journal['id']) ||
        journal['notCommitted'] != true) {
      throw _unresolved;
    }
  }
  final value = await storage.read(key: _revisionKey(owner));
  if (value != null && !_operation.hasMatch(value)) throw _unresolved;
  if (raw != await storage.read(key: pendingKey)) throw _unresolved;
  return value ?? '';
}
