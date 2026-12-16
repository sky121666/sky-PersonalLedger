import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../../core/config/server_config_service.dart';
import '../../../core/storage/secure_storage_service.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../attachments/data/attachment_models.dart';
import '../../profile/data/profile_repository.dart';
import 'transaction_models.dart';

part 'offline_pending.dart';
part 'offline_capture.dart';

typedef DraftFields = Map<String, dynamic>;
typedef TransactionDraft = ({
  DraftFields fields,
  List<PendingAttachmentFile> files,
});

String newDraftId() {
  final random = Random.secure();
  return base64Url.encode(List.generate(24, (_) => random.nextInt(256)));
}

/// One handle per page. Compare the last observed revision under a process-wide
/// queue, including when removing the draft after an asynchronous response.
class TransactionDraftStore {
  TransactionDraftStore(
    this.client,
    this.target, {
    this.identity,
    FlutterSecureStorage storage = const FlutterSecureStorage(),
  }) : _disk = storage,
       generation = client.session.generation,
       base = _base(client);

  final OfflineIdentity? identity;
  final ApiClient client;
  final String? target;
  final int generation;
  final String base;
  final FlutterSecureStorage _disk;
  static Future<void>? _tail;
  bool _bound = false;
  Future<void>? _binding;
  late final String _owner;
  late final String _key;
  String? _revision;
  final _fileIds = Map<PendingAttachmentFile, String>.identity();
  final _copies = Map<PendingAttachmentFile, PendingAttachmentFile>.identity();

  static String _base(ApiClient client) =>
      client.dio.options.baseUrl.trim().replaceFirst(RegExp(r'/+$'), '');

  void check() {
    identity?.check(client);
    client.session.check(generation, requireActive: true);
    if (_base(client) != base) throw const SessionChangedException();
  }

  Future<T> _serial<T>(Future<T> Function() action) => _locked(() async {
    check();
    final value = await action();
    check();
    return value;
  });

  static Future<T> _locked<T>(Future<T> Function() action) {
    final result = (_tail ?? Future<void>.value()).then((_) => action());
    final done = result.then<void>((_) {}, onError: (Object _) {});
    _tail = done;
    done.whenComplete(() {
      if (identical(_tail, done)) _tail = null;
    });
    return result;
  }

  Future<DraftFields?> _read() async {
    final raw = await _disk.read(key: _key);
    check();
    return _decode(raw, _owner);
  }

  static DraftFields? _decode(String? raw, String owner) {
    if (raw == null) return null;
    final data = jsonDecode(raw) as DraftFields;
    if (data['version'] != 1 ||
        data['owner'] != owner ||
        data['revision'] is! String ||
        data['garbage'] is! List ||
        data['files'] is! List ||
        (data['fields'] is! DraftFields && data['cleared'] != true)) {
      throw const FormatException();
    }
    final active = (data['files'] as List)
        .cast<DraftFields>()
        .map((f) => f['id'])
        .toSet();
    if ((data['garbage'] as List).any(active.contains) ||
        (data['fields'] == null && active.isNotEmpty)) {
      throw const FormatException();
    }
    return data;
  }

  Future<void> _bind() async {
    check();
    final uri = Uri.parse(base);
    if (!{'http', 'https'}.contains(uri.scheme) ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment ||
        target == '') {
      throw const FormatException();
    }
    final id = identity == null
        ? (await ProfileRepository(client).getProfile()).id
        : await identity!.verify();
    check();
    if (id <= 0) throw const FormatException();
    _owner = jsonEncode([base, id, target]);
    _key = _keyFor(_owner);
    _bound = true;
  }

  static String _keyFor(String owner) {
    var hash = 0x811c9dc5;
    for (final byte in utf8.encode(owner)) {
      hash = ((hash ^ byte) * 0x01000193).toUnsigned(32);
    }
    return 'ledger.transaction.draft.$hash';
  }

