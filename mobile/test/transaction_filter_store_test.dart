import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/network/api_session.dart';
import 'package:personal_ledger/features/transactions/data/transaction_filter_store.dart';
import 'package:personal_ledger/features/transactions/data/transaction_filters.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';

class _Client extends Fake implements ApiClient {
  _Client([this.id = 7, String url = 'https://one.invalid/api/'])
    : dio = Dio(BaseOptions(baseUrl: url));
  final Object id;
  Completer<void>? wait;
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
    await wait?.future;
    return fromJsonT!({'id': id});
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));
  const disk = FlutterSecureStorage();
  final full = TransactionFilters(
    keyword: '  午餐 🍜 +  ',
    type: TransactionType.income,
    accountId: 'a',
    categoryId: 'c',
    memberId: 'm',
    tagName: '家庭 旅行',
    startDate: DateTime(2024, 2, 29),
    endDate: DateTime(2025, 1, 1),
    minAmount: 0.29,
    maxAmount: 999999999.99,
    statistics: true,
  );
  const other = TransactionFilters(
    unassignedMember: true,
    uncategorized: true,
    includeSystem: true,
    type: TransactionType.transfer,
  );
  test('新会话精确恢复，服务和用户各自独立且可覆盖、删除', () async {
    final store = TransactionFilterStore(_Client());
    await store.save(full);
    final record = (await disk.readAll()).entries.single;
    expect(record.key, isNot(contains('one.invalid')));
    expect(record.key, isNot(contains('午餐')));
    final again = TransactionFilterStore(_Client(7, 'https://one.invalid/api'));
    expect(await again.read(), full);
    expect((await again.read())!.toQueryParameters(), full.toQueryParameters());
    for (final client in [_Client(8), _Client(7, 'https://two.invalid/api/')]) {
      final separate = TransactionFilterStore(client);
      expect(await separate.read(), isNull);
      await separate.save(other);
      expect(await separate.read(), other);
      await separate.delete();
      expect(await store.read(), full);
    }
    await again.save(other);
    expect(await store.read(), other);
    await store.delete();
    expect(await again.read(), isNull);
  });
  test('字段缺失、类型错误、非法日期金额与冲突条件整组拒绝', () {
    final valid = jsonDecode(encodeSavedFilters(full)) as Map<String, dynamic>;
    for (final key in valid.keys) {
      expect(
        () => decodeSavedFilters(jsonEncode({...valid}..remove(key))),
        throwsFormatException,
      );
    }
    for (final change in <String, dynamic>{
      'version': 2,
      'type': 'unknown',
      'start': '2024-02-30',
      'end': '2023-01-01',
      'min': 0.001,
      'max': 0.01,
      'account': ' ',
      'tag': 42,
      'statistics': 'true',
      'unassigned': true,
      'uncategorized': true,
      'system': true,
      'extra': 1,
    }.entries) {
      expect(
        () => decodeSavedFilters(
          jsonEncode({...valid, change.key: change.value}),
        ),
        throwsFormatException,
        reason: change.key,
      );
    }
    for (final f in [
      const TransactionFilters(),
      full.copyWith(clearType: true),
      full.copyWith(type: TransactionType.transfer),
      full.copyWith(maxAmount: double.infinity),
      full.copyWith(minAmount: -1),
    ]) {
      expect(() => encodeSavedFilters(f), throwsFormatException);
    }
  });
  test('拒绝身份异常、会话切换和服务切换后的异步操作', () async {
    for (final id in [0, -1, 7.5, '7']) {
      await expectLater(
        TransactionFilterStore(_Client(id)).save(full),
        throwsFormatException,
      );
    }
    final client = _Client()..wait = Completer<void>();
    final store = TransactionFilterStore(client);
    final saving = store.save(full);
    client.session.invalidate();
    client.wait!.complete();
    await expectLater(saving, throwsA(isA<SessionChangedException>()));
    expect(await disk.readAll(), isEmpty);
    final moving = _Client();
    final old = TransactionFilterStore(moving);
    await old.save(full);
    moving.dio.options.baseUrl = 'https://two.invalid/api';
    await expectLater(old.delete(), throwsA(isA<SessionChangedException>()));
    expect(await TransactionFilterStore(_Client()).read(), full);
  });
  test('损坏条件可删除，归属不符时拒绝读写和删除', () async {
    final store = TransactionFilterStore(_Client());
    await store.save(full);
    final entry = (await disk.readAll()).entries.single;
    await disk.write(
      key: entry.key,
      value: '${entry.value.split('\n').first}\n{',
    );
    await expectLater(store.read(), throwsA(isA<InvalidSavedFilters>()));
    await store.delete();
    await disk.write(
      key: entry.key,
      value: 'wrong\n${encodeSavedFilters(full)}',
    );
    await expectLater(store.read(), throwsFormatException);
    await expectLater(store.save(other), throwsFormatException);
    await expectLater(store.delete(), throwsFormatException);
  });
}
