import 'fixture_file.dart';

import 'dart:async';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/data_management/data/data_management_repository.dart';
import 'package:personal_ledger/features/data_management/presentation/bill_import.dart';
import 'package:personal_ledger/features/data_management/presentation/data_management_page.dart';

class _Client implements ApiClient {
  final uploads = <FormData>[];
  Completer<void>? release;
  bool failOnce = false;
  int writes = 0;

  @override
  Future<T?> get<T>(
    String path, {
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    if (path != '/accounts') return null;
    expect(queryParameters?['include_archived'], false);
    return fromJsonT!({
      'list': [
        {'id': 'target', 'name': '日常', 'is_archived': false},
        {'id': 'old', 'name': '已归档', 'is_archived': true},
      ],
    });
  }

  @override
  Future<T?> postMultipart<T>(
    String path, {
    required FormData data,
    Map<String, dynamic>? queryParameters,
    void Function(int, int)? onSendProgress,
    T Function(Object?)? fromJsonT,
  }) async {
    expect(path, '/imports/transactions/preview');
    uploads.add(data);
    await release?.future;
    if (failOnce) {
      failOnce = false;
      throw const FormatException('账单格式错误');
    }
    final file = data.files.single.value.filename!;
    return fromJsonT!({
      'id': 'batch',
      'filename': file,
      'status': 'previewed',
      'format': data.fields.isEmpty
          ? 'json'
          : file.endsWith('.xlsx')
          ? 'wechat'
          : 'alipay',
      'total_rows': 2,
      'valid_rows': 2,
      'invalid_rows': 0,
      'duplicate_rows': 1,
      'rows': [
        {
          'row': 5,
          'type': 'expense',
          'account': '日常',
          'valid': true,
          'amount': 1.23,
          'warnings': ['疑似重复，请核对', '已跳过退款记录 1 笔'],
        },
        {
          'row': 6,
          'type': 'expense',
          'account': '日常',
          'valid': true,
          'amount': 2,
          'duplicate': true,
        },
      ],
    });
  }

  @override
  dynamic noSuchMethod(Invocation invocation) {
    writes++;
    throw StateError('unexpected request');
  }
}

PlatformFile _file(String name) =>
    FixtureFile(name: name, size: 3, bytes: Uint8List.fromList([1, 2, 3]));

Future<void> _tap(WidgetTester tester, String label) async {
  await tester.ensureVisible(find.text(label));
  await tester.tap(find.text(label));
  await tester.pumpAndSettle();
}

Future<void> _open(WidgetTester tester, _Client client) async {
  tester.view.physicalSize = const Size(390, 1250);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        ledgerApiClientProvider.overrideWithValue(client),
        transactionFilePickerProvider.overrideWithValue(
          (bill) async => _file(bill ? 'bill.xlsx' : 'standard.json'),
        ),
      ],
      child: const MaterialApp(home: DataManagementPage()),
    ),
  );
  await tester.pumpAndSettle();
  await _tap(tester, '导入交易');
  await _tap(tester, '微信支付 / 支付宝账单');
  expect(find.text('已归档'), findsNothing);
  expect(client.uploads, isEmpty);
}

void main() {
  test('支付宝 CSV 附带目标账户，标准文件不附加账户', () async {
    final client = _Client();
    final container = ProviderContainer(
      overrides: [ledgerApiClientProvider.overrideWithValue(client)],
    );
    addTearDown(container.dispose);
    final upload = container.read(billPreviewProvider);
    await expectLater(upload(_file('a.csv'), ' '), throwsFormatException);
    await expectLater(upload(_file('a.json'), 'target'), throwsFormatException);
    expect(client.uploads, isEmpty);
    expect((await upload(_file('a.csv'), 'target')).channel, '支付宝');
    expect(client.uploads.single.fields.single.value, 'target');
    await container
        .read(dataManagementRepositoryProvider)
        .previewTransactionImport(_file('a.json'));
    expect(client.uploads.last.fields, isEmpty);
  });

  testWidgets('微信账单失败后可重选，明细和提示可核对，未确认不提交', (tester) async {
    final client = _Client()..failOnce = true;
    await _open(tester, client);
    await _tap(tester, '日常');
    expect(find.textContaining('账单格式错误'), findsWidgets);
    await _tap(tester, '微信支付 / 支付宝账单');
    await _tap(tester, '日常');
    expect(client.uploads.length, 2);
    expect(client.uploads.last.fields.single.key, 'account_id');
    expect(client.uploads.last.fields.single.value, 'target');
    expect(client.uploads.last.files.single.value.filename, 'bill.xlsx');
    expect(find.text('微信支付 · 目标账户 日常'), findsOneWidget);
    expect(find.textContaining('疑似重复'), findsOneWidget);
    expect(find.textContaining('已跳过退款'), findsOneWidget);
    expect(find.textContaining('重复，跳过'), findsOneWidget);
    await _tap(tester, '预览明细（2）');
    expect(find.textContaining('¥1.23'), findsOneWidget);
    await _tap(tester, '导入 1 条');
    expect(find.text('确认导入'), findsOneWidget);
    expect(client.writes, 0);
  });

  testWidgets('切换账本后丢弃迟到的预览', (tester) async {
    final client = _Client()..release = Completer<void>();
    await _open(tester, client);
    await tester.tap(find.text('日常'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(client.uploads.length, 1);
    final container = ProviderScope.containerOf(
      tester.element(find.byType(DataManagementPage)),
    );
    container.read(ledgerSessionRevisionProvider.notifier).bump();
    client.release!.complete();
    await tester.pumpAndSettle();
    expect(find.textContaining('bill.xlsx'), findsNothing);
    expect(client.writes, 0);
  });
}