  Future<TransactionDraft?> open() async {
    await _bindOnce();
    return _serial(() async {
      final record = await _read();
      if (record == null) return null;
      _revision = record['revision'] as String;
      await _collect(record);
      if (record['fields'] == null) return null;
      final files = <PendingAttachmentFile>[];
      for (final meta in (record['files'] as List).cast<DraftFields>()) {
        final id = meta['id'] as String;
        final bytes = base64Decode((await _disk.read(key: '$_key.$id'))!);
        if (bytes.length != meta['size']) throw const FormatException();
        final file = PendingAttachmentFile(
          path: 'draft:$id',
          name: meta['name'] as String,
          size: bytes.length,
          mimeType: meta['mime'] as String?,
          bytes: bytes,
        );
        files.add(file);
        _fileIds[file] = id;
        _copies[file] = file;
      }
      return (fields: record['fields'] as DraftFields, files: files);
    });
  }

  PendingAttachmentFile copyOf(PendingAttachmentFile file) => _copies[file]!;

  Future<void> save(DraftFields fields, List<PendingAttachmentFile> files) =>
      _replace(fields, files);
  Future<void> clear() => _replace(null, const []);

  Future<void> _put(DraftFields data) async {
    check();
    final raw = jsonEncode(data);
    await _disk.write(key: _key, value: raw);
    check();
    // 发送、替换或清理附件前，确认安全存储中确实有这版草稿。
    if (await _disk.read(key: _key) != raw) {
      throw StateError('本机草稿未写入');
    }
    _revision = data['revision'] as String;
  }

  // Journal unreferenced blobs before creating or retiring them. A crash on
  // either side of the manifest swap leaves the last complete draft readable.
  Future<void> _collect(DraftFields record) async {
    for (final id in (record['garbage'] as List).cast<String>()) {
      check();
      await _disk.delete(key: '$_key.$id');
    }
    if (record['fields'] == null && record['pending'] == null) {
      check();
      await _disk.delete(key: _key);
      check();
      if (await _disk.read(key: _key) != null) {
        throw StateError('本机草稿未清除');
      }
      _revision = null;
    }
  }

  Future<void> _replace(
    DraftFields? fields,
    List<PendingAttachmentFile> files,
  ) => _serial(() async {
    final old = await _read();
    if (old?['revision'] != _revision) throw StateError('草稿已在其他页面更新');
    if (old != null) await _collect(old);
    final added = {
      for (final file in files)
        if (!_fileIds.containsKey(file)) file: newDraftId(),
    };
    final header = {'owner': _owner, 'version': 1, 'revision': newDraftId()};
    if (added.isNotEmpty) {
      await _put({
        ...header,
        'cleared': true,
        'files': const [],
        ...?old,
        'garbage': added.values.toList(),
      });
      for (final entry in added.entries) {
        final file = entry.key;
        final bytes = file.bytes ?? await File(file.path).readAsBytes();
        if (file.size > 0 && file.size != bytes.length) {
          throw const FormatException();
        }
        check();
        await _disk.write(
          key: '$_key.${entry.value}',
          value: base64Encode(bytes),
        );
        _copies[file] = PendingAttachmentFile(
          path: 'draft:${entry.value}',
          name: file.name,
          size: bytes.length,
          mimeType: file.mimeType,
          bytes: bytes,
        );
      }
    }
    final removed = _fileIds.keys
        .where((file) => !files.contains(file))
        .toList();
    final next = <String, dynamic>{
      ...header,
      if (old?['pending'] != null) 'pending': old!['pending'],
      'cleared': fields == null,
      'fields': fields,
      'files': [
        for (final file in files)
          {
            'id': _fileIds[file] ?? added[file],
            'size': copyOf(file).size,
            'name': file.name,
            'mime': file.mimeType,
          },
      ],
      'garbage': [for (final file in removed) _fileIds[file]],
    };
    await _put(next);
    _fileIds.removeWhere((file, _) => !files.contains(file));
    _fileIds.addAll(added);
    _copies.removeWhere((file, _) => !files.contains(file));
    await _collect(next);
  });
}
