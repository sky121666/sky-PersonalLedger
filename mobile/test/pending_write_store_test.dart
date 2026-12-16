import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/network/api_session.dart';
import 'package:personal_ledger/core/storage/ledger_revision.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/core/storage/pending_write_store.dart';

class _Client extends Fake implements ApiClient {
  _Client(this.owner, [String url = 'https://one.invalid/api/v1/'])
    : dio = Dio(BaseOptions(baseUrl: url));

  int owner;
  Completer<void>? gate;
  @override
  final Dio dio;
  @override
  final session = ApiSession();

  @override
  Future<T?> get<T>(
    String path, {
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    expect(path, '/auth/profile');
    await gate?.future;
    return fromJsonT!({'id': owner});
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const disk = FlutterSecureStorage();
  const first = {
    'request_id': 'request-a',
    'body': {'amount': 15},
  };
  const second = {
    'request_id': 'request-b',
    'body': {'amount': 74},
  };
  final blocked = throwsA(isA<PendingWriteException>());
  final changed = throwsA(isA<SessionChangedException>());

  ProviderContainer container(_Client client) => ProviderContainer(
    overrides: [ledgerApiClientProvider.overrideWithValue(client)],
  );

  PendingWriteStore store(_Client client, [String scope = 'debt']) {
    final c = container(client);
    addTearDown(c.dispose);
    return c.read(pendingWriteStoreProvider(scope));
  }

  setUp(() => FlutterSecureStorage.setMockInitialValues({}));

  test('智能记账与不同校准账户分别恢复，键名不含账户标识', () async {
    final api = _Client(7);
    await store(api, 'quick_entry').write(first);
    await store(api, 'adjustment:private-card').write(second);
    expect(await store(api, 'adjustment:other-card').read(), isNull);
    expect(await store(_Client(7), 'quick_entry').read(), first);
    expect(await store(_Client(7), 'adjustment:private-card').read(), second);
    expect(await store(_Client(8), 'adjustment:private-card').read(), isNull);
    expect((await disk.readAll()).keys.join(), isNot(contains('private-card')));
  });

  test('恢复未决暂停核对，恢复成功旧容器不可发，新容器独立保存', () async {
    final client = _Client(7);
    final owner = ledgerOwner(client, 7);
    const op = 'a32668d7-4558-41ad-85e3-7a9cf546e192';
    final a = store(client, 'quick_entry');
    await a.write(first);
    await disk.write(
      key: restoreJournalKey(owner),
      value: jsonEncode({'owner': owner, 'id': op, 'notCommitted': false}),
    );
    await expectLater(a.read(), blocked);
    await expectLater(a.clear('request-a'), blocked);
    await recordLedgerRevision(disk, owner, op);
    await disk.delete(key: restoreJournalKey(owner));
    await expectLater(a.write(first), changed);
    final b = store(_Client(7), 'quick_entry');
    expect(await b.read(), isNull);
    await b.write(second);
    expect(await store(_Client(7), 'quick_entry').read(), second);
    expect(await ledgerRevision(_Client(7), 7), op);
  });

  test('负债与模板独立保存，重开或清理任一请求不影响另一项', () async {
    final client = _Client(7);
    await store(client, 'debt').write(first);
    await store(client, 'template').write(second);
    for (final module in ['template', 'debt']) {
      expect(await store(_Client(8), module).read(), isNull);
      expect(
        await store(_Client(7, 'https://two.invalid/api/v1'), module).read(),
        isNull,
      );
    }
    final debt = store(_Client(7), 'debt');
    final template = store(_Client(7), 'template');
    expect(await debt.read(), first);
    expect(await template.read(), second);
    await expectLater(debt.clear('request-b'), blocked);
    await debt.clear('request-a');
    expect(await debt.read(), isNull);
    expect(await template.read(), second);
  });

  test('重建容器后恢复同一服务器和账号的原始命令，其他账号、服务器与模块隔离', () async {
    final original = container(_Client(7));
    final old = original.read(pendingWriteStoreProvider('debt'));
    await old.write(first);
    original.dispose();
    await expectLater(old.clear('request-a'), changed);
    expect(await store(_Client(8)).read(), isNull);
    expect(
      await store(_Client(7, 'https://two.invalid/api/v1')).read(),
      isNull,
    );
    expect(await store(_Client(7), 'inventory').read(), isNull);
    final current = store(_Client(7, 'https://one.invalid/api/v1'));
    expect(await current.read(), first);
    await current.clear('request-a');
    expect(await store(_Client(7)).read(), isNull);
  });

  test('两个页面并发写入只有一条成功，失败不会破坏先前记录', () async {
    final a = store(_Client(1));
    final b = store(_Client(1));
    final results = await Future.wait(
      [a.write(first), b.write(second)].map((f) async {
        try {
          await f;
          return true;
        } on PendingWriteException {
          return false;
        }
      }),
    );
    expect(results.where((ok) => ok), hasLength(1));
    expect(await b.read(), results.first ? first : second);
  });

  test('禁止替换原请求、修改金额和误删另一笔，允许仅更新尝试次数', () async {
    final s = store(_Client(1));
    await s.write(first);
    await expectLater(s.write(second), blocked);
    await expectLater(
      s.write({
        ...first,
        'body': {'amount': 16},
      }),
      blocked,
    );
    await expectLater(s.clear('request-b'), blocked);
    await s.write({...first, 'attempt': 1});
    expect(await s.read(), {...first, 'attempt': 1});
  });

  test('读取时校验加密内容的归属、版本及完整性，损坏记录不被覆盖或删除', () async {
    final s = store(_Client(1));
    await s.write(first);
    final entry = (await disk.readAll()).entries.single;
    final json = jsonDecode(entry.value) as Map<String, dynamic>;
    for (final raw in [
      '{',
      jsonEncode({...json, 'owner': 'other'}),
      jsonEncode({...json, 'version': 2}),
      jsonEncode({...json, 'module': 'inventory'}),
      jsonEncode({
        ...json,
        'record': {'request_id': ''},
      }),
    ]) {
      await disk.write(key: entry.key, value: raw);
      await expectLater(s.read(), blocked);
      await expectLater(s.write(first), blocked);
      await expectLater(s.clear('request-a'), blocked);
      expect(await disk.read(key: entry.key), raw);
    }
  });

  test('无法识别用户时阻止写入，再次读取会重新核实身份', () async {
    final client = _Client(0);
    final s = store(client);
    await expectLater(s.write(first), blocked);
    expect(await disk.readAll(), isEmpty);
    client.owner = 4;
    await s.write(first);
    expect(await s.read(), first);
    await expectLater(
      store(_Client(4, 'https://one.invalid/api/v1?x=y')).read(),
      blocked,
    );
  });

  test('获取身份时退出登录，旧操作无法写入', () async {
    final client = _Client(1)..gate = Completer<void>();
    final s = store(client);
    final write = s.write(first);
    client.session.invalidate();
    client.gate!.complete();
    await expectLater(write, changed);
    expect(await disk.readAll(), isEmpty);
  });

  test('已验证后切换账本地址或会话，旧对象失效，不删除原记录', () async {
    final client = _Client(1);
    final s = store(client);
    await s.write(first);
    client.dio.options.baseUrl = 'https://two.invalid/api/v1';
    await expectLater(s.read(), changed);
    final other = _Client(1);
    final again = store(other);
    expect(await again.read(), first);
    other.session.invalidate();
    await expectLater(again.clear('request-a'), changed);
    expect(await store(_Client(1)).read(), first);
  });

  test('内存替身与正式存储都隔离可变引用', () async {
    for (final s in [MemoryPendingWriteStore(), store(_Client(1))]) {
      final body = {'amount': 15};
      await s.write({...first, 'body': body});
      body['amount'] = 88;
      (await s.read())!['body']['amount'] = 44;
      expect(await s.read(), first);
    }
  });
}
