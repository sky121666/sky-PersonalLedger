import 'dart:async';
import 'dart:ui' as ui;

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:personal_ledger/features/smart_quick_ledger/presentation/smart_quick_ledger_page.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:personal_ledger/app/router/app_route_paths.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/storage/pending_write_store.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/ai/presentation/ai_reports_page.dart';
import 'package:personal_ledger/features/smart_quick_ledger/data/ai_quick_entry.dart';
import 'package:personal_ledger/features/smart_quick_ledger/presentation/ai_quick_sheet.dart';

const valid = <String, dynamic>{
  'type': 'expense',
  'amount': '12.34',
  'transaction_date': '2024-02-29',
  'account_id': 'a',
  'category_id': 'c',
  'remark': '午饭',
  'currency': 'CNY',
  'auto_eligible': true,
  'confidence': .95,
  'warnings': <String>[],
  'duplicate': false,
  'entry_key': 'quick:123',
};

class _Api extends Fake implements ApiClient {
  final calls = <String>[];
  final reads = <String>[];
  final writes = <Map<String, dynamic>>[];
  Map<String, dynamic>? input;
  Map<String, dynamic> result = valid;
  Object? failure;
  Completer<void>? delay;
  bool timeout = false;
  bool incomplete = false;
  bool configured = true;
  bool failPreference = false;
  Completer<void>? saving;
  final preferences = <Map<String, dynamic>>[];

  @override
  Future<T?> get<T>(
    String path, {
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    reads.add(path);
    final data = switch (path) {
      '/ai/providers/presets' => [
        {
          'id': 'deepseek',
          'name': 'DeepSeek',
          'base_url': 'https://api.deepseek.com',
          'model': 'deepseek-flash',
          'models': ['deepseek-flash', 'deepseek-v4-flash'],
        },
      ],
      '/ai/providers' =>
        configured
            ? [
                {
                  'name': '测试',
                  'model': '模型 A',
                  'updated_at': '2026-01-01T00:00:00Z',
                  'enabled': true,
                  'id': 'p',
                },
                {'name': '停用', 'model': '模型 B', 'enabled': false, 'id': 'b'},
              ]
            : [],
      '/accounts' => {
        'list': [
          {'id': 'a', 'name': '现金', 'type': 'cash'},
          {'id': 'b', 'name': '零钱', 'type': 'cash'},
        ],
      },
      '/categories' => {
        'list': [
          {'id': 'c', 'name': '餐饮', 'type': 'expense'},
          {'id': 'd', 'name': '购物', 'type': 'expense'},
        ],
      },
      _ => throw StateError(path),
    };
    return fromJsonT!(data);
  }

  @override
  Future<T?> post<T>(
    String path, {
    Object? data,
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    calls.add(path);
    input = data as Map<String, dynamic>;
    switch (path) {
      case '/ai/providers':
        configured = true;
        return fromJsonT!({...input!, 'id': 'p'});
      case '/ai/quick-entry/recognize':
        if (timeout) throw const ApiException(message: '识别超时');
        await delay?.future;
        return result as T;
      case '/ai/quick-entry/probe':
        return {'model': '模型 A', 'kind': 'image', 'supported': true} as T;
      case '/ai/quick-entry/merchant':
        preferences.add(input!);
        return {'remembered': !failPreference && input!['action'] == 'remember'}
            as T;
      case '/transactions':
        writes.add(input!);
        await saving?.future;
        if (incomplete) return {'id': 'saved'} as T;
        if (failure != null) throw failure!;
        return {...input!, 'id': 'saved'} as T;
      default:
        throw StateError(path);
    }
  }
}

Future<void> tap(WidgetTester t, String title) async {
  final target = find.text(title).last;
  await t.ensureVisible(target);
  await t.pumpAndSettle();
  await t.tap(target);
  await t.pumpAndSettle();
}

Future<void> _open(WidgetTester t, _Api api) async {
  t.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
  t.view.physicalSize = const Size(320, 568);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.resetPhysicalSize);
  addTearDown(t.view.resetDevicePixelRatio);
  await t.pumpWidget(
    ProviderScope(
      overrides: [
        ledgerApiClientProvider.overrideWithValue(api),
        pendingWriteStoreProvider('quick_entry')
            .overrideWithValue(MemoryPendingWriteStore()),
      ],
      child: MaterialApp(
        theme: ThemeData.dark(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(textScaler: const TextScaler.linear(1.35)),
          child: child!,
        ),
        home: const Scaffold(body: AiQuickButton()),
      ),
    ),
  );
  await tap(t, 'AI 识别 · 文字、拍照或选图');
  await tap(t, '模型');
  expect(find.text('停用 · 模型 B'), findsNothing);
  await tap(t, '测试 · 模型 A');
  await tap(t, '记入账户');
  await tap(t, '现金');
  await t.enterText(find.byType(TextField).first, '午饭 12.34');
  await t.pumpAndSettle();
  expect(api.calls, isEmpty);
}

const _body = <String, dynamic>{
  'type': 'expense',
  'amount': 12.34,
  'account_id': 'a',
  'category_id': 'c',
  'transaction_date': '2024-02-29',
  'remark': '午饭',
  'idempotency_key': 'quick:123',
};
const _record = <String, dynamic>{
  'version': 1,
  'request_id': 'quick:123',
  'body': _body,
};

class _Store extends MemoryPendingWriteStore {
  bool failClear = false, failWrite = false, corrupt = false;
  Completer<void>? written, resume;
  @override
  Future<void> write(PendingWriteRecord record) async {
    if (failWrite) throw const PendingWriteException();
    await super.write(record);
    written?.complete();
    await resume?.future;
  }

