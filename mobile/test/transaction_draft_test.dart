import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/network/api_session.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/attachments/data/attachment_models.dart';
import 'package:personal_ledger/features/attachments/data/attachment_repository.dart';
import 'package:personal_ledger/features/attachments/presentation/attachment_picker_field.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';
import 'package:personal_ledger/features/transactions/data/transaction_draft_store.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';
import 'package:personal_ledger/features/transactions/data/transaction_repository.dart';
import 'package:personal_ledger/features/transactions/presentation/quick_transaction_page.dart';

class _Client extends Fake implements ApiClient {
  _Client([this.owner = 7, String url = 'https://one.invalid/api/'])
    : dio = Dio(BaseOptions(baseUrl: url));
  final int owner;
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
    return fromJsonT!({'id': owner});
  }
}

PendingAttachmentFile _file(int i) => PendingAttachmentFile(
  path: '/temporary/$i',
  name: '$i.pdf',
  bytes: Uint8List.fromList([i, 42]),
);

class _Repo extends Fake
    implements TransactionRepository, AttachmentRepository {
  final writes = <DraftFields>[];
  final uploads = <String>[];
  bool loseResponse = false;
  bool losePatch = false;
  bool failSecond = true;
  var item = TransactionItem(
    id: 't',
    type: TransactionType.expense,
    amount: 1,
    accountId: 'a',
    categoryId: 'c',
    transactionDate: DateTime(2026),
    editVersion: 'v1',
  );
  @override
  Future<List<LedgerAccount>> listAccounts() async => const [
    LedgerAccount(id: 'a', name: '现金', type: 'cash'),
  ];
  @override
  Future<List<LedgerCategory>> listCategories({String? type}) async => const [
    LedgerCategory(id: 'c', name: '餐饮', type: 'expense'),
  ];
  @override
  Future<List<LedgerTag>> listTags() async => [];
  @override
  Future<TransactionItem> getById(String id) async => item;
  @override
  Future<TransactionItem> create(TransactionFormData formData) async {
    writes.add(formData.toJson());
    item = TransactionItem.fromJson({
      ...writes.last,
      'id': 't',
      'edit_version': 'v2',
    });
    if (loseResponse) {
      loseResponse = false;
      throw const ApiException(message: 'timeout');
    }
    return item;
  }

  @override
  Future<TransactionItem> update(String id, TransactionFormData formData) =>
      create(formData);
  @override
  Future<LedgerAttachment> upload({
    required PendingAttachmentFile file,
    required String category,
    required String refId,
    void Function(int, int)? onSendProgress,
  }) async {
    uploads.add('${file.name}:${file.bytes!.first}');
    if (file.name == '2.pdf' && failSecond) {
      failSecond = false;
      throw StateError('offline');
    }
    return LedgerAttachment.fromPath('$category/$refId/${file.name}');
  }

  @override
  Future<TransactionItem> updateAttachments(
    String id,
    String images, {
    required String expectedRevision,
  }) async {
    writes.add({'images': images, 'expected_revision': expectedRevision});
    if (expectedRevision != item.editVersion) {
      throw const ApiException(message: 'conflict', code: 40914);
    }
    item = TransactionItem.fromJson({
      ...writes.first,
      'id': id,
      'images': images,
      'edit_version': 'v3',
    });
    if (losePatch) {
      losePatch = false;
      throw const ApiException(message: 'timeout');
    }
    return item;
  }
}

final _amount = find.byKey(const ValueKey('transaction-amount'));
final _save = find.byKey(const ValueKey('transaction-save'));
Future<void> _tap(WidgetTester t, Finder f) async {
  await t.tap(f);
  await t.pumpAndSettle();
}

