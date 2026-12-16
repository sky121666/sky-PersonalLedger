import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../../core/config/server_config_service.dart';

typedef LedgerBookmark = ({String name, String address});

class LedgerBookmarks {
  LedgerBookmarks(this.config);
  final ServerConfigService config;
  static const _storage = FlutterSecureStorage();
  static const _key = 'ledger.bookmarks.v1';

  LedgerBookmark validate(
    String name,
    String input,
    List<LedgerBookmark> items,
  ) {
    name = name.trim();
    if (name.isEmpty ||
        name.characters.length > 40 ||
        RegExp(r'[\p{Cc}\p{Cf}]', unicode: true).hasMatch(name)) {
      throw const FormatException('请输入有效的账本名称');
    }
    final raw = input.trim();
    if (!RegExp(
      r'^(?:https?://)?(?:\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::\d{1,5})?/?$',
      caseSensitive: false,
    ).hasMatch(raw)) {
      throw const FormatException('请填写账本域名，不含路径、参数或登录信息');
    }
    final uri = Uri.parse(config.normalizeServerUrl(raw));
    if (uri.port < 1 || uri.port > 65535 || uri.host.split('.').contains('')) {
      throw const FormatException('请检查账本域名和端口');
    }
    final address = uri.origin;
    if (items.any((item) => item.address == address)) {
      throw const FormatException('该地址已收藏');
    }
    if (items.any((item) => item.name == name)) {
      throw const FormatException('请换一个账本名称');
    }
    return (name: name, address: address);
  }

  Future<List<LedgerBookmark>> read() async {
    final raw = await _storage.read(key: _key);
    final result = <LedgerBookmark>[];
    if (raw != null) {
      for (final row in jsonDecode(raw) as List) {
        result.add(
          validate(row['name'] as String, row['address'] as String, result),
        );
      }
    }
    return result;
  }

  Future<void> write(List<LedgerBookmark> items) => _storage.write(
    key: _key,
    value: jsonEncode([
      for (final item in items) {'name': item.name, 'address': item.address},
    ]),
  );
}