  @override
  Future<PendingWriteRecord?> read() async {
    final value = await super.read();
    if (!corrupt || value == null) return value;
    return {
      ...value,
      'body': {..._body, 'amount': 1.23},
    };
  }

  @override
  Future<void> clear(String requestId) async {
    if (failClear) throw const PendingWriteException();
    await super.clear(requestId);
  }
}

void main() {
  final storageError = throwsA(isA<PendingWriteException>());
  test('先持久化再发送，阻断并发与切换后的迟到发送', () async {
    final api = _Api();
    final store = _Store()
      ..written = Completer<void>()
      ..resume = Completer<void>();
    final container = ProviderContainer(
      overrides: [
        ledgerApiClientProvider.overrideWithValue(api),
        pendingWriteStoreProvider('quick_entry').overrideWithValue(store),
      ],
    );
    addTearDown(container.dispose);
    final repo = container.read(aiQuickEntryProvider);
    final sending = repo.save(_body);
    await store.written!.future;
    expect(store.record, _record);
    expect(api.calls, isEmpty);
    await expectLater(repo.save(_body), throwsFormatException);
    container.read(ledgerSessionRevisionProvider.notifier).bump();
    expect(container.read(aiQuickEntryProvider), isNot(same(repo)));
    store.resume!.complete();
    await expectLater(sending, throwsA(isA<SessionChangedException>()));
    expect(api.calls, isEmpty);
    expect(store.record, _record);
  });

  test('写入失败或回读内容不一致不提交', () async {
    for (final store in [
      _Store()..failWrite = true,
      _Store()..corrupt = true,
    ]) {
      final api = _Api();
      final repo = AiQuickEntry(api, () {}, store);
      await expectLater(repo.save(_body), storageError);
      expect(api.calls, isEmpty);
    }
  });

  test('异常版本、键、金额、日期或额外字段阻断全部入口且保留记录', () async {
    for (final record in [
      {..._record, 'version': 2},
      {..._record, 'version': 1.0},
      {..._record, 'request_id': 'wrong'},
      {..._record, 'model': 'secret'},
      for (final change in [
        {'amount': 0.001},
        {'amount': -1},
        {'amount': '1.00'},
        {'type': 'transfer'},
        {'account_id': ' '},
        {'category_id': null},
        {'transaction_date': '2025-02-29'},
        {'image': 'secret'},
      ])
        {
          ..._record,
          'body': {..._body, ...change},
        },
    ]) {
      final store = MemoryPendingWriteStore(record);
      final api = _Api();
      final repo = AiQuickEntry(api, () {}, store);
      await expectLater(repo.choices(), storageError);
      await expectLater(repo.recognize('p', 'a', text: 'x'), storageError);
      await expectLater(repo.save(_body), storageError);
      expect(store.record, record);
      expect([...api.calls, ...api.reads], isEmpty);
    }
  });

  test('重启后禁止新识别与替换请求，重试明确拒绝仍须查账', () async {
    final store = MemoryPendingWriteStore(_record);
    final api = _Api()
      ..failure = const ApiException(statusCode: 422, message: '拒绝');
    final repo = AiQuickEntry(api, () {}, store);
    await expectLater(repo.save(_body), throwsFormatException);
    await expectLater(
      repo.recognize('p', 'a', text: 'x'),
      throwsFormatException,
    );
    await expectLater(
      repo.save({..._body, 'amount': 9}, retry: true),
      throwsFormatException,
    );
    expect(api.calls, isEmpty);
    final pending = repo.pending!;
    expect(() => pending['amount'] = 3, throwsUnsupportedError);
    await expectLater(
      repo.save(pending, retry: true),
      throwsA(isA<ApiException>()),
    );
    expect(store.record, _record);
    expect(repo.pending, same(pending));
    await repo.finishReview(pending);
    expect(store.record, isNull);
    await expectLater(repo.save(pending, retry: true), throwsFormatException);
    expect(api.writes, [_body]);
  });

  test('重试期间禁止并发清理或重发，切换用户后不采纳旧回执', () async {
    final store = MemoryPendingWriteStore(_record);
    final api = _Api()..saving = Completer<void>();
    final container = ProviderContainer(
      overrides: [
        ledgerApiClientProvider.overrideWithValue(api),
        pendingWriteStoreProvider('quick_entry').overrideWithValue(store),
      ],
    );
    addTearDown(container.dispose);
    final repo = container.read(aiQuickEntryProvider);
    await repo.restore();
    final pending = repo.pending!;
    final sending = repo.save(pending, retry: true);
    await expectLater(repo.finishReview(pending), throwsFormatException);
    await expectLater(repo.save(pending, retry: true), throwsFormatException);
    expect(api.writes, [_body]);
    container.read(ledgerSessionRevisionProvider.notifier).bump();
    expect(container.read(aiQuickEntryProvider).pending, isNull);
    api.saving!.complete();
    await expectLater(sending, throwsA(isA<SessionChangedException>()));
    expect(store.record, _record);
    expect(api.writes, [_body]);
  });

  testWidgets('模拟离线重启，仅主动重试原交易，清理失败只重试清理', (t) async {
    final store = _Store();
    final first = _Api()..incomplete = true;
    final initial = ProviderContainer(
      overrides: [
        ledgerApiClientProvider.overrideWithValue(first),
        pendingWriteStoreProvider('quick_entry').overrideWithValue(store),
      ],
    );
    await expectLater(
      initial.read(aiQuickEntryProvider).save(_body),
      throwsFormatException,
    );
    initial.dispose();
    expect(store.record, _record);
    final api = _Api();
    store.failClear = true;
    await t.pumpWidget(
      ProviderScope(
        overrides: [
          ledgerApiClientProvider.overrideWithValue(api),
          pendingWriteStoreProvider('quick_entry').overrideWithValue(store),
        ],
        child: const MaterialApp(home: Scaffold(body: AiQuickButton())),
      ),
    );
    await tap(t, 'AI 识别 · 文字、拍照或选图');
    expect(find.text('核对上一笔'), findsOneWidget);
    expect(find.textContaining('12.34'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    expect([...api.calls, ...api.reads], isEmpty);
    await tap(t, '按原内容重试');
    expect(find.text('按原内容重试'), findsNothing);
    expect(find.text('已记入账本 · 本机记录待清理'), findsOneWidget);
    expect(store.record, _record);
    store.failClear = false;
    await tap(t, '重试清理');
    expect(store.record, isNull);
    expect(api.calls, ['/transactions']);
    expect(api.writes, first.writes);
    expect(api.reads.where((path) => path.startsWith('/ai/')), isEmpty);
  });

  const suggestion = {
    'source': 'history',
    'account_id': 'b',
    'category_id': 'd',
    'count': 3,
  };

  test('推荐需可验证且与原选择一致，换账户不能绕过识别时的账户校验', () async {
    final options = await AiQuickEntry(
      _Api(),
      () {},
      MemoryPendingWriteStore(),
    ).choices();
    final matching = {...suggestion, 'account_id': 'a', 'category_id': 'c'};
    QuickCandidate candidate(Object hint) =>
        QuickCandidate({...valid, 'suggestion': hint});
    expect(candidate(matching).automatic(options, 'a', 1234), isTrue);
    for (final hint in [
      {...matching, 'source': 'unknown'},
      {...matching, 'count': 1},
      {...matching, 'category_id': 'd'},
      {...matching, 'account_id': 'b'},
      'bad',
    ]) {
      expect(candidate(hint).automatic(options, 'a', 1234), isFalse);
    }
    for (final pair in [('b', 'a'), ('a', 'missing')]) {
      expect(
        () => candidate(suggestion).transaction(
          options,
          pair.$1,
          targetAccount: pair.$2,
          type: 'expense',
          amount: '12.34',
          day: '2024-02-29',
          category: 'd',
          remark: '午饭',
        ),
        throwsFormatException,
      );
    }
  });

  testWidgets('推荐冲突中止自动记账，采用后记住原商户，偏好失败不重记', (t) async {
    final api = _Api()
      ..result = {...valid, 'suggestion': suggestion}
      ..failPreference = true;
    await _open(t, api);
    await tap(t, '自动记一笔');
    await t.enterText(find.byType(TextField).last, '50');
    await tap(t, '识别并记账');
    expect(api.writes, isEmpty);
    expect(find.text('历史 3 笔 · 零钱 / 购物'), findsOneWidget);
    await tap(t, '采用推荐');
    await t.enterText(find.byType(TextField).last, '改了备注');
    await tap(t, '记住这家');
    await tap(t, '确认记账');
    expect(api.writes.single['remark'], '改了备注');
    expect(api.writes.single['account_id'], 'b');
    expect(api.writes.single['category_id'], 'd');
    expect(api.preferences.single, {
      'action': 'remember',
      'merchant': '午饭',
      'type': 'expense',
      'account_id': 'b',
      'category_id': 'd',
    });
    expect(find.textContaining('已记入账本 · ¥12.34，商户偏好未保存'), findsOneWidget);
    expect(find.text('确认记账'), findsNothing);
  });

  testWidgets('显式忘记只带原商户和方向，可自行改账户分类', (t) async {
    final api = _Api()
      ..result = {
        ...valid,
        'suggestion': {...suggestion, 'source': 'remembered', 'count': 1},
      };
    await _open(t, api);
    await tap(t, '识别并核对');
    await tap(t, '忘记');
    expect(api.preferences.single, {
      'action': 'forget',
      'merchant': '午饭',
      'type': 'expense',
    });
    expect(find.text('采用推荐'), findsNothing);
    await tap(t, '现金');
    await tap(t, '零钱');
    await tap(t, '餐饮');
    await tap(t, '购物');
    await tap(t, '确认记账');
    expect(api.writes.single['account_id'], 'b');
    expect(api.writes.single['category_id'], 'd');
    expect(api.preferences, hasLength(1));
  });

  testWidgets('未知结果仅重试交易，即使勾选也不写偏好', (t) async {
    final api = _Api()..incomplete = true;
    await _open(t, api);
    await tap(t, '识别并核对');
    await tap(t, '记住这家');
    await tap(t, '确认记账');
    api.incomplete = false;
    await tap(t, '按原内容重试');
    expect(api.preferences, isEmpty);
    expect(api.writes.last, same(api.writes.first));
  });

  testWidgets('提交成功前切换账本，不写偏好', (t) async {
    final api = _Api()..saving = Completer<void>();
    await _open(t, api);
    await tap(t, '识别并核对');
    await tap(t, '记住这家');
    final button = find.text('确认记账');
    await t.ensureVisible(button);
    await t.pumpAndSettle();
    await t.tap(button);
    await t.pump();
    expect(api.writes, hasLength(1));
    ProviderScope.containerOf(
      t.element(button),
      listen: false,
    ).read(ledgerSessionRevisionProvider.notifier).bump();
    api.saving!.complete();
    await t.pumpAndSettle();
    expect(api.preferences, isEmpty);
  });

  const channel = MethodChannel('personal_ledger/shared_receipt');
  Future<void> share(
    WidgetTester t,
    _Api api,
    Future<Uint8List?> Function() take, {
    bool enabled = true,
    PendingWriteStore? store,
  }) async {
    final messenger = t.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      expect(call.method, 'takeImage');
      return take();
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await t.pumpWidget(
      ProviderScope(
        overrides: [
          ledgerApiClientProvider.overrideWithValue(api),
          pendingWriteStoreProvider('quick_entry')
              .overrideWithValue(store ?? MemoryPendingWriteStore()),
        ],
        child: MaterialApp(
          home: SmartQuickLedgerPage(takeSharedImage: enabled),
        ),
      ),
    );
    await t.pumpAndSettle();
  }

  testWidgets('冷启动分享先核对存储，拦截图片和模型，人工查账确认后才清除', (t) async {
    final store = MemoryPendingWriteStore(_record);
    final api = _Api();
    await share(t, api, () async => Uint8List(0), store: store);
    expect(find.text('请先核对上一笔提交结果，再重新分享图片'), findsOneWidget);
    expect(find.byType(BottomSheet), findsNothing);
    await tap(t, 'AI 识别 · 文字、拍照或选图');
    await tap(t, '已查账，结束核对');
    await tap(t, '取消');
    expect(store.record, _record);
    await tap(t, '已查账，结束核对');
    await tap(t, '已核对，结束');
    expect(store.record, isNull);
    expect(api.calls, isEmpty);
    expect(api.reads.where((path) => path.startsWith('/ai/')), isEmpty);
  });

  testWidgets('分享通道异常可继续普通快记', (t) async {
    final api = _Api();
    await share(t, api, () async => throw PlatformException(code: 'bad_image'));
    expect(find.text('无法读取分享图片，请重新选择'), findsOneWidget);
    expect(api.calls, isEmpty);
    await tap(t, 'AI 识别 · 文字、拍照或选图');
    expect(find.text('自动记一笔'), findsOneWidget);
  });

  testWidgets('分享返回时已有结果不明的交易，不覆盖原请求', (t) async {
    final api = _Api()..incomplete = true;
    final data = Completer<Uint8List?>();
    await share(t, api, () => data.future);
    final repo = ProviderScope.containerOf(
      t.element(find.byType(SmartQuickLedgerPage)),
      listen: false,
    ).read(aiQuickEntryProvider);
    final body = <String, dynamic>{
      'type': 'expense',
      'account_id': 'a',
      'category_id': 'c',
      'remark': '午饭',
      'amount': 12.34,
      'transaction_date': '2024-02-29',
      'idempotency_key': 'frozen',
    };
    await expectLater(repo.save(body), throwsFormatException);
    data.complete(Uint8List(0));
    await t.pumpAndSettle();
    expect(repo.pending, equals(body));
    expect(repo.pending, same(api.writes.single));
    expect(find.text('请先核对上一笔提交结果，再重新分享图片'), findsOneWidget);
    expect(find.byType(BottomSheet), findsNothing);
    expect(api.calls, ['/transactions']);
  });

  testWidgets('普通打开不读系统分享', (t) async {
    var calls = 0;
    await share(t, _Api(), () async {
      calls++;
      return null;
    }, enabled: false);
    expect(calls, 0);
  });

  for (final exit in [true, false]) {
    testWidgets('分享迟到后丢弃，退出=$exit', (t) async {
      final data = Completer<Uint8List?>();
      var calls = 0;
      await share(t, _Api(), () {
        calls++;
        return data.future;
      });
      if (exit) {
        await t.pumpWidget(const SizedBox());
      } else {
        ProviderScope.containerOf(
          t.element(find.byType(SmartQuickLedgerPage)),
          listen: false,
        ).read(ledgerSessionRevisionProvider.notifier).bump();
      }
      data.complete(Uint8List(0));
      await t.pumpAndSettle();
      expect(calls, 1);
      expect(find.byType(SnackBar), findsNothing);
      expect(find.byType(BottomSheet), findsNothing);
    });
  }

  testWidgets('系统分享只消费一次，预览后点击才发送且必须手动确认', (t) async {
    final api = _Api();
    final bytes = await t.runAsync(() async {
      final recorder = ui.PictureRecorder();
      ui.Canvas(recorder).drawColor(Colors.blue, ui.BlendMode.src);
      final picture = recorder.endRecording();
      final image = await picture.toImage(40, 20);
      final result = await image.toByteData(format: ui.ImageByteFormat.png);
      image.dispose();
      picture.dispose();
      return result!.buffer.asUint8List();
    });
    var calls = 0;
    await share(t, api, () async {
      calls++;
      return bytes;
    });
    for (var i = 0; i < 50 && find.byType(Image).evaluate().isEmpty; i++) {
      await t.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 10)),
      );
      await t.pumpAndSettle();
    }
    expect(calls, 1);
    expect(find.byType(Image), findsOneWidget);
    expect(find.text('自动记一笔'), findsNothing);
    await tap(t, '模型');
    await tap(t, '测试 · 模型 A');
    await tap(t, '记入账户');
    await tap(t, '现金');
    expect(api.calls, isEmpty);
    await tap(t, '识别并核对');
    expect(api.calls, ['/ai/quick-entry/recognize']);
    expect(api.input!['image_data_url'], startsWith('data:image/png;base64,'));
    expect(find.text('确认记账'), findsOneWidget);
  });

