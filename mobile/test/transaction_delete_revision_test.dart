import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';

void main() {
  test('缺确认版本的旧删除调用在网络请求前安全失败', () async {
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
              data: {'code': 0},
            ),
          );
        },
      ),
    );
    final repository = TransactionRepository(client);
    final missing = isA<ApiException>().having(
      (error) => error.code,
      'code',
      42801,
    );
    await expectLater(repository.delete('tx-1'), throwsA(missing));
    await expectLater(repository.batchDelete(['tx-1']), throwsA(missing));
    expect(requests, isEmpty);
  });

  test('单删和批删发送已确认版本，不在提交时另读最新版本', () async {
    final requests = <RequestOptions>[];
    final repository = TransactionRepository(_recordingClient(requests));
    await repository.delete('tx-1', expectedRevision: 'confirmed-10');
    await repository.batchDelete(
      ['a', 'b'],
      expectedRevisions: {'a': 'confirmed-a', 'b': 'confirmed-b'},
    );
    expect(requests.map((request) => request.method), ['DELETE', 'POST']);
    expect(requests.first.path, '/transactions/tx-1');
    expect(requests.first.data, {'expected_revision': 'confirmed-10'});
    expect(requests.last.path, '/transactions/batch-delete');
    expect(requests.last.data, {
      'ids': ['a', 'b'],
      'expected_revisions': {'a': 'confirmed-a', 'b': 'confirmed-b'},
    });
  });

  test('批量缺任一确认版本时整个请求不发送', () async {
    final requests = <RequestOptions>[];
    final repository = TransactionRepository(_recordingClient(requests));
    await expectLater(
      repository.batchDelete(
        ['a', 'b'],
        expectedRevisions: {'a': 'confirmed-a'},
      ),
      throwsA(isA<ApiException>().having((error) => error.code, 'code', 42801)),
    );
    await expectLater(
      repository.delete('a', expectedRevision: '   '),
      throwsA(isA<ApiException>().having((error) => error.code, 'code', 42801)),
    );
    expect(requests, isEmpty);
  });

  test('冲突透传40914且不自动重读或重删', () async {
    final requests = <RequestOptions>[];
    final client = ApiClient(serverConfigService: _UnusedConfig());
    client.dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (request, handler) {
          requests.add(request);
          handler.reject(
            DioException(
              requestOptions: request,
              type: DioExceptionType.badResponse,
              response: Response(
                requestOptions: request,
                statusCode: 409,
                data: {'code': 40914, 'message': '交易已变化，本次未删除'},
              ),
            ),
          );
        },
      ),
    );
    await expectLater(
      TransactionRepository(client).delete('tx-1', expectedRevision: 'old'),
      throwsA(
        isA<ApiException>()
            .having((error) => error.code, 'code', 40914)
            .having((error) => error.statusCode, 'statusCode', 409),
      ),
    );
    expect(requests, hasLength(1));
    expect(requests.single.data, {'expected_revision': 'old'});
  });
}

ApiClient _recordingClient(List<RequestOptions> requests) {
  final client = ApiClient(serverConfigService: _UnusedConfig());
  client.dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (request, handler) {
        requests.add(request);
        handler.resolve(
          Response(requestOptions: request, statusCode: 200, data: {'code': 0}),
        );
      },
    ),
  );
  return client;
}

class _UnusedConfig implements ServerConfigService {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
