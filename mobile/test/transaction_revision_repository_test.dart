import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';

void main() {
  test('编辑草稿继承详情版本并在 PUT 中发送原 expected_revision', () async {
    final requests = <RequestOptions>[];
    final client = ApiClient(serverConfigService: _UnusedConfig());
    client.dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (request, handler) {
          requests.add(request);
          handler.resolve(
            Response(
              requestOptions: request,
              statusCode: 200,
              data: {
                'code': 0,
                'data': {
                  'id': 'tx-1',
                  'type': 'expense',
                  'amount': 12,
                  'account_id': 'account-1',
                  'transaction_date': '2026-11-01T00:00:00Z',
                  'images': '[]',
                  'edit_version': request.method == 'GET'
                      ? 'revision-read'
                      : 'revision-saved',
                },
              },
            ),
          );
        },
      ),
    );
    final repository = TransactionRepository(client);
    final detail = await repository.getById('tx-1');
    final saved = await repository.update(
      'tx-1',
      TransactionFormData.fromTransaction(detail),
    );
    expect(detail.editVersion, 'revision-read');
    expect(saved.editVersion, 'revision-saved');
    expect((requests.last.data as Map)['expected_revision'], 'revision-read');
    expect(requests.map((request) => request.method), ['GET', 'PUT']);
  });
  test('附件 PATCH 携带 coreSave 版本且 images 保持字符串', () async {
    RequestOptions? sent;
    final client = ApiClient(serverConfigService: _UnusedConfig());
    client.dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (request, handler) {
          sent = request;
          handler.resolve(
            Response(
              requestOptions: request,
              statusCode: 200,
              data: {
                'code': 0,
                'data': {'id': 'tx-1', 'edit_version': 'revision-patched'},
              },
            ),
          );
        },
      ),
    );
    final result = await TransactionRepository(
      client,
    ).updateAttachments('tx-1', '["a.pdf"]', expectedRevision: 'revision-core');
    expect(sent!.data, {
      'images': '["a.pdf"]',
      'expected_revision': 'revision-core',
    });
    expect(result.editVersion, 'revision-patched');
  });

  test('缺失版本在发送 PUT 或 PATCH 前阻断，不临时读取新版本', () async {
    final requests = <RequestOptions>[];
    final client = ApiClient(serverConfigService: _UnusedConfig());
    client.dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (request, handler) {
          requests.add(request);
          handler.resolve(
            Response(
              requestOptions: request,
              statusCode: 200,
              data: {
                'code': 0,
                'data': {'id': 'tx-1', 'edit_version': 'r-new'},
              },
            ),
          );
        },
      ),
    );
    final repository = TransactionRepository(client);
    final missingRevision = isA<ApiException>().having(
      (error) => error.code,
      'code',
      42801,
    );
    await expectLater(
      repository.update(
        'tx-1',
        TransactionFormData(
          type: TransactionType.expense,
          amount: 1,
          accountId: 'a',
          transactionDate: DateTime(2026),
        ),
      ),
      throwsA(missingRevision),
    );
    await expectLater(
      repository.updateAttachments('tx-1', '[]', expectedRevision: ''),
      throwsA(missingRevision),
    );
    expect(requests, isEmpty);
  });
}

class _UnusedConfig implements ServerConfigService {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