Future<void> _open(WidgetTester t, _Repo repo, {bool editing = false}) async {
  t.view.physicalSize = const Size(1100, 2000);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  await t.pumpWidget(const SizedBox.shrink());
  await t.pumpWidget(
    ProviderScope(
      overrides: [
        ledgerApiClientProvider.overrideWithValue(_Client()),
        transactionRepositoryProvider.overrideWithValue(repo),
        attachmentRepositoryProvider.overrideWithValue(repo),
        familyMembersProvider.overrideWith((ref) async => []),
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme(),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute<void>(
                  builder: (_) => QuickTransactionPage(
                    initialCategoryId: 'c',
                    editingTransaction: editing ? repo.item : null,
                  ),
                ),
              ),
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    ),
  );
  await _tap(t, find.text('打开'));
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => FlutterSecureStorage.setMockInitialValues({}));
  const disk = FlutterSecureStorage();
  test('账号未验证或记录损坏时不清除原记录', () async {
    final store = TransactionDraftStore(_Client(), null);
    await store.open();
    await store.save({'request': 'pending'}, []);
    final original = (await disk.readAll()).entries.single;
    final damaged = jsonEncode(
      (jsonDecode(original.value) as DraftFields)..remove('fields'),
    );
    await disk.write(key: original.key, value: damaged);
    await expectLater(
      TransactionDraftStore(_Client(0), null).open(),
      throwsFormatException,
    );
    await expectLater(
      TransactionDraftStore(_Client(), null).open(),
      throwsFormatException,
    );
    expect(await disk.read(key: original.key), damaged);
  });
  test('服务、账号、目标隔离，旧页面不能清除新版，临时路径不落盘', () async {
    final client = _Client();
    final first = TransactionDraftStore(client, 't');
    await first.open();
    await first.save({'amount': '5'}, [_file(1)]);
    expect((await disk.readAll()).toString(), isNot(contains('/temporary')));
    for (final other in [
      TransactionDraftStore(_Client(8), 't'),
      TransactionDraftStore(_Client(7, 'https://two.invalid'), 't'),
      TransactionDraftStore(client, null),
      TransactionDraftStore(client, 'u'),
    ]) {
      expect(await other.open(), isNull);
    }
    final second = TransactionDraftStore(_Client(), 't');
    final draft = (await second.open())!;
    expect(draft.files.single.bytes, [1, 42]);
    await second.save({'amount': '6'}, draft.files);
    await expectLater(first.clear(), throwsStateError);
    client.session.invalidate();
    await expectLater(
      first.save({}, []),
      throwsA(isA<SessionChangedException>()),
    );
    await second.clear();
    expect(await disk.readAll(), isEmpty);
  });
  testWidgets('未保存编辑跨页面恢复仍使用原版本', (t) async {
    final repo = _Repo();
    await _open(t, repo, editing: true);
    await t.enterText(_amount, '33.50');
    await t.pumpAndSettle();
    repo.item = TransactionItem.fromJson({
      ...TransactionFormData.fromTransaction(repo.item).toJson(),
      'id': 't',
      'edit_version': 'other',
    });
    await _open(t, repo, editing: true);
    await _tap(t, find.text('继续'));
    expect(find.text('33.50'), findsOneWidget);
    expect(repo.writes, isEmpty);
    await _tap(t, _save);
    expect(repo.writes.single['expected_revision'], 'v1');
    expect(await disk.readAll(), isEmpty);
  });
  testWidgets('新建响应丢失仅显式确认后重放相同请求', (t) async {
    final repo = _Repo()..loseResponse = true;
    await _open(t, repo);
    await t.enterText(_amount, '14');
    await _tap(t, _save);
    await _open(t, repo);
    await _tap(t, find.text('继续'));
    await _tap(t, _save);
    expect(repo.writes.single['idempotency_key'], isNotEmpty);
    await _tap(t, find.text('确认核对'));
    expect(repo.writes, hasLength(2));
    expect(repo.writes.last, repo.writes.first);
    expect(await disk.readAll(), isEmpty);
  });
  testWidgets('编辑结果未知只读核对，未重复 PUT', (t) async {
    final repo = _Repo()..loseResponse = true;
    await _open(t, repo, editing: true);
    await t.enterText(_amount, '14');
    await _tap(t, _save);
    await _open(t, repo, editing: true);
    await _tap(t, find.text('继续'));
    await _tap(t, _save);
    expect(repo.writes, hasLength(1));
    expect(await disk.readAll(), isEmpty);
  });
  testWidgets('未提交的附件随草稿恢复，明确放弃只清本机副本', (t) async {
    final repo = _Repo();
    await _open(t, repo);
    await t.enterText(_amount, '12.');
    await _tap(t, find.byKey(const ValueKey('transaction-more-options')));
    final picker = find.byType(AttachmentPickerField);
    t.widget<AttachmentPickerField>(picker).onPendingFilesChanged([_file(1)]);
    await t.pumpAndSettle();
    await _open(t, repo);
    await _tap(t, find.text('继续'));
    expect(find.text('12.'), findsOneWidget);
    expect(t.widget<AttachmentPickerField>(picker).pendingFiles.single.bytes, [
      1,
      42,
    ]);
    await _open(t, repo);
    await _tap(t, find.text('放弃草稿'));
    await _tap(t, find.text('确认放弃'));
    expect(await disk.readAll(), isEmpty);
    expect(repo.writes, isEmpty);
    expect(repo.uploads, isEmpty);
  });
  testWidgets('重建后原 PATCH 响应未知，保留原版本和上传成果，冲突后核对', (t) async {
    final repo = _Repo()..losePatch = true;
    await _open(t, repo);
    await t.enterText(_amount, '6');
    await _tap(t, find.byKey(const ValueKey('transaction-more-options')));
    t
        .widget<AttachmentPickerField>(find.byType(AttachmentPickerField))
        .onPendingFilesChanged([_file(1)]);
    await t.pumpAndSettle();
    await _tap(t, _save);
    await _open(t, repo);
    await _tap(t, find.text('继续'));
    expect(repo.writes, hasLength(2));
    await _tap(t, _save);
    expect(repo.writes, hasLength(3));
    expect(repo.writes.last, repo.writes[1]);
    expect(repo.uploads, ['1.pdf:1']);
    expect(await disk.readAll(), isEmpty);
  });
  testWidgets('部分失败重建容器只上传剩余字节，沿用 PATCH 返回版本', (t) async {
    final repo = _Repo();
    await _open(t, repo);
    await t.enterText(_amount, '8');
    await _tap(t, find.byKey(const ValueKey('transaction-more-options')));
    t
        .widget<AttachmentPickerField>(find.byType(AttachmentPickerField))
        .onPendingFilesChanged([_file(1), _file(2)]);
    await t.pumpAndSettle();
    await _tap(t, _save);
    await _open(t, repo);
    await _tap(t, find.text('继续'));
    expect(repo.uploads, ['1.pdf:1', '2.pdf:2']);
    await _tap(t, _save);
    expect(repo.uploads, ['1.pdf:1', '2.pdf:2', '2.pdf:2']);
    expect(repo.writes, hasLength(3));
    expect(repo.writes.last, {
      'images': '["transactions/t/1.pdf","transactions/t/2.pdf"]',
      'expected_revision': 'v3',
    });
    expect(await disk.readAll(), isEmpty);
  });
}
