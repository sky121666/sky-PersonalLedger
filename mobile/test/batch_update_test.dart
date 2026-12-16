import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/core/storage/secure_storage_service.dart';
import 'package:personal_ledger/features/transactions/data/batch_update_repository.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';
import 'package:personal_ledger/features/transactions/presentation/transaction_details_page.dart';

class _Adapter implements HttpClientAdapter {
  bool malformed = false;
  final bodies = <dynamic>[];
  final rows = [
    for (final id in ['a', 'b'])
      {
        'id': id,
        'type': 'expense',
        'account_id': 'cash',
        'source': 'manual',
        'amount': 12.34,
        'remark': '午餐$id',
        'transaction_date': '2026-01-02T12:00:00',
        'tags': '["旧"]',
      },
  ];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final path = options.path;
    Object data;
    var conflict = false;
    if (options.method == 'POST') {
      expect(path, '/transactions/batch-update');
      bodies.add(
        jsonDecode(
          utf8.decode(await requestStream!.expand((bytes) => bytes).toList()),
        ),
      );
      conflict = !malformed && bodies.length == 1;
      data = malformed ? {} : {'updated': 1};
    } else if (path == '/transactions') {
      data = {'list': rows, 'page': 1, 'total': 2, 'page_size': 20};
    } else if (path.startsWith('/transactions/')) {
      final id = path.split('/').last;
      data = {
        ...rows.firstWhere((row) => row['id'] == id),
        'edit_version': '$id-${bodies.length}',
      };
    } else if (path == '/categories') {
      data = {
        'list': [
          {'id': 'in', 'type': 'income', 'name': '工资'},
          {'id': 'out', 'type': 'expense', 'name': '外卖'},
        ],
      };
    } else if (path == '/accounts') {
      data = {
        'list': [
          {'id': 'new', 'name': '新账户'},
          {'id': 'old', 'name': '归档', 'is_archived': true},
        ],
      };
    } else if (path == '/tags') {
      data = [
        {'id': 't', 'name': '家庭'},
      ];
    } else {
      throw StateError(path);
    }
    return ResponseBody.fromString(
      jsonEncode({'code': conflict ? 40914 : 0, 'data': data}),
      conflict ? 409 : 200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  test('只接受普通收支', () {
    final row = _Adapter().rows.first;
    expect(batchEditable(TransactionItem.fromJson(row)), isTrue);
    for (final patch in [
      {'type': 'transfer'},
      {'source': 'system'},
      {'source': 'recurring'},
      {'debt_operation_id': 'x'},
      {'principal_amount': 1},
      {'lending_id': 'x'},
    ]) {
      expect(
        batchEditable(TransactionItem.fromJson({...row, ...patch})),
        isFalse,
      );
    }
  });
  test('缺少实际笔数不报成功，分类与账户独立发包', () async {
    final adapter = _Adapter()..malformed = true;
    final client = ApiClient(
      serverConfigService: ServerConfigService(SecureStorageService()),
      dio: Dio()..httpClientAdapter = adapter,
    );
    client.dio.options.baseUrl = 'https://ledger.invalid';
    final repo = BatchUpdateRepository(client, TransactionRepository(client));
    final rows = await repo.read(['a'], () => true);
    await expectLater(
      repo.submit(rows, BatchField.category, ['out']),
      throwsFormatException,
    );
    adapter.malformed = false;
    expect(await repo.submit(rows, BatchField.account, ['new']), 1);
    expect(adapter.bodies, [
      for (final field in [
        {'category_id': 'out'},
        {'account_id': 'new'},
      ])
        {
          'items': [
            {'id': 'a', 'expected_revision': 'a-0'},
          ],
          ...field,
        },
    ]);
  });

  testWidgets('切换账本后关闭旧确认并清除选择', (tester) async {
    final adapter = _Adapter();
    final client = ApiClient(
      serverConfigService: ServerConfigService(SecureStorageService()),
      dio: Dio()..httpClientAdapter = adapter,
    );
    client.dio.options.baseUrl = 'https://ledger.invalid';
    await tester.pumpWidget(
      ProviderScope(
        overrides: [apiClientProvider.overrideWithValue(client)],
        child: MaterialApp(
          theme: AppTheme.darkTheme(),
          home: const TransactionDetailsPage(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.longPress(find.text('午餐a'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('批量修改'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('外卖'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('核对修改'));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(FilledButton, '确认修改'), findsOneWidget);
    ProviderScope.containerOf(
      tester.element(find.byType(TransactionDetailsPage)),
      listen: false,
    ).read(ledgerDataRevisionProvider.notifier).bump();
    await tester.pumpAndSettle();
    expect(find.text('确认修改'), findsNothing);
    expect(find.byTooltip('批量修改'), findsNothing);
    expect(adapter.bodies, isEmpty);
    expect(tester.takeException(), isNull);
  });

  testWidgets('窄屏大字批量替换标签，冲突后刷新并用新版本提交', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final adapter = _Adapter();
    final client = ApiClient(
      serverConfigService: ServerConfigService(SecureStorageService()),
      dio: Dio()..httpClientAdapter = adapter,
    );
    client.dio.options.baseUrl = 'https://ledger.invalid';
    await tester.pumpWidget(
      ProviderScope(
        overrides: [apiClientProvider.overrideWithValue(client)],
        child: MaterialApp(
          theme: AppTheme.darkTheme(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: const TextScaler.linear(2)),
            child: child!,
          ),
          home: const TransactionDetailsPage(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    Future<void> tap(Finder finder) async {
      await tester.ensureVisible(finder);
      await tester.pumpAndSettle();
      await tester.tap(finder);
      await tester.pumpAndSettle();
    }

    await tester.longPress(find.text('午餐a'));
    await tester.pumpAndSettle();
    await tap(find.byTooltip('全选当前页'));
    await tap(find.byTooltip('批量修改'));
    expect(find.text('工资'), findsNothing);
    expect(find.text('外卖'), findsOneWidget);
    await tap(find.text('账户'));
    expect(find.text('归档'), findsNothing);
    expect(find.text('新账户'), findsOneWidget);
    await tap(find.text('替换标签'));
    await tap(find.text('家庭'));
    await tap(find.text('核对修改'));
    expect(adapter.bodies, isEmpty);
    expect(find.textContaining('预计修改 2 笔'), findsOneWidget);
    await tap(find.widgetWithText(FilledButton, '确认修改'));
    expect(find.textContaining('整批未修改'), findsOneWidget);
    await tap(find.text('刷新并重新核对'));
    await tap(find.text('清空所有原标签'));
    await tap(find.text('核对修改'));
    expect(adapter.bodies, hasLength(1));
    await tap(find.widgetWithText(FilledButton, '确认修改'));
    expect(adapter.bodies, [
      for (var i = 0; i < 2; i++)
        {
          'items': [
            for (final id in ['a', 'b'])
              {'id': id, 'expected_revision': '$id-$i'},
          ],
          'tags': i == 0 ? ['家庭'] : [],
        },
    ]);
    expect(find.text('已修改 1 笔'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
