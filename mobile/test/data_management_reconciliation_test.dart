import 'dart:async';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/data_management/data/data_management_repository.dart';
import 'package:personal_ledger/features/data_management/data/reconciliation.dart';
import 'package:personal_ledger/features/data_management/presentation/reconciliation_page.dart';
import 'package:personal_ledger/features/data_management/presentation/data_management_page.dart';

const _path = '/imports/transactions/batch/reconciliation';
const _entry = {
  'account': '日常',
  'amount': 1.01,
  'transaction_date': '2026-01-02',
  'remark': '商店',
};
Map<String, Object> _line(int row, String state) => {
  ..._entry,
  'type': 'expense',
  'row': row,
  'state': state,
  'matches': [
    if (state == 'review' || state == 'different')
      {
        ..._entry,
        'amount': state == 'review' ? 1.01 : 2.99,
        'id': 'tx',
        'linkable': state == 'review',
      },
  ],
};
final _batch = {
  'id': 'batch',
  'format': 'alipay',
  'status': 'validated',
  'total_rows': 41,
  'valid_rows': 41,
  'rows': [_line(1, 'review')],
};
final _preview = TransactionImportPreview.fromJson(_batch);
final _done = {
  ..._batch,
  'status': 'committed',
  'created_rows': 40,
  'linked_rows': 1,
  'duplicate_rows': 0,
};

class _Client implements ApiClient {
  Object? failure, readFailure;
  bool showPreview = false;
  String state = 'review';
  Object response = _done;
  Completer<void>? reading, writing;
  String revision = 'v1';
  final writes = <Object?>[];
  final offsets = <int>[];
  @override
  Future<T?> get<T>(
    String path, {
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    if (path.startsWith('/backup/')) return null;
    if (path == '/imports/transactions') {
      return fromJsonT!({
        'list': [_batch],
      });
    }
    if (path == '/imports/transactions/batch') {
      return fromJsonT!(showPreview ? _batch : _done);
    }
    expect(path, _path);
    expect(queryParameters?['limit'], 40);
    final offset = queryParameters!['offset'] as int;
    offsets.add(offset);
    await reading?.future;
    if (readFailure != null) throw readFailure!;
    return {
      'id': 'batch',
      'revision': revision,
      'total': 41,
      'review_rows': 1,
      'new_rows': 40,
      'duplicate_rows': 0,
      'invalid_rows': 0,
      'offset': offset,
      'rows': [
        for (int i = offset; i < (offset == 0 ? 40 : 41); i++)
          _line(i + 1, i == 0 ? state : 'new'),
      ],
    } as T;
  }

  @override
  Future<T?> post<T>(
    String path, {
    Object? data,
    Map<String, dynamic>? queryParameters,
    Options? options,
    T Function(Object?)? fromJsonT,
  }) async {
    expect(path, _path);
    writes.add(data);
    await writing?.future;
    if (failure != null) throw failure!;
    return response as T;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

Future<void> _tap(WidgetTester t, Finder finder) async {
  await t.ensureVisible(finder.first);
  await t.pumpAndSettle();
  await t.tap(finder.first);
  await t.pumpAndSettle();
}

Future<ProviderContainer> _open(WidgetTester t, _Client client) async {
  t.view.devicePixelRatio = 1;
  t.view.physicalSize = const Size(320, 600);
  addTearDown(t.view.resetDevicePixelRatio);
  addTearDown(t.view.resetPhysicalSize);
  final container = ProviderContainer(
    overrides: [ledgerApiClientProvider.overrideWithValue(client)],
  );
  addTearDown(container.dispose);
  await t.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp(
        theme: ThemeData.dark(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context)
              .copyWith(textScaler: const TextScaler.linear(1.5)),
          child: child!,
        ),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                final result = await Navigator.push<TransactionImportPreview>(
                  context,
                  MaterialPageRoute(
                    builder: (_) => ReconciliationPage(
                      batch: _preview,
                      repository: container.read(reconciliationProvider),
                    ),
                  ),
                );
                if (result != null && context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: Text('关联结果 ${result.linkedRows}')),
                  );
                }
              },
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    ),
  );
  await t.tap(find.text('打开'));
  await t.pump();
  await t.pump(const Duration(milliseconds: 500));
  if (client.reading == null) await t.pumpAndSettle();
  return container;
}

