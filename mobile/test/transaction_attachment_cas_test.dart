import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/attachments/data/attachment_models.dart';
import 'package:personal_ledger/features/attachments/data/attachment_picker_service.dart';
import 'package:personal_ledger/features/attachments/data/attachment_repository.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';
import 'package:personal_ledger/features/transactions/presentation/quick_transaction_page.dart';

void main() {
  testWidgets('编辑开始读取权威详情并固定草稿版本，保存前不刷新版本', (tester) async {
    final api = _MemoryApi();
    final stale = TransactionItem.fromJson({
      ...api.transaction,
      'amount': 1,
      'edit_version': 'stale',
    });
    await _open(tester, api, editing: stale);
    expect(api.methods, ['GET']);
    expect(_amount(tester).controller!.text, '45.00');
    api.transaction['edit_version'] = 'other-writer';
    await _save(tester);
    expect(api.methods, ['GET', 'PUT']);
    expect(api.writes.single['expected_revision'], 'r1');
    expect(api.transaction['amount'], 45);
    expect(find.textContaining('交易已被其他操作修改'), findsWidgets);
  });

  testWidgets('小屏底部保存冲突仍有可访问的重新读取操作', (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      final api = _MemoryApi();
      await _open(
        tester,
        api,
        editing: TransactionItem.fromJson(api.transaction),
        size: const Size(390, 844),
      );
      api.transaction['edit_version'] = 'r-other';
      await _save(tester);
      final action = find.widgetWithText(TextButton, '重新读取');
      expect(action.hitTestable(), findsOneWidget);
      expect(tester.getSemantics(action).label, contains('重新读取'));
      expect(tester.getSize(action).height, greaterThanOrEqualTo(44));
      await tester.tap(action);
      await tester.pumpAndSettle();
      expect(find.text('最新交易'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('保留草稿'));
      await tester.pumpAndSettle();
      expect(api.writes, hasLength(1));
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('PATCH 已提交但响应丢失，锁住草稿并用原请求重试后 GET 确认', (tester) async {
    final api = _MemoryApi()..losePatchResponse = true;
    await _open(
      tester,
      api,
      editing: TransactionItem.fromJson(api.transaction),
    );
    await _replaceAttachment(tester);
    await _save(tester);
    expect(api.methods, ['GET', 'PUT', 'PATCH']);
    expect(api.attachments.deletes, isEmpty);
    expect(
      tester
          .widget<TextField>(
            find.descendant(
              of: find.byKey(const ValueKey('transaction-amount')),
              matching: find.byType(TextField),
            ),
          )
          .readOnly,
      isTrue,
    );
    final target = Map<String, dynamic>.from(api.writes.last);
    expect(target['expected_revision'], 'r2');
    await _save(tester);
    expect(api.methods, ['GET', 'PUT', 'PATCH', 'PATCH', 'GET']);
    expect(api.writes.last, target);
    expect(api.attachments.uploads, ['new.pdf']);
    expect(api.attachments.deletes, ['transactions/tx-1/old.pdf']);
    expect(find.byType(QuickTransactionPage), findsNothing);
  });

  testWidgets('未知响应后他人改动核心，即使附件相同也冲突；重新读取不自动覆盖草稿', (tester) async {
    final api = _MemoryApi()..losePatchResponse = true;
    await _open(
      tester,
      api,
      editing: TransactionItem.fromJson(api.transaction),
    );
    await _replaceAttachment(tester);
    await _save(tester);
    final originalRequest = Map<String, dynamic>.from(api.writes.last);
    api.transaction.addAll({
      'amount': 99,
      'remark': '他人备注',
      'edit_version': 'r-other',
    });
    await _save(tester);
    expect(api.writes.last, originalRequest);
    expect(api.attachments.uploads, ['new.pdf']);
    expect(api.attachments.deletes, isEmpty);
    expect(_amount(tester).controller!.text, '45.00');
    expect(find.text('new.pdf'), findsWidgets);
    expect(
      tester
          .widget<FilledButton>(find.byKey(const ValueKey('transaction-save')))
          .onPressed,
      isNull,
    );
    final reload = find.text('重新读取交易');
    await tester.ensureVisible(reload);
    await tester.tap(reload);
    await tester.pumpAndSettle();
    expect(find.textContaining('他人备注'), findsWidgets);
    await tester.tap(find.text('保留草稿'));
    await tester.pumpAndSettle();
    expect(_amount(tester).controller!.text, '45.00');
    expect(api.methods, ['GET', 'PUT', 'PATCH', 'PATCH', 'GET', 'GET']);
    expect(api.transaction['amount'], 99);
    expect(api.attachments.deletes, isEmpty);
  });

  testWidgets('请求未提交就断网，重试原 revision 和目标，不额外 GET 或上传', (tester) async {
    final api = _MemoryApi()
      ..losePatchResponse = true
      ..commitLostPatch = false;
    await _open(
      tester,
      api,
      editing: TransactionItem.fromJson(api.transaction),
    );
    await _replaceAttachment(tester);
    await _save(tester);
    final target = Map<String, dynamic>.from(api.writes.last);
    expect(api.attachments.deletes, isEmpty);
    await _save(tester);
    expect(api.methods, ['GET', 'PUT', 'PATCH', 'PATCH']);
    expect(api.writes.last, target);
    expect(api.attachments.uploads, ['new.pdf']);
    expect(find.byType(QuickTransactionPage), findsNothing);
  });

  for (final mutation in [
    {'images': '["transactions/tx-1/other.pdf"]'},
    {'principal_amount': 10},
  ]) {
    testWidgets('响应未知后并发修改 ${mutation.keys.single} 必须保留附件并停止写入', (
      tester,
    ) async {
      final api = _MemoryApi()..losePatchResponse = true;
      await _open(
        tester,
        api,
        editing: TransactionItem.fromJson(api.transaction),
      );
      await _replaceAttachment(tester);
      await _save(tester);
      api.transaction.addAll({...mutation, 'edit_version': 'r-other'});
      await _save(tester);
      expect(find.textContaining('交易已被其他操作修改'), findsWidgets);
      expect(api.methods, ['GET', 'PUT', 'PATCH', 'PATCH', 'GET']);
      expect(api.writes.last, api.writes[1]);
      expect(api.attachments.deletes, isEmpty);
      expect(api.attachments.uploads, ['new.pdf']);
      expect(find.text('new.pdf'), findsWidgets);
      expect(
        tester
            .widget<FilledButton>(
              find.byKey(const ValueKey('transaction-save')),
            )
            .onPressed,
        isNull,
      );
    });
  }

  testWidgets('核对 GET 失败后仍保留原请求，再次确认不重新 PUT', (tester) async {
    final api = _MemoryApi()..losePatchResponse = true;
    await _open(
      tester,
      api,
      editing: TransactionItem.fromJson(api.transaction),
    );
    await _replaceAttachment(tester);
    await _save(tester);
    api.failGet = true;
    await _save(tester);
    expect(api.attachments.deletes, isEmpty);
    expect(find.text('重试附件'), findsOneWidget);
    api.failGet = false;
    await _save(tester);
    expect(api.methods, [
      'GET',
      'PUT',
      'PATCH',
      'PATCH',
      'GET',
      'PATCH',
      'GET',
    ]);
    expect(
      api.writes.skip(1).every((body) => body['expected_revision'] == 'r2'),
      isTrue,
    );
    expect(api.attachments.uploads, ['new.pdf']);
    expect(find.byType(QuickTransactionPage), findsNothing);
  });

  testWidgets('部分上传加未知响应，先确认原目标，再只重传失败文件并采用返回版本', (tester) async {
    final api = _MemoryApi()..losePatchResponse = true;
    api.pickerFiles.add(
      const PendingAttachmentFile(path: '/memory/b.pdf', name: 'b.pdf'),
    );
    api.attachments.failOnce.add('b.pdf');
    await _open(
      tester,
      api,
      editing: TransactionItem.fromJson(api.transaction),
    );
    await _replaceAttachment(tester);
    await _save(tester);
    expect(api.attachments.deletes, isEmpty);
    await _save(tester);
    expect(api.methods, ['GET', 'PUT', 'PATCH', 'PATCH', 'GET', 'PATCH']);
    expect(api.writes.skip(1).map((body) => body['expected_revision']), [
      'r2',
      'r2',
      'r3',
    ]);
    expect(api.writes[1], api.writes[2]);
    expect(api.attachments.uploads, ['new.pdf', 'b.pdf', 'b.pdf']);
    expect(decodeAttachmentPaths(api.transaction['images'] as String), [
      'transactions/tx-1/new.pdf',
      'transactions/tx-1/b.pdf',
    ]);
    expect(find.byType(QuickTransactionPage), findsNothing);
  });

  for (final code in [40914, 42801, 40401]) {
    testWidgets('首次 PATCH 返回 $code 不获取新版覆盖，保留上传成果且停止保存', (tester) async {
      final api = _MemoryApi()..rejectPatchCode = code;
      await _open(
        tester,
        api,
        editing: TransactionItem.fromJson(api.transaction),
      );
      await _replaceAttachment(tester);
      await _save(tester);
      expect(api.methods, ['GET', 'PUT', 'PATCH']);
      expect(api.attachments.deletes, isEmpty);
      expect(api.attachments.uploads, ['new.pdf']);
      expect(find.text('new.pdf'), findsWidgets);
      expect(
        tester
            .widget<FilledButton>(
              find.byKey(const ValueKey('transaction-save')),
            )
            .onPressed,
        isNull,
      );
      expect(find.text('重新读取交易'), findsOneWidget);
    });
  }

  testWidgets('初始详情缺版本不能用列表草稿保存，显式重读成功后才开放编辑', (tester) async {
    final api = _MemoryApi();
    final stale = TransactionItem.fromJson(api.transaction);
    api.transaction['edit_version'] = '';
    await _open(tester, api, editing: stale);
    expect(
      tester
          .widget<FilledButton>(find.byKey(const ValueKey('transaction-save')))
          .onPressed,
      isNull,
    );
    expect(api.writes, isEmpty);
    api.transaction['edit_version'] = 'r1';
    await tester.tap(find.text('重新读取交易'));
    await tester.pumpAndSettle();
    expect(_amount(tester).controller!.text, '45.00');
    await _save(tester);
    expect(api.writes.single['expected_revision'], 'r1');
  });

  testWidgets('用户显式放弃旧草稿后完整采用最新详情，不自动合并旧上传', (tester) async {
    final api = _MemoryApi()..losePatchResponse = true;
    await _open(
      tester,
      api,
      editing: TransactionItem.fromJson(api.transaction),
    );
    await _replaceAttachment(tester);
    await _save(tester);
    api.transaction.addAll({
      'amount': 99,
      'images': '["transactions/tx-1/other.pdf"]',
      'edit_version': 'r-other',
    });
    await _save(tester);
    await tester.ensureVisible(find.text('重新读取交易'));
    await tester.tap(find.text('重新读取交易'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('放弃草稿并重新编辑'));
    await tester.pumpAndSettle();
    expect(_amount(tester).controller!.text, '99.00');
    expect(find.text('new.pdf'), findsNothing);
    expect(find.text('other.pdf'), findsOneWidget);
    expect(api.writes, hasLength(3));
    expect(api.attachments.deletes, isEmpty);
    await _save(tester);
    expect(api.writes.last['expected_revision'], 'r-other');
    expect(api.writes.last['amount'], 99);
    expect(api.writes.last['images'], '["transactions/tx-1/other.pdf"]');
    expect(api.attachments.uploads, ['new.pdf']);
    expect(api.attachments.deletes, isEmpty);
  });

  testWidgets('新建直接采用创建响应版本，附件 PATCH 前不多取详情', (tester) async {
    final api = _MemoryApi();
    await _open(tester, api);
    await tester.enterText(
      find.byKey(const ValueKey('transaction-amount')),
      '45',
    );
    await tester.tap(
      find.widgetWithText(DropdownButtonFormField<String>, '分类'),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('餐饮').last);
    await tester.pumpAndSettle();
    await _replaceAttachment(tester, removeOld: false);
    await _save(tester);
    expect(api.methods, ['POST', 'PATCH']);
    expect(api.writes.first.containsKey('expected_revision'), isFalse);
    expect(api.writes.last['expected_revision'], 'r2');
    expect(api.attachments.uploads, ['new.pdf']);
  });
}

Future<void> _replaceAttachment(
  WidgetTester tester, {
  bool removeOld = true,
}) async {
  await tester.tap(find.byTooltip('更多选项'));
  await tester.pumpAndSettle();
  if (removeOld) {
    final remove = find.byKey(const ValueKey('attachment-remove-old.pdf'));
    await tester.ensureVisible(remove);
    await tester.tap(remove);
    await tester.pumpAndSettle();
  }
  final add = find.byKey(const ValueKey('attachment-add-button'));
  await tester.ensureVisible(add);
  await tester.tap(add);
  await tester.pumpAndSettle();
  await tester.tap(find.text('选择文件'));
  await tester.pumpAndSettle();
}

TextFormField _amount(WidgetTester tester) => tester.widget<TextFormField>(
  find.byKey(const ValueKey('transaction-amount')),
);

Future<void> _save(WidgetTester tester) async {
  final save = find.byKey(const ValueKey('transaction-save'));
  await tester.scrollUntilVisible(
    save,
    240,
    scrollable: find.byType(Scrollable).first,
  );
  await tester.tap(save);
  await tester.pumpAndSettle();
}

Future<void> _open(
  WidgetTester tester,
  _MemoryApi api, {
  TransactionItem? editing,
  Size size = const Size(1200, 1800),
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        ledgerApiClientProvider.overrideWithValue(api.client),
        transactionRepositoryProvider.overrideWithValue(
          TransactionRepository(api.client),
        ),
        attachmentRepositoryProvider.overrideWithValue(api.attachments),
        attachmentPickerServiceProvider.overrideWithValue(
          _Picker(api.pickerFiles),
        ),
        familyMembersProvider.overrideWith((ref) async => []),
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme(),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute<void>(
                  builder: (_) =>
                      QuickTransactionPage(editingTransaction: editing),
                ),
              ),
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('打开'));
  await tester.pumpAndSettle();
}

// Every HTTP request is resolved in memory; unexpected routes fail closed.
class _MemoryApi {
  _MemoryApi() {
    client.dio.interceptors.add(InterceptorsWrapper(onRequest: _handle));
  }
  final client = ApiClient(serverConfigService: _UnusedConfig());
  final attachments = _Files();
  final pickerFiles = [
    const PendingAttachmentFile(path: '/memory/new.pdf', name: 'new.pdf'),
  ];
  final methods = <String>[];
  final writes = <Map<String, dynamic>>[];
  Map<String, dynamic> transaction = {
    'id': 'tx-1',
    'type': 'expense',
    'amount': 45,
    'account_id': 'account-1',
    'category_id': 'category-1',
    'transaction_date': '2026-11-01T00:00:00Z',
    'remark': '原备注',
    'tags': '[]',
    'images': '["transactions/tx-1/old.pdf"]',
    'edit_version': 'r1',
  };
  int revision = 1;
  bool losePatchResponse = false;
  bool commitLostPatch = true;
  bool failGet = false;
  bool unavailable = false;
  int? rejectPatchCode;

  void _handle(
    RequestOptions request,
    RequestInterceptorHandler handler,
  ) async {
    void reply(Object? data) => handler.resolve(
      Response(
        requestOptions: request,
        statusCode: 200,
        data: {'code': 0, 'data': data},
      ),
    );
    void reject(int status, int code) => handler.reject(
      DioException(
        requestOptions: request,
        type: DioExceptionType.badResponse,
        response: Response(
          requestOptions: request,
          statusCode: status,
          data: {'code': code, 'message': 'rejected'},
        ),
      ),
    );
    if (request.path == '/accounts') {
      reply({
        'list': [
          {'id': 'account-1', 'name': '现金', 'type': 'cash'},
        ],
      });
    } else if (request.path == '/categories') {
      reply({
        'list': [
          {'id': 'category-1', 'name': '餐饮', 'type': 'expense'},
        ],
      });
    } else if (request.path == '/tags') {
      reply([]);
    } else if (request.path == '/transactions' && request.method == 'GET') {
      reply({'list': [], 'total': 0});
    } else if (request.path.startsWith('/transactions')) {
      methods.add(request.method);
      if (request.method == 'GET') {
        if (unavailable) {
          reject(404, 40401);
          return;
        }
        if (failGet) {
          reject(503, 50300);
          return;
        }
        reply({...transaction});
        return;
      }
      final body = Map<String, dynamic>.from(request.data as Map);
      writes.add(body);
      if (request.method == 'PATCH' && rejectPatchCode != null) {
        final code = rejectPatchCode!;
        reject(
          code == 40914
              ? 409
              : code == 42801
              ? 428
              : 404,
          code,
        );
        return;
      }
      if (unavailable) {
        reject(404, 40401);
        return;
      }
      if (request.method != 'POST') {
        if (body['expected_revision'] == null ||
            body['expected_revision'] == '') {
          reject(428, 42801);
          return;
        }
        if (body['expected_revision'] != transaction['edit_version']) {
          reject(409, 40914);
          return;
        }
      }
      final lost = request.method == 'PATCH' && losePatchResponse;
      if (!lost || commitLostPatch) {
        final committed = Map<String, dynamic>.from(body)
          ..remove('expected_revision');
        transaction = {
          ...transaction,
          ...committed,
          'edit_version': 'r${++revision}',
        };
      }
      if (lost) {
        losePatchResponse = false;
        handler.reject(
          DioException(
            requestOptions: request,
            type: DioExceptionType.receiveTimeout,
          ),
        );
      } else {
        reply({...transaction});
      }
    } else {
      reject(500, 50000);
    }
  }
}

class _UnusedConfig implements ServerConfigService {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Picker implements AttachmentPickerService {
  _Picker(this.files);
  final List<PendingAttachmentFile> files;
  @override
  bool supportsCamera() => false;
  @override
  Future<List<PendingAttachmentFile>> pickFiles() async => files;
  @override
  Future<PendingAttachmentFile?> pickImageFromCamera() async => null;
  @override
  Future<PendingAttachmentFile?> pickImageFromGallery() async => null;
}

class _Files implements AttachmentRepository {
  final uploads = <String>[];
  final deletes = <String>[];
  final failOnce = <String>{};
  @override
  Future<LedgerAttachment> upload({
    required PendingAttachmentFile file,
    required String category,
    required String refId,
    void Function(int, int)? onSendProgress,
  }) async {
    uploads.add(file.name);
    if (failOnce.remove(file.name)) throw StateError('upload failed');
    return LedgerAttachment(
      path: '$category/$refId/${file.name}',
      filename: file.name,
    );
  }

  @override
  Future<void> delete(String path) async {
    deletes.add(path);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
