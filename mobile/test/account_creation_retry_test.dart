import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/core/storage/secure_storage_service.dart';
import 'package:personal_ledger/features/accounts/application/account_controller.dart';
import 'package:personal_ledger/features/accounts/data/account.dart';
import 'package:personal_ledger/features/accounts/data/account_repository.dart';
import 'package:personal_ledger/features/accounts/presentation/accounts_page.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/app/theme/theme_mode_controller.dart';

CreateAccountRequest request(String name, double balance) {
  return CreateAccountRequest(
    name: name,
    type: 'cash',
    icon: 'wallet',
    color: '#3B82F6',
    initialBalance: balance,
  );
}

void main() {
  test('响应丢失后沿用原账户请求和 key，成功后才开启新意图', () async {
    final sent = <Map<String, dynamic>>[];
    final client = ApiClient(
      serverConfigService: ServerConfigService(SecureStorageService()),
    );
    client.dio.options.baseUrl = 'https://ledger.example/api/v1';
    client.dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          if (options.method == 'POST') {
            sent.add(
              jsonDecode(jsonEncode(options.data)) as Map<String, dynamic>,
            );
            if (sent.length == 1) {
              handler.reject(
                DioException(
                  requestOptions: options,
                  type: DioExceptionType.receiveTimeout,
                ),
              );
              return;
            }
          }
          handler.resolve(
            Response(
              requestOptions: options,
              statusCode: 200,
              data: {
                'code': 0,
                'data': options.method == 'POST'
                    ? {'id': 'created-account', 'name': 'Original'}
                    : {
                        'list': [],
                        'total_assets': 0,
                        'total_liabilities': 0,
                        'net_assets': 0,
                      },
              },
            ),
          );
        },
      ),
    );
    final container = ProviderContainer(
      overrides: [
        accountRepositoryProvider.overrideWithValue(
          AccountRepository(client.forCurrentSession()),
        ),
      ],
    );
    addTearDown(container.dispose);
    final controller = container.read(accountListControllerProvider.notifier);
    await expectLater(
      controller.create(request('Original', 125)),
      throwsException,
    );
    await controller.create(request('Changed', 999));
    expect(sent[1], sent[0]);
    expect(sent[0]['idempotency_key'], isA<String>());
    expect(sent[0]['idempotency_key'], matches(RegExp(r'^[0-9a-f-]{36}$')));
    await controller.create(request('Original', 125));
    expect(sent[2]['idempotency_key'], isNot(sent[0]['idempotency_key']));
  });

  test('账本恢复更新仓库后仍保留结果不明的原请求', () async {
    final fixture = creationFixture([null, 200]);
    addTearDown(fixture.container.dispose);
    var controller = fixture.container.read(
      accountListControllerProvider.notifier,
    );
    await expectLater(
      controller.create(request('Original', 125)),
      throwsException,
    );
    fixture.container.read(ledgerDataRevisionProvider.notifier).bump();
    controller = fixture.container.read(accountListControllerProvider.notifier);
    await controller.create(request('Changed after restore', 999));
    expect(fixture.sent[1], fixture.sent[0]);
  });

  test('切换认证会话不会沿用另一所有者的待确认请求', () async {
    final fixture = creationFixture([null, 200]);
    addTearDown(fixture.container.dispose);
    var controller = fixture.container.read(
      accountListControllerProvider.notifier,
    );
    await expectLater(
      controller.create(request('Owner one', 125)),
      throwsException,
    );
    fixture.container.read(ledgerSessionRevisionProvider.notifier).bump();
    controller = fixture.container.read(accountListControllerProvider.notifier);
    await controller.create(request('Owner two', 999));
    expect(fixture.sent[1]['name'], 'Owner two');
    expect(
      fixture.sent[1]['idempotency_key'],
      isNot(fixture.sent[0]['idempotency_key']),
    );
  });

  for (final status in [400, 422]) {
    test('首次明确拒绝 $status 后允许新内容和新 key', () async {
      final fixture = creationFixture([status, 200]);
      addTearDown(fixture.container.dispose);
      final controller = fixture.container.read(
        accountListControllerProvider.notifier,
      );
      await expectLater(
        controller.create(request('Original', 125)),
        throwsA(isA<ApiException>()),
      );
      await controller.create(request('Corrected', 150));
      expect(fixture.sent[1]['name'], 'Corrected');
      expect(
        fixture.sent[1]['idempotency_key'],
        isNot(fixture.sent[0]['idempotency_key']),
      );
    });
  }

  test('结果不明之后即使收到 400 也不丢弃原请求', () async {
    final fixture = creationFixture([null, 400, 200]);
    addTearDown(fixture.container.dispose);
    final controller = fixture.container.read(
      accountListControllerProvider.notifier,
    );
    await expectLater(
      controller.create(request('Original', 125)),
      throwsException,
    );
    await expectLater(
      controller.create(request('Changed', 999)),
      throwsException,
    );
    await controller.create(request('Changed again', 888));
    expect(fixture.sent[1], fixture.sent[0]);
    expect(fixture.sent[2], fixture.sent[0]);
  });

  test('成功响应缺少账户 ID 时保留原请求', () async {
    final fixture = creationFixture([200, 200], malformedFirst: true);
    addTearDown(fixture.container.dispose);
    final controller = fixture.container.read(
      accountListControllerProvider.notifier,
    );
    await expectLater(
      controller.create(request('Original', 125)),
      throwsException,
    );
    await controller.create(request('Changed', 999));
    expect(fixture.sent[1], fixture.sent[0]);
  });

  testWidgets('响应丢失后关闭重开账户表单仍使用原请求', (tester) async {
    final fixture = creationFixture([null, 200]);
    addTearDown(fixture.container.dispose);
    tester.view.physicalSize = const Size(1200, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: fixture.container,
        child: const MaterialApp(home: AccountsPage()),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('account-add')));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('account-name')),
      'Original',
    );
    await tester.enterText(
      find.byKey(const ValueKey('account-initial-balance')),
      '125',
    );
    await tester.tap(find.byKey(const ValueKey('account-save')));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('关闭账户表单'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('account-add')));
    await tester.pumpAndSettle();
    final nameField = tester.widget<TextFormField>(
      find.byKey(const ValueKey('account-name')),
    );
    expect(nameField.controller!.text, 'Original');
    expect(find.text('使用原请求确认结果'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('account-save')));
    await tester.pumpAndSettle();
    expect(fixture.sent, hasLength(2));
    expect(fixture.sent[1], fixture.sent[0]);
    expect(find.byKey(const ValueKey('account-save')), findsNothing);
  });
}

