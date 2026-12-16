import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/auth/presentation/setup_api.dart';
import 'package:personal_ledger/features/auth/presentation/setup_wizard.dart';

class _Server {
  final writes = <RequestOptions>[];
  bool initialized = false;
  bool malformed = false;
  bool denied = false;
  int rechecks = 0;
  String path = 'demo.db';
  final reads = <RequestOptions>[];

  Future<void> pump(WidgetTester tester, {bool dark = false}) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final dio = Dio(BaseOptions(baseUrl: 'https://demo.invalid/api/v1'));
    addTearDown(dio.close);
    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (r, handler) {
          if (r.method == 'GET') {
            reads.add(r);
          } else {
            writes.add(r);
            if (denied) {
              handler.reject(
                DioException(
                  requestOptions: r,
                  response: Response(
                    requestOptions: r,
                    statusCode: 401,
                    data: 'private-error',
                  ),
                ),
              );
              return;
            }
          }
          handler.resolve(
            Response(
              requestOptions: r,
              statusCode: r.path == '/auth/init' ? 201 : 200,
              data: {
                'code': 0,
                'data': switch (r.path) {
                  '/setup/status' => {
                    'initialized': initialized,
                    if (!initialized && !malformed)
                      'database': {
                        'driver': 'sqlite',
                        'path': path,
                        'dsn_configured': false,
                        'max_open_conns': 1,
                        'max_idle_conns': 0,
                      },
                  },
                  '/setup/test-database' => {'ok': true},
                  '/setup/apply' => {'restart_required': true},
                  '/auth/init' => {'access_token': 'synthetic'},
                  _ => throw StateError('Unexpected endpoint'),
                },
              },
            ),
          );
        },
      ),
    );
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          setupApiProvider.overrideWith((ref, server) => SetupApi(dio)),
        ],
        child: MaterialApp(
          theme: dark ? ThemeData.dark() : ThemeData.light(),
          home: SetupWizard(
            server: 'https://demo.invalid',
            onExit: () {},
            recheck: () async {
              rechecks++;
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }
}

Future<void> tap(WidgetTester tester, String label) async {
  final target = find.text(label);
  await tester.ensureVisible(target);
  await tester.pumpAndSettle();
  await tester.tap(target);
  await tester.pumpAndSettle();
}

Future<void> enter(WidgetTester tester, String key, String value) async {
  final target = find.byKey(ValueKey('setup-$key'));
  await tester.ensureVisible(target);
  await tester.enterText(target, value);
  await tester.pumpAndSettle();
}

void main() {
  for (final driver in ['mysql', 'postgres', 'dsn']) {
    testWidgets('$driver 仅发送当前配置，测试和保存均携带令牌', (tester) async {
      final server = _Server();
      await server.pump(tester);
      await tap(tester, '更改数据库');
      await enter(tester, 'token', 'demo');
      await tap(tester, 'SQLite');
      final choice = find
          .text(driver == 'mysql' ? 'MySQL / MariaDB' : 'PostgreSQL')
          .last;
      await tester.tap(choice);
      await tester.pumpAndSettle();
      await enter(tester, 'database', 'demo');
      await enter(tester, 'username', 'tester');
      await enter(tester, 'dbSecret', 'synthetic');
      if (driver == 'dsn') {
        await tap(tester, '使用 DSN');
        await enter(tester, 'dsn', 'postgres://demo.invalid/demo');
      }
      await tap(tester, '测试并保存');
      await tap(tester, '确认保存');
      expect(server.writes.length, 2);
      for (final request in server.writes) {
        expect(request.headers['X-Setup-Token'], 'demo');
        expect(request.data, {
          'driver': driver == 'mysql' ? 'mysql' : 'postgres',
          'max_open_conns': 1,
          'max_idle_conns': 0,
          if (driver == 'dsn')
            'dsn': 'postgres://demo.invalid/demo'
          else ...{
            'host': '127.0.0.1',
            'port': driver == 'mysql' ? 3306 : 5432,
            'username': 'tester',
            'database': 'demo',
            'password': 'synthetic',
            'timezone': '',
            if (driver == 'postgres') 'ssl_mode': 'disable',
          },
        });
      }
    });
  }
  testWidgets('窄屏暗色，校验字符和字节、取消、令牌重试与完成后重查', (tester) async {
    final server = _Server();
    await server.pump(tester, dark: true);
    await tap(tester, '继续使用当前配置');
    await enter(tester, 'token', ' demo-token ');
    await enter(tester, 'access', '😀' * 7);
    await tap(tester, '初始化账本');
    expect(find.text('访问密码至少 8 个字符'), findsOneWidget);
    await enter(tester, 'access', '😀' * 19);
    await tap(tester, '初始化账本');
    expect(find.textContaining('72'), findsOneWidget);
    const secret = ' demo-123 ';
    await enter(tester, 'access', secret);
    await tap(tester, '初始化账本');
    expect(find.text('两次输入的密码不一致'), findsOneWidget);
    await enter(tester, 'confirm', secret);
    await tap(tester, '初始化账本');
    await tap(tester, '取消');
    expect(server.writes, isEmpty);
    server.denied = true;
    await tap(tester, '初始化账本');
    await tap(tester, '确认初始化');
    expect(find.textContaining('请核对部署'), findsOneWidget);
    expect(find.textContaining('private-error'), findsNothing);
    server.denied = false;
    await tap(tester, '重试');
    await tap(tester, '确认初始化');
    expect(server.writes.length, 2);
    expect(server.writes.last.path, '/auth/init');
    expect(server.writes.last.data, {'password': secret});
    expect(server.writes.last.headers['X-Setup-Token'], 'demo-token');
    expect(
      server.reads.every((r) => !r.headers.containsKey('X-Setup-Token')),
      isTrue,
    );
    expect(find.byType(TextField), findsNothing);
    await tap(tester, '重新检查账本');
    expect(server.rechecks, 1);
  });

  testWidgets('状态异常仅允许重试，确认时已有管理员则停止', (tester) async {
    final server = _Server()..malformed = true;
    await server.pump(tester);
    expect(find.byType(TextField), findsNothing);
    server.malformed = false;
    await tap(tester, '重试');
    await tap(tester, '继续使用当前配置');
    for (final key in ['access', 'confirm']) {
      await enter(tester, key, 'demo-1234');
    }
    await tap(tester, '初始化账本');
    server.initialized = true;
    await tap(tester, '确认初始化');
    expect(server.writes, isEmpty);
    expect(find.text('账本已初始化'), findsOneWidget);
  });

  testWidgets('更换 SQLite 时先测后存，重启检查不通过不能设密码', (tester) async {
    final server = _Server();
    await server.pump(tester);
    await tap(tester, '更改数据库');
    await enter(tester, 'path', 'next.db');
    await tap(tester, '测试并保存');
    await tap(tester, '确认保存');
    expect(server.writes.map((r) => r.path), [
      '/setup/test-database',
      '/setup/apply',
    ]);
    expect(server.writes.first.data, server.writes.last.data);
    expect(server.writes.last.headers.containsKey('X-Setup-Token'), isFalse);
    await tap(tester, '已重启，重新检查');
    expect(find.textContaining('配置尚未生效'), findsOneWidget);
    server.path = 'next.db';
    await tap(tester, '已重启，重新检查');
    expect(find.text('继续使用当前配置'), findsOneWidget);
  });
}
