import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/core/storage/pending_write_store.dart';
import 'package:personal_ledger/features/ai/data/ai_report_repository.dart';
import 'package:personal_ledger/features/inventory/data/inventory_barcode_scanner.dart';
import 'package:personal_ledger/features/inventory/data/inventory_models.dart';
import 'package:personal_ledger/features/inventory/data/inventory_repository.dart';
import 'package:personal_ledger/features/inventory/presentation/inventory_page.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeScanner implements InventoryBarcodeScanner {
  _FakeScanner({this.supported = true, this.result, this.error});

  final bool supported;
  final String? result;
  final Object? error;
  int calls = 0;

  @override
  bool get isSupported => supported;

  @override
  Future<String?> decodeImageBytes(Uint8List bytes) async {
    calls += 1;
    if (error != null) throw error!;
    return result;
  }
}

class _FakeAiRepository extends Fake implements AIReportRepository {
  _FakeAiRepository({required this.enabled});

  final bool enabled;

  @override
  Future<List<AIProviderSummary>> listProviders() async => [
    AIProviderSummary(
      id: 'p1',
      name: '测试模型',
      providerType: 'openai',
      baseUrl: 'https://example.invalid',
      model: 'mock',
      enabled: enabled,
      updatedAt: 'v1',
    ),
  ];
}

class _FakeInventoryRepo extends Fake implements InventoryRepository {
  _FakeInventoryRepo(this.snapshot);

  InventorySnapshot snapshot;
  InventoryItemInput? createdInput;
  int recognizeCalls = 0;

  @override
  Future<InventorySnapshot> load() async => snapshot;

  @override
  Future<InventoryItem> createItem(
    InventoryItemInput input,
    InventoryBatchInput batch, {
    required String requestId,
  }) async {
    createdInput = input;
    final item = InventoryItem(
      id: 'new-item',
      name: input.name,
      spec: input.spec,
      barcode: input.barcode ?? '',
      categoryId: input.categoryId,
      appearance: input.appearance,
      needRestock: input.needRestock ?? false,
      archived: false,
      version: 1,
      batches: const [],
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
    );
    snapshot = InventorySnapshot(
      categories: snapshot.categories,
      items: [item, ...snapshot.items],
    );
    return item;
  }

  @override
  Future<InventoryRecognizeCandidate> recognizeItem({
    required String providerId,
    String? text,
    String? imageDataUrl,
    String? expectedProviderUpdatedAt,
  }) async {
    recognizeCalls += 1;
    throw StateError('AI recognize must not run for offline scan');
  }
}