Future<void> _confirm(WidgetTester t) async {
  await _tap(t, find.text('关联原交易'));
  await _tap(t, find.text('确认导入'));
}

void main() {
  testWidgets('原导入入口完成逐笔对账并显示返回统计', (t) async {
    final client = _Client()..showPreview = true;
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(360, 900);
    addTearDown(t.view.resetDevicePixelRatio);
    addTearDown(t.view.resetPhysicalSize);
    await t.pumpWidget(
      ProviderScope(
        overrides: [ledgerApiClientProvider.overrideWithValue(client)],
        child: const MaterialApp(home: DataManagementPage()),
      ),
    );
    await t.pumpAndSettle();
    await _tap(t, find.text('逐笔对账'));
    await _confirm(t);
    await _tap(t, find.text('提交入账'));
    expect(find.textContaining('新增 40 笔 · 关联 1 笔 · 本次跳过 0 笔'), findsOneWidget);
    expect(client.writes, hasLength(1));
  });
  testWidgets('金额差异突出显示，仅允许跳过或另记', (t) async {
    final client = _Client()..state = 'different';
    await _open(t, client);
    expect(find.textContaining('支出 ¥1.01'), findsWidgets);
    expect(find.textContaining('金额不同'), findsOneWidget);
    expect(find.text('已有 ¥2.99'), findsOneWidget);
    expect(find.text('关联原交易'), findsNothing);
    await _tap(t, find.text('另记一笔'));
    await _tap(t, find.text('确认导入'));
    await t.pageBack();
    await t.pumpAndSettle();
    expect(find.text('逐笔对账'), findsOneWidget);
    expect(client.writes, isEmpty);
  });
  testWidgets('错批次回执不作为成功，重新进入先查询结果', (t) async {
    final client = _Client()..response = {..._done, 'id': 'other'};
    await _open(t, client);
    await _confirm(t);
    await _tap(t, find.text('提交入账'));
    expect(find.text('查询结果'), findsOneWidget);
    await t.pageBack();
    await t.pumpAndSettle();
    await _tap(t, find.text('打开'));
    await _tap(t, find.text('查询结果'));
    expect(client.offsets, [0]);
    expect(client.writes, hasLength(1));
    expect(find.text('关联结果 1'), findsOneWidget);
  });
  test('严格整分，跨行禁止重复关联，差异不可关联，默认新增无需提交', () {
    final choices = BillChoices((
      revision: 'r',
      total: 4,
      review: 3,
      fresh: 1,
      duplicate: 0,
      invalid: 0,
    ));
    final a = BillRow(_line(1, 'review')),
        b = BillRow(_line(2, 'review')),
        c = BillRow(_line(3, 'different')),
        d = BillRow(_line(4, 'new'));
    expect(a.money, '¥1.01');
    expect(c.matches.single.money, '¥2.99');
    expect(
      () => BillRow({..._line(1, 'review'), 'amount': 1.011}),
      throwsFormatException,
    );
    expect(() => BillRow(_line(1, 'unknown')), throwsA(anything));
    expect(choices.toJson, throwsFormatException);
    choices.choose(a, BillAction.link, 'tx');
    expect(
      () => choices.choose(b, BillAction.link, 'tx'),
      throwsFormatException,
    );
    expect(
      () => choices.choose(c, BillAction.link, 'tx'),
      throwsFormatException,
    );
    choices.choose(a, BillAction.create);
    choices.choose(b, BillAction.link, 'tx');
    choices.choose(c, BillAction.skip);
    choices.choose(d, BillAction.skip);
    expect(choices.skipped, 2);
    choices.choose(d, BillAction.create);
    expect(choices.toJson()['decisions'], [
      {'row': 1, 'action': 'create'},
      {'row': 2, 'action': 'link', 'transaction_id': 'tx'},
      {'row': 3, 'action': 'skip'},
    ]);
  });
  testWidgets('暗色大字跨页保留选择，返回修改无写入，连点只提交一次', (t) async {
    final client = _Client()..writing = Completer();
    await _open(t, client);
    expect(t.widget<FilledButton>(find.byType(FilledButton)).onPressed, isNull);
    await _tap(t, find.text('关联原交易'));
    await _tap(t, find.byTooltip('下一页'));
    await _tap(t, find.textContaining('第 41 行'));
    await _tap(t, find.text('本次跳过'));
    await _tap(t, find.byTooltip('上一页'));
    expect(find.textContaining('已选关联'), findsOneWidget);
    await _tap(t, find.text('确认导入'));
    expect(find.textContaining('本次跳过 1 笔'), findsOneWidget);
    await _tap(t, find.text('返回修改'));
    expect(client.writes, isEmpty);
    await _tap(t, find.byTooltip('下一页'));
    if (find.text('新增').evaluate().isEmpty) {
      await _tap(t, find.textContaining('第 41 行'));
    }
    await _tap(t, find.text('新增'));
    await _tap(t, find.text('确认导入'));
    await t.tap(find.text('提交入账'));
    await t.tap(find.text('提交入账'));
    expect(client.writes, [
      {
        'revision': 'v1',
        'decisions': [
          {'row': 1, 'action': 'link', 'transaction_id': 'tx'},
        ],
      },
    ]);
    client.writing!.complete();
    await t.pumpAndSettle();
    expect(find.text('关联结果 1'), findsOneWidget);
  });
  testWidgets('翻页版本变化作废选择，重读从首页开始', (t) async {
    final client = _Client();
    await _open(t, client);
    await _tap(t, find.text('关联原交易'));
    client.revision = 'v2';
    await _tap(t, find.byTooltip('下一页'));
    await _tap(t, find.text('重新读取'));
    expect(client.offsets, [0, 40, 0]);
    expect(find.textContaining('还有 1 笔'), findsOneWidget);
  });
  testWidgets('未知结果只查批次，不重复提交', (t) async {
    final client = _Client()..failure = TimeoutException('timeout');
    await _open(t, client);
    await _confirm(t);
    await _tap(t, find.text('提交入账'));
    await _tap(t, find.text('查询结果'));
    expect(client.writes, hasLength(1));
    expect(find.text('关联结果 1'), findsOneWidget);
  });
  testWidgets('冲突重新核对，旧服务提示升级，不降级提交', (t) async {
    final client = _Client()
      ..failure = const ApiException(message: '', statusCode: 409);
    await _open(t, client);
    await _confirm(t);
    await _tap(t, find.text('提交入账'));
    expect(find.textContaining('已变化'), findsOneWidget);
    client.readFailure = const ApiException(message: '', statusCode: 404);
    await _tap(t, find.text('重新读取'));
    expect(find.textContaining('升级'), findsOneWidget);
    expect(client.writes, hasLength(1));
  });
  for (final close in [true, false]) {
    testWidgets('读取迟到，${close ? '关闭' : '切换会话'}后不显示账单', (t) async {
      final client = _Client()..reading = Completer();
      final container = await _open(t, client);
      if (close) {
        await t.pageBack();
      } else {
        container.read(ledgerSessionRevisionProvider.notifier).bump();
      }
      client.reading!.complete();
      await t.pumpAndSettle();
      expect(find.textContaining('商店'), findsNothing);
      expect(client.writes, isEmpty);
    });
  }
  testWidgets('恢复账本后丢弃旧提交回执', (t) async {
    final client = _Client()..writing = Completer();
    final container = await _open(t, client);
    await _confirm(t);
    await t.tap(find.text('提交入账'));
    container.read(ledgerDataRevisionProvider.notifier).bump();
    client.writing!.complete();
    await t.pumpAndSettle();
    expect(find.textContaining('账本已切换'), findsOneWidget);
    expect(find.textContaining('关联结果'), findsNothing);
  });
}