  testWidgets('首次配置直达模型设置，保存后返回快记，不请求报告或自动识别', (t) async {
    t.view.physicalSize = const Size(320, 568);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    final api = _Api()..configured = false;
    final router = GoRouter(
      routes: [
        GoRoute(
          path: '/',
          builder: (_, _) => const Scaffold(body: AiQuickButton()),
        ),
        GoRoute(
          path: AppRoutePaths.aiReports,
          builder: (_, state) => AIReportsPage(
            providersOnly: state.uri.queryParameters['view'] == 'providers',
          ),
        ),
      ],
    );
    addTearDown(router.dispose);
    await t.pumpWidget(
      ProviderScope(
        overrides: [
          ledgerApiClientProvider.overrideWithValue(api),
          pendingWriteStoreProvider('quick_entry')
              .overrideWithValue(MemoryPendingWriteStore()),
        ],
        child: MaterialApp.router(
          routerConfig: router,
          theme: ThemeData.dark(),
        ),
      ),
    );
    await t.pumpAndSettle();
    await tap(t, 'AI 识别 · 文字、拍照或选图');
    await tap(t, '添加或启用 AI 模型');
    expect(find.text('AI 设置'), findsOneWidget);
    expect(find.text('财务报告'), findsNothing);
    await tap(t, '添加方式');
    await t.ensureVisible(find.byTooltip('选择模型'));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('选择模型'));
    await t.pumpAndSettle();
    await tap(t, 'deepseek-v4-flash');
    await t.enterText(
      find.byKey(const ValueKey('ai-provider-api-key')),
      'fixture',
    );
    await tap(t, '保存方式');
    expect(api.input?['model'], 'deepseek-v4-flash');
    await t.pageBack();
    await t.pumpAndSettle();
    expect(find.text('识别并核对'), findsOneWidget);
    expect(api.calls, ['/ai/providers']);
    expect(t.takeException(), isNull);
  });

  test('严格十进制整分与上限', () {
    expect(quickCents('0.01'), 1);
    expect(quickCents('0.29'), 29);
    expect(quickCents('12.3'), 1230);
    expect(quickLimit('10000.00'), 1000000);
    for (final v in [
      '',
      '0',
      '-1',
      '1.000',
      '1e2',
      'NaN',
      '1,000',
      ' 12',
      '+2',
      '0.001',
      '90071992547409.92',
    ]) {
      expect(quickCents(v), isNull, reason: v);
    }
    expect(quickLimit('10000.01'), isNull);
  });

  test('每个自动门槛独立失效时均禁止自动入账', () async {
    final options = await AiQuickEntry(
      _Api(),
      () {},
      MemoryPendingWriteStore(),
    ).choices();
    bool allowed(Map<String, dynamic> data, [int? limit = 1234]) =>
        QuickCandidate(data).automatic(options, 'a', limit);
    expect(allowed(valid), isTrue);
    for (final limit in [null, 0, 1233, 1000001]) {
      expect(allowed(valid, limit), isFalse);
    }
    for (final field in valid.keys) {
      expect(allowed({...valid}..remove(field)), isFalse, reason: field);
    }
    for (final entry in <String, List<Object>>{
      'type': ['transfer', 'other'],
      'amount': ['0', '12.341', '12.35', 12.34],
      'transaction_date': [
        '2025-02-29',
        '2024-13-01',
        '2024-02-29T00:00:00Z',
        '0000-01-01',
      ],
      'account_id': ['b'],
      'category_id': ['missing', ''],
      'currency': ['USD'],
      'auto_eligible': ['true', false, 1],
      'confidence': [.949, 1.01, double.nan, '1'],
      'duplicate': [true, 0, 'false'],
      'warnings': [
        ['风险'],
        '',
      ],
      'entry_key': ['', ' ', 'x' * 129],
    }.entries) {
      for (final v in entry.value) {
        expect(
          allowed({...valid, entry.key: v}),
          isFalse,
          reason: '${entry.key} $v',
        );
      }
    }
  });

  test('图片重新编码为限像素 PNG，识别正文互斥，拒绝超长内容', () async {
    final recorder = ui.PictureRecorder();
    ui.Canvas(recorder).drawColor(Colors.blue, ui.BlendMode.src);
    final picture = recorder.endRecording();
    final image = await picture.toImage(2000, 600);
    final data = await image.toByteData(format: ui.ImageByteFormat.png);
    final png = await quickPng(data!.buffer.asUint8List());
    expect(ByteData.sublistView(png).getUint32(16), 1600);
    picture.dispose();
    image.dispose();
    final api = _Api();
    final repo = AiQuickEntry(api, () {}, MemoryPendingWriteStore());
    await repo.recognize('p', 'a', image: png);
    expect(api.input!['image_data_url'], startsWith('data:image/png;base64,'));
    expect(api.input!.containsKey('text'), isFalse);
    await expectLater(
      repo.recognize('p', 'a', image: png, text: 'x'),
      throwsFormatException,
    );
    await expectLater(
      repo.recognize('p', 'a', image: Uint8List(4194305)),
      throwsFormatException,
    );
    await expectLater(
      repo.recognize('p', 'a', text: '测' * 2049),
      throwsFormatException,
    );
    expect(api.calls, hasLength(1));
  });

  testWidgets('窄屏暗色大字，测试不发送正文，默认审核可改金额，原日入账', (t) async {
    final api = _Api();
    await _open(t, api);
    await tap(t, '测试识图');
    expect(api.input, {'provider_id': 'p', 'kind': 'image'});
    await tap(t, '识别并核对');
    expect(api.input, {
      'provider_id': 'p',
      'expected_provider_updated_at': '2026-01-01T00:00:00Z',
      'account_id': 'a',
      'text': '午饭 12.34',
    });
    expect(api.writes, isEmpty);
    await t.enterText(find.byType(TextField).first, '0.29');
    await tap(t, '确认记账');
    expect(api.writes.single, {
      'type': 'expense',
      'amount': .29,
      'account_id': 'a',
      'category_id': 'c',
      'transaction_date': '2024-02-29',
      'remark': '午饭',
      'idempotency_key': 'quick:123',
    });
    expect(t.takeException(), isNull);
  });

  testWidgets('开启须填上限，超时不写，未知结果重新打开仅按原请求重试', (t) async {
    final api = _Api()..timeout = true;
    await _open(t, api);
    await tap(t, '自动记一笔');
    await tap(t, '识别并记账');
    expect(api.calls, isEmpty);
    await t.enterText(find.byType(TextField).last, '12.34');
    await tap(t, '识别并记账');
    expect(api.writes, isEmpty);
    expect(find.text('识别超时'), findsOneWidget);
    api.timeout = false;
    api.failure = const ApiException(message: '网络失败');
    await tap(t, '识别并记账');
    expect(api.writes, hasLength(1));
    expect(find.byType(TextField), findsNothing);
    await t.binding.handlePopRoute();
    await t.pumpAndSettle();
    await tap(t, 'AI 识别 · 文字、拍照或选图');
    api.failure = null;
    await tap(t, '按原内容重试');
    expect(api.writes.last, same(api.writes.first));
    expect(api.writes, hasLength(2));
    await tap(t, 'AI 识别 · 文字、拍照或选图');
    expect(find.text('识别并核对'), findsOneWidget);
  });

  testWidgets('重复阻止提交，隐藏分类可改', (t) async {
    final api = _Api()..result = {...valid, 'duplicate': true};
    await _open(t, api);
    await tap(t, '自动记一笔');
    await t.enterText(find.byType(TextField).last, '50');
    await tap(t, '识别并记账');
    expect(find.text('确认记账'), findsNothing);
    await tap(t, '返回修改');
    expect(find.text('识别并核对'), findsOneWidget);
    await tap(t, '自动记一笔');
    await t.enterText(find.byType(TextField).last, '50');
    api.result = {...valid, 'category_id': 'hidden'};
    await tap(t, '识别并记账');
    expect(api.writes, isEmpty);
    await tap(t, '分类');
    await tap(t, '餐饮');
    await tap(t, '确认记账');
    expect(api.writes.single['category_id'], 'c');
  });

  testWidgets('重复点击只发一次，账本变更后丢弃迟到结果', (t) async {
    final api = _Api()..delay = Completer<void>();
    await _open(t, api);
    await tap(t, '自动记一笔');
    await t.enterText(find.byType(TextField).last, '50');
    final button = find.text('识别并记账');
    await t.ensureVisible(button);
    await t.pumpAndSettle();
    await t.tap(button);
    await t.tap(button);
    await t.pump();
    expect(api.calls, hasLength(1));
    ProviderScope.containerOf(
      t.element(button),
      listen: false,
    ).read(ledgerSessionRevisionProvider.notifier).bump();
    await t.pump();
    api.delay!.complete();
    await t.pumpAndSettle();
    expect(api.writes, isEmpty);
    expect(find.text('账本已变更，请重新打开'), findsOneWidget);
  });

  testWidgets('明确拒绝保留审核编辑，交易响应不完整锁定原请求', (t) async {
    final api = _Api()
      ..failure = const ApiException(statusCode: 400, message: '金额错误');
    await _open(t, api);
    await tap(t, '识别并核对');
    await t.enterText(find.byType(TextField).first, '4.05');
    await tap(t, '确认记账');
    expect(find.text('金额错误'), findsOneWidget);
    expect(find.text('4.05'), findsOneWidget);
    api.failure = null;
    api.incomplete = true;
    await tap(t, '确认记账');
    expect(find.text('按原内容重试'), findsOneWidget);
    expect(find.textContaining('已记入账本'), findsNothing);
    expect(api.writes.last['amount'], 4.05);
  });

  testWidgets('关闭后迟到的识别结果无法自动提交', (t) async {
    final api = _Api()..delay = Completer<void>();
    await _open(t, api);
    await tap(t, '自动记一笔');
    await t.enterText(find.byType(TextField).last, '50');
    final button = find.text('识别并记账');
    await t.ensureVisible(button);
    await t.pumpAndSettle();
    await t.tap(button);
    await t.pump();
    await t.binding.handlePopRoute();
    await t.pumpAndSettle();
    api.delay!.complete();
    await t.pumpAndSettle();
    expect(api.calls, hasLength(1));
    expect(api.writes, isEmpty);
  });
}