Uint8List _samplePngBytes() =>
    Uint8List.fromList([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('normalizeDetectedBarcode 处理空白、换行和长度上限', () {
    expect(normalizeDetectedBarcode(null), isNull);
    expect(normalizeDetectedBarcode('  \r\n\t '), isNull);
    expect(normalizeDetectedBarcode(' 6901234567892\r\n '), '6901234567892');
    expect(normalizeDetectedBarcode('1' * 65), isNull);
    expect(normalizeDetectedBarcode('1' * 64), '1' * 64);
  });

  test('pickValidatedInventoryImage 校验大小与 PNG/JPEG 文件头', () async {
    expect(
      await pickValidatedInventoryImage((_) async => null, ImageSource.gallery),
      isNull,
    );

    final invalid = await pickValidatedInventoryImage(
      (_) async => XFile.fromData(_samplePngBytes()),
      ImageSource.gallery,
    );
    expect(invalid?.mimeSubtype, 'png');

    await expectLater(
      () => pickValidatedInventoryImage(
        (_) async => XFile.fromData(Uint8List.fromList([1, 2, 3, 4])),
        ImageSource.gallery,
      ),
      throwsA(isA<FormatException>()),
    );

    await expectLater(
      () => pickValidatedInventoryImage(
        (_) async => XFile.fromData(Uint8List(4 * 1024 * 1024 + 1)),
        ImageSource.camera,
      ),
      throwsA(isA<FormatException>()),
    );
  });

  test('MethodChannelInventoryBarcodeScanner 调用原生通道并处理缺省与错误', () async {
    const channel = MethodChannel(inventoryBarcodeChannelName);
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    const scanner = MethodChannelInventoryBarcodeScanner();

    MethodCall? recorded;
    messenger.setMockMethodCallHandler(channel, (call) async {
      recorded = call;
      return ' 6901234567892\n ';
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));

    final png = _samplePngBytes();
    final code = await scanner.decodeImageBytes(png);
    expect(recorded?.method, 'decodeBarcode');
    expect((recorded?.arguments as Map)['bytes'], png);
    expect(code, '6901234567892');

    messenger.setMockMethodCallHandler(channel, (_) async {
      throw PlatformException(code: 'INVALID_IMAGE', message: '无法解析图片数据');
    });
    await expectLater(
      () => scanner.decodeImageBytes(png),
      throwsA(isA<FormatException>()),
    );

    messenger.setMockMethodCallHandler(channel, null);
    expect(await scanner.decodeImageBytes(png), isNull);
  });

  Future<void> pumpInventory(
    WidgetTester tester, {
    required _FakeInventoryRepo repo,
    required InventoryBarcodeScanner scanner,
    InventoryImagePickerFn? picker,
    bool modelsEnabled = false,
  }) async {
    tester.view.physicalSize = const Size(420, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          inventoryRepositoryProvider.overrideWithValue(repo),
          aiReportRepositoryProvider.overrideWithValue(
            _FakeAiRepository(enabled: modelsEnabled),
          ),
          pendingWriteStoreProvider('inventory')
              .overrideWithValue(MemoryPendingWriteStore()),
          inventoryBarcodeScannerProvider.overrideWithValue(scanner),
          inventoryImagePickerProvider.overrideWithValue(
            picker ?? (_) async => XFile.fromData(_samplePngBytes()),
          ),
        ],
        child: MaterialApp(
          theme: AppTheme.lightTheme(),
          home: const InventoryPage(),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await tester.pumpAndSettle();
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  testWidgets('无可用 AI 模型时也可离线扫码填充条码并保留手工名称', (tester) async {
    final repo = _FakeInventoryRepo(
      const InventorySnapshot(
        categories: [
          InventoryCategory(
            id: 'c1',
            name: '食品',
            parentId: null,
            kind: ItemKind.food,
            appearance: null,
            sortOrder: 0,
            archived: false,
            version: 1,
          ),
        ],
        items: [],
      ),
    );
    final scanner = _FakeScanner(result: '6901234567892');
    await pumpInventory(tester, repo: repo, scanner: scanner);

    await tap(tester, find.byKey(const ValueKey('inventory-add')));
    await tester.enterText(
      find.byKey(const ValueKey('inventory-item-name')),
      '燕麦奶',
    );
    await tap(tester, find.byKey(const ValueKey('inventory-barcode-scan')));
    await tap(tester, find.byKey(const ValueKey('inventory-barcode-gallery')));

    expect(scanner.calls, 1);
    expect(repo.recognizeCalls, 0);
    expect(
      find.byKey(const ValueKey('inventory-barcode-message')),
      findsOneWidget,
    );
    expect(find.text('已本地识别条码 6901234567892'), findsOneWidget);

    await tap(tester, find.byKey(const ValueKey('inventory-item-save')));
    expect(repo.createdInput?.name, '燕麦奶');
    expect(repo.createdInput?.barcode, '6901234567892');
  });

  testWidgets('本地扫码命中已有条码可直接转补批', (tester) async {
    final repo = _FakeInventoryRepo(
      const InventorySnapshot(
        categories: [
          InventoryCategory(
            id: 'c1',
            name: '食品',
            parentId: null,
            kind: ItemKind.food,
            appearance: null,
            sortOrder: 0,
            archived: false,
            version: 1,
          ),
        ],
        items: [
          InventoryItem(
            id: 'milk',
            name: '牛奶',
            spec: '250ml',
            barcode: '001',
            categoryId: 'c1',
            appearance: null,
            needRestock: false,
            archived: false,
            version: 1,
            batches: [],
            createdAt: '2026-12-18T00:00:00Z',
            updatedAt: '2026-12-18T00:00:00Z',
          ),
        ],
      ),
    );
    final scanner = _FakeScanner(result: '001');
    await pumpInventory(tester, repo: repo, scanner: scanner);

    await tap(tester, find.byKey(const ValueKey('inventory-add')));
    await tap(tester, find.byKey(const ValueKey('inventory-barcode-scan')));
    await tap(tester, find.byKey(const ValueKey('inventory-barcode-camera')));

    expect(find.text('给该物品补一批'), findsOneWidget);
    expect(repo.recognizeCalls, 0);
  });

  testWidgets('图片未包含条码时提示重试并保留已填条码', (tester) async {
    final repo = _FakeInventoryRepo(
      const InventorySnapshot(categories: [], items: []),
    );
    final scanner = _FakeScanner(result: null);
    await pumpInventory(tester, repo: repo, scanner: scanner);

    await tap(tester, find.byKey(const ValueKey('inventory-add')));
    await tester.enterText(
      find.byKey(const ValueKey('inventory-item-barcode')),
      '9988',
    );
    await tap(tester, find.byKey(const ValueKey('inventory-barcode-scan')));
    await tap(tester, find.byKey(const ValueKey('inventory-barcode-gallery')));

    expect(find.text('未在图片中识别到条码，请正对清晰条码重试'), findsOneWidget);
    final field = tester.widget<TextFormField>(
      find.byKey(const ValueKey('inventory-item-barcode')),
    );
    expect(field.controller?.text, '9988');
  });

  testWidgets('AI 识别卡片选图时同步本地识别条码且不触发 AI 请求', (tester) async {
    final repo = _FakeInventoryRepo(
      const InventorySnapshot(categories: [], items: []),
    );
    final scanner = _FakeScanner(result: '6909998887771');
    await pumpInventory(
      tester,
      repo: repo,
      scanner: scanner,
      modelsEnabled: true,
    );

    await tap(tester, find.byKey(const ValueKey('inventory-add')));
    await tap(tester, find.text('拍照 / 选图 / 文字 AI 识别'));
    await tap(tester, find.text('选图'));

    expect(scanner.calls, 1);
    expect(repo.recognizeCalls, 0);
    expect(find.text('已本地识别条码 6909998887771'), findsOneWidget);
    final field = tester.widget<TextFormField>(
      find.byKey(const ValueKey('inventory-item-barcode')),
    );
    expect(field.controller?.text, '6909998887771');
  });

  testWidgets('不支持本地图片扫码的平台显示明确提示且不调用通道', (tester) async {
    final repo = _FakeInventoryRepo(
      const InventorySnapshot(categories: [], items: []),
    );
    final unsupportedScanner = _FakeScanner(supported: false);
    await pumpInventory(tester, repo: repo, scanner: unsupportedScanner);

    await tap(tester, find.byKey(const ValueKey('inventory-add')));
    await tap(tester, find.byKey(const ValueKey('inventory-barcode-scan')));
    expect(find.textContaining('暂不支持本地图片扫码'), findsOneWidget);
    expect(unsupportedScanner.calls, 0);
  });

  testWidgets('原生解码失败时显示错误提示且不阻塞继续手填', (tester) async {
    final repo = _FakeInventoryRepo(
      const InventorySnapshot(categories: [], items: []),
    );
    final failingScanner = _FakeScanner(
      error: const FormatException('无法解析图片数据'),
    );
    await pumpInventory(tester, repo: repo, scanner: failingScanner);
    await tap(tester, find.byKey(const ValueKey('inventory-add')));
    await tap(tester, find.byKey(const ValueKey('inventory-barcode-scan')));
    await tap(tester, find.byKey(const ValueKey('inventory-barcode-gallery')));
    expect(find.text('无法解析图片数据'), findsOneWidget);
  });
}
