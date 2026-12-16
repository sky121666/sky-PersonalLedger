import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/auth_interceptor.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/core/storage/secure_storage_service.dart';
import 'package:personal_ledger/features/auth/application/auth_controller.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';
import 'package:personal_ledger/features/family/data/report_pass.dart';
import 'package:personal_ledger/features/family/presentation/report_pass_sheet.dart';

const _url = 'https://ledger.example';
final _pass = 'A' * 43;
const _report = {
  'name': '合成成员',
  'month': '2026-05',
  'expense_total': 0.30,
  'count': 2,
  'categories': [
    {'name': '餐饮', 'amount': 0.1, 'count': 1},
    {'name': '出行', 'amount': 0.2, 'count': 1},
  ],
};

class _Auth extends AuthController {
  _Auth(this.owner);
  final bool owner;
  @override
  AuthState build() => AuthState(
    stage: owner ? AuthStage.authenticated : AuthStage.loginRequired,
    serverUrl: _url,
  );
}

class _Adapter implements HttpClientAdapter {
  final requests = <RequestOptions>[];
  Completer<void>? gate;
  int status = 200;
  Object result = _report;
  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    await gate?.future;
    return ResponseBody.fromString(
      jsonEncode({'code': 0, 'data': result}),
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

class _Storage extends SecureStorageService {
  @override
  Future<String?> readAccessToken() async => 'synthetic-owner';

  @override
  Future<void> clearTokens() async => fail('unexpected session change');
}

void main() {
  late _Adapter adapter;
  late ApiClient api;
  setUp(() {
    adapter = _Adapter();
    api = ApiClient(
      serverConfigService: ServerConfigService(_Storage()),
      dio: Dio()..httpClientAdapter = adapter,
    );
    api.useAuthInterceptor(
      AuthInterceptor(
        dio: api.dio,
        secureStorage: _Storage(),
        session: api.session,
      ),
    );
    api.dio.options.baseUrl = ServerConfig(baseUrl: _url).apiBaseUrl;
  });

  test('严格回环和单月汇总', () {
    for (final url in [
      _url,
      'http://localhost:4000',
      'http://127.0.0.1',
      'http://[::1]',
    ]) {
      expect(canShareReport(url), isTrue, reason: url);
    }
    for (final url in [
      'http://127.0.0.1.evil',
      'http://127.0.0.2',
      'http://127.1',
      'http://192.168.0.1',
      'http://localhost@other',
      'https://a?b',
      'https://a#b',
      'http://localhost.',
    ]) {
      expect(canShareReport(url), isFalse, reason: url);
    }
    expect(SharedReport.parse(_report).cents, 30);
    for (final change in <Map<String, Object>>[
      {'month': '2026-13'},
      {'expense_total': 0.301},
      {'count': 2.0},
      {'count': 3},
      {'transactions': []},
      {
        'categories': [
          {'name': '餐饮', 'amount': 0.3, 'count': 2, 'notes': 'extra'},
        ],
      },
    ]) {
      expect(
        () => SharedReport.parse({..._report, ...change}),
        throwsFormatException,
      );
    }
  });

  test('拒绝错误身份、异常成功状态、额外字段及会话切换', () async {
    final guest = ReportPassClient(api, owner: false);
    final owner = ReportPassClient(api, owner: true);
    await expectLater(guest.issue('one', '2026-05'), throwsFormatException);
    await expectLater(owner.redeem(_pass), throwsFormatException);
    await expectLater(owner.revoke('../two'), throwsFormatException);
    await expectLater(guest.redeem('x' * 43), throwsFormatException);
    expect(adapter.requests, isEmpty);
    adapter.status = 201;
    await expectLater(guest.redeem(_pass), throwsFormatException);
    adapter.status = 200;
    adapter.result = {'revoked': false};
    await expectLater(owner.revoke('one'), throwsFormatException);
    adapter.result = {'revoked': true, 'extra': true};
    await expectLater(owner.revoke('one'), throwsFormatException);
    api.session.invalidate();
    await expectLater(guest.redeem(_pass), throwsFormatException);
    expect(adapter.requests, hasLength(3));
  });

  Future<ProviderContainer> open(
    WidgetTester tester, {
    bool owner = false,
  }) async {
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.binding.setSurfaceSize(const Size(320, 568));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(api),
          authControllerProvider.overrideWith(() => _Auth(owner)),
        ],
        child: MaterialApp(
          theme: ThemeData.dark(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: const TextScaler.linear(1.6)),
            child: child!,
          ),
          home: Scaffold(
            body: owner
                ? const ReportPassButton(
                    member: FamilyMember(
                      id: 'one',
                      name: '合成成员',
                      relationship: '家人',
                      color: '',
                      isDefault: false,
                      isEnabled: true,
                    ),
                    month: '2026-05',
                  )
                : const ReportPassButton(),
          ),
        ),
      ),
    );
    final container = ProviderScope.containerOf(
      tester.element(find.byType(ReportPassButton)),
    );
    await tester.tap(find.byType(ReportPassButton));
    await tester.pumpAndSettle();
    expect(adapter.requests, isEmpty);
    return container;
  }

  Future<void> tap(WidgetTester tester, String label) async {
    await tester.ensureVisible(find.text(label));
    await tester.tap(find.text(label));
    await tester.pumpAndSettle();
  }

  testWidgets('可独立作废，确认后才发码，退出清空', (tester) async {
    await open(tester, owner: true);
    adapter.result = {'revoked': true};
    await tap(tester, '作废该成员授权');
    expect(adapter.requests.single.method, 'DELETE');
    expect(adapter.requests.single.data, isNull);
    adapter.result = {
      'pass': _pass,
      'expires_at': DateTime.now()
          .toUtc()
          .add(const Duration(minutes: 9))
          .toIso8601String(),
    };
    await tap(tester, '确认生成授权码');
    final request = adapter.requests.last;
    expect(request.path, '/family/members/one/report-pass');
    expect(request.data, {'month': '2026-05'});
    expect(request.headers['Authorization'], 'Bearer synthetic-owner');
    expect(request.extra[AuthInterceptor.skipAuthExtraKey], false);
    expect(request.extra[AuthInterceptor.retriedExtraKey], true);
    expect(find.text(_pass), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text(_pass), findsNothing);
  });

  testWidgets('键盘提交一次，未登录无凭据，后台清空结果', (tester) async {
    final container = await open(tester);
    tester.view.viewInsets = const FakeViewPadding(bottom: 690);
    addTearDown(tester.view.resetViewInsets);
    await tester.pump();
    expect(tester.widget<TextField>(find.byType(TextField)).obscureText, true);
    await tester.enterText(find.byType(TextField), _pass);
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    final request = adapter.requests.single;
    expect(request.path, '/family/shared-report');
    expect(request.data, {'pass': _pass});
    expect(request.extra[AuthInterceptor.skipAuthExtraKey], true);
    expect(request.followRedirects, false);
    expect(request.headers.containsKey('Authorization'), false);
    expect(find.textContaining('¥0.30'), findsOneWidget);
    expect(
      container.read(authControllerProvider).stage,
      AuthStage.loginRequired,
    );
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pumpAndSettle();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(find.textContaining('¥0.30'), findsNothing);
    expect(find.byType(TextField), findsNothing);
  });

  testWidgets('发码到期后清空，不自动续发', (tester) async {
    await open(tester, owner: true);
    adapter.result = {
      'pass': _pass,
      'expires_at': DateTime.now()
          .toUtc()
          .add(const Duration(minutes: 1))
          .toIso8601String(),
    };
    await tap(tester, '确认生成授权码');
    expect(find.text(_pass), findsOneWidget);
    await tester.pump(const Duration(minutes: 2));
    expect(find.text(_pass), findsNothing);
    expect(find.text('授权码已过期'), findsOneWidget);
    expect(adapter.requests, hasLength(1));
  });

  testWidgets('核对失败不泄露响应，不重发，不改变登录态', (tester) async {
    final container = await open(tester);
    for (final status in [400, 404, 401, 500]) {
      adapter.status = status;
      await tester.enterText(find.byType(TextField), _pass);
      await tap(tester, '查看一次');
      expect(find.text('请核对授权码或联系分享人'), findsOneWidget);
      expect(find.textContaining('合成成员'), findsNothing);
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        isEmpty,
      );
    }
    expect(adapter.requests, hasLength(4));
    expect(
      container.read(authControllerProvider).stage,
      AuthStage.loginRequired,
    );
  });

  for (final switchLedger in [false, true]) {
    testWidgets('连点与迟到响应隔离 switch=$switchLedger', (tester) async {
      final container = await open(tester);
      adapter.gate = Completer<void>();
      await tester.enterText(find.byType(TextField), _pass);
      final button = find.text('查看一次');
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.tap(button);
      await tester.pump(const Duration(milliseconds: 100));
      expect(adapter.requests, hasLength(1));
      if (switchLedger) {
        api.session.invalidate();
        container.read(ledgerSessionRevisionProvider.notifier).bump();
      } else {
        await tester.tap(find.byType(CloseButton));
      }
      await tester.pumpAndSettle();
      expect(adapter.requests.single.cancelToken!.isCancelled, true);
      adapter.gate!.complete();
      await tester.pumpAndSettle();
      expect(find.textContaining('¥0.30'), findsNothing);
      expect(find.byType(TextField), findsNothing);
    });
  }
}