({ProviderContainer container, List<Map<String, dynamic>> sent})
creationFixture(List<int?> statuses, {bool malformedFirst = false}) {
  final sent = <Map<String, dynamic>>[];
  final client = ApiClient(
    serverConfigService: ServerConfigService(SecureStorageService()),
  );
  client.dio.options.baseUrl = 'https://ledger.example/api/v1';
  client.dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (options, handler) {
        if (options.method == 'POST') {
          sent.add(
            jsonDecode(jsonEncode(options.data)) as Map<String, dynamic>,
          );
          final status = statuses[sent.length - 1];
          if (status == null || status >= 400) {
            handler.reject(
              DioException(
                requestOptions: options,
                type: status == null
                    ? DioExceptionType.receiveTimeout
                    : DioExceptionType.badResponse,
                response: status == null
                    ? null
                    : Response(
                        requestOptions: options,
                        statusCode: status,
                        data: {
                          'code': status,
                          'message': 'rejected',
                          'data': null,
                        },
                      ),
              ),
            );
            return;
          }
        }
        handler.resolve(
          Response(
            requestOptions: options,
            statusCode: 200,
            data: {
              'code': 0,
              'data': options.method == 'POST'
                  ? (malformedFirst && sent.length == 1
                        ? <String, dynamic>{}
                        : {'id': 'saved-account'})
                  : {
                      'list': [],
                      'total_assets': 0,
                      'total_liabilities': 0,
                      'net_assets': 0,
                    },
            },
          ),
        );
      },
    ),
  );
  final container = ProviderContainer(
    overrides: [
      apiClientProvider.overrideWithValue(client),
      themeControllerProvider.overrideWith(() => _AccountTestTheme()),
    ],
  );
  return (container: container, sent: sent);
}

class _AccountTestTheme extends ThemeController {
  @override
  AppThemeSettings build() =>
      const AppThemeSettings(palette: AppThemePalette.teal);

  @override
  Future<void> load() async {}
}
