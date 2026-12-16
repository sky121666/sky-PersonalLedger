import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/budgets/application/budget_revision_amount.dart';
import 'package:personal_ledger/features/budgets/application/budget_revision_controller.dart';
import 'package:personal_ledger/features/budgets/data/budget_repository.dart';
import 'package:personal_ledger/features/budgets/presentation/budget_page.dart';
import 'package:personal_ledger/features/categories/application/category_controller.dart';
import 'package:personal_ledger/features/categories/data/category_repository.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';

void main() {
  test('预算金额允许省略整数位但仍保留精确分值', () {
    expect(parseBudgetRevisionAmount('.29'), 0.29);
  });

  test('未知额度保留 null，不能转换为零额度', () {
    final response = BudgetListResponse.fromJson(_list(unknown: true));
    expect(response.totalBudget!.amount, isNull);
    expect(response.totalBudget!.remaining, isNull);
    expect(response.totalBudget!.percentage, isNull);
    expect(response.totalBudget!.spent, 120);
  });

  test('嵌套 metadata 和未来 scope 的 latest_revision 保留原值', () {
    final response = BudgetListResponse.fromJson(_list(unknown: true));
    expect(response.metadata!.currentMonth, '2098-12');
    expect(response.metadata!.nextMonth, '2099-01');
    expect(response.metadata!.monthTimezone, 'Local');
    expect(response.metadata!.supportsRevisions, isTrue);
    expect(response.scope()!.latestRevision, 4);
    expect(response.scope()!.revision, 0);
  });

  for (final token in [null, -1, 1.5, 'invalid', '4']) {
    test('新契约不能把无效 scope token $token 猜成零', () {
      final list = _list();
      (list['total_budget'] as Map<String, dynamic>)['latest_revision'] = token;
      expect(
        () => BudgetListResponse.fromJson(list),
        throwsA(isA<FormatException>()),
      );
    });
  }

  test('新契约缺失 scope token 时拒绝读取可写预算', () {
    final list = _list();
    (list['total_budget'] as Map<String, dynamic>).remove('latest_revision');
    expect(
      () => BudgetListResponse.fromJson(list),
      throwsA(isA<FormatException>()),
    );
  });

  testWidgets('总预算未知时展示未知额度并保留真实已用金额', (tester) async {
    await _pumpPage(tester, _list(unknown: true));
    expect(find.textContaining('额度未知'), findsWidgets);
    expect(find.text('¥120.00'), findsWidgets);
    expect(find.text('¥0.00'), findsNothing);
    expect(find.text('0%'), findsNothing);
  });

  testWidgets('未选择后端生效月份时不能提交预算', (tester) async {
    final requests = await _pumpPage(tester, _list());
    await tester.tap(find.byKey(const ValueKey('budget-total-edit')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), '3500');
    await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
    await tester.pumpAndSettle();

    expect(requests.where((request) => request.method == 'POST'), isEmpty);
    expect(find.text('请选择生效月份'), findsOneWidget);
  });

  testWidgets('没有新契约能力时不静默调用旧写接口', (tester) async {
    final legacy = _list()..remove('metadata');
    final requests = await _pumpPage(tester, legacy);
    await tester.tap(find.byKey(const ValueKey('budget-total-edit')));
    await tester.pumpAndSettle();
    if (find.byType(TextFormField).evaluate().isNotEmpty) {
      await tester.enterText(find.byType(TextFormField), '3500');
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();
    }

    expect(requests.where((request) => request.method == 'POST'), isEmpty);
    expect(find.textContaining('服务器暂不支持按月预算'), findsOneWidget);
  });

  testWidgets('明确选择后端下月并确认后提交完整版本和原 scope token', (tester) async {
    final requests = await _pumpPage(tester, _list(unknown: true));
    await _openTotal(tester);
    await _chooseMonth(tester, '下月（2099-01）');
    await tester.enterText(find.byType(TextFormField), '3500');
    await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
    await tester.pumpAndSettle();

    expect(requests.where((request) => request.method == 'POST'), isEmpty);
    expect(find.textContaining('2099-01 起生效'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, '确认生效'));
    await tester.pumpAndSettle();

    final writes = requests
        .where((request) => request.method == 'POST')
        .toList();
    expect(writes, hasLength(1));
    expect(writes.single.path, '/budgets/revisions');
    expect(writes.single.data, {
      'effective_month': '2099-01',
      'expected_revision': 4,
      'amount': 3500.0,
      'alert_threshold': 80,
      'is_active': true,
    });
    final postIndex = requests.indexOf(writes.single);
    expect(requests[postIndex - 1].method, 'GET');
    expect(requests[postIndex - 1].path, '/budgets');
    expect(find.textContaining('预算已确认从 2099-01 起生效'), findsOneWidget);
  });

  for (final input in [
    '1.000000001',
    '70368744177664.01',
    '90071992547409.91',
  ]) {
    testWidgets('预算原始金额 $input 不能经 double 舍入后进入确认', (tester) async {
      final requests = await _pumpPage(tester, _list());
      await _openTotal(tester);
      await _chooseMonth(tester, '下月（2099-01）');
      await tester.enterText(find.byType(TextFormField), input);
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();

      expect(find.byType(TextFormField), findsOneWidget);
      expect(find.widgetWithText(FilledButton, '确认生效'), findsNothing);
      expect(requests.where((request) => request.method == 'POST'), isEmpty);
      expect(tester.takeException(), isNull);
    });
  }

  for (final entry in {
    '.29': 0.29,
    '0.29': 0.29,
    '250.25': 250.25,
    '70368744177664.00': 70368744177664.0,
  }.entries) {
    testWidgets('可无损表示的预算金额 ${entry.key} 保持原值提交', (tester) async {
      final requests = await _pumpPage(tester, _list());
      await _openTotal(tester);
      await _chooseMonth(tester, '下月（2099-01）');
      await tester.enterText(find.byType(TextFormField), entry.key);
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, '确认生效'));
      await tester.pumpAndSettle();

      final writes = requests.where((request) => request.method == 'POST');
      expect(writes, hasLength(1));
      expect(writes.single.data['amount'], entry.value);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('现行设置明确标为试算，已停用不显示零额度或进度', (tester) async {
    await _pumpPage(tester, _list());
    expect(find.text('按当前额度试算'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    final inactive = _list(unknown: true);
    (inactive['total_budget'] as Map<String, dynamic>)['scope_basis'] =
        'inactive';
    await _pumpPage(tester, inactive);
    expect(find.text('已停用'), findsWidgets);
    expect(find.text('¥120.00'), findsWidgets);
    expect(find.text('¥0.00'), findsNothing);
    expect(find.text('0%'), findsNothing);
  });

  for (final code in [40916, 40917]) {
    testWidgets('版本冲突 $code 友好显示且不降级或自动重试', (tester) async {
      final requests = await _pumpPage(
        tester,
        _list(),
        onPost: (request, handler) => handler.reject(
          DioException(
            requestOptions: request,
            response: Response(
              requestOptions: request,
              statusCode: 409,
              data: {'code': code, 'message': 'synthetic conflict'},
            ),
            type: DioExceptionType.badResponse,
          ),
        ),
      );
      await _submitTotal(tester, month: '本月（2098-12）');
      expect(
        requests.where((request) => request.method == 'POST'),
        hasLength(1),
      );
      expect(requests.any((request) => request.method == 'DELETE'), isFalse);
      expect(
        find.textContaining(code == 40916 ? '预算已在其他位置更新' : '该预算已启用按月版本'),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('budget-revision-retry')), findsNothing);
    });
  }

  testWidgets('LegacyTrialMonth 的当月试算不因已有未来版本而变为记录额度', (tester) async {
    final list = _list();
    (list['total_budget'] as Map<String, dynamic>)['latest_revision'] = 1;
    final requests = await _pumpPage(tester, list);
    expect(find.text('按当前额度试算'), findsOneWidget);
    expect(find.text('¥880.00'), findsWidgets);
    await _submitTotal(tester, month: '下月（2099-01）');
    final write = requests.singleWhere((request) => request.method == 'POST');
    expect((write.data as Map)['expected_revision'], 1);
    expect((write.data as Map)['effective_month'], '2099-01');
  });

  testWidgets('新 scope 必须显式提交零 token', (tester) async {
    final list = _list()..['total_budget'] = null;
    final requests = await _pumpPage(tester, list);
    await _submitTotal(tester, month: '本月（2098-12）');
    final write = requests.singleWhere((request) => request.method == 'POST');
    expect((write.data as Map)['expected_revision'], 0);
    expect((write.data as Map)['is_active'], isTrue);
  });

  testWidgets('非预设但合法的提醒阈值可编辑且不会重置', (tester) async {
    final list = _list();
    (list['total_budget'] as Map<String, dynamic>)['alert_threshold'] = 75;
    final requests = await _pumpPage(tester, list);
    await _submitTotal(tester, month: '本月（2098-12）');
    final write = requests.singleWhere((request) => request.method == 'POST');
    expect((write.data as Map)['alert_threshold'], 75);
  });

  testWidgets('超时后跨月刷新仍重试原月份金额及原 revision', (tester) async {
    final list = _list(unknown: true);
    var postCount = 0;
    final requests = await _pumpPage(
      tester,
      list,
      onPost: (request, handler) {
        postCount += 1;
        if (postCount == 1) {
          handler.reject(
            DioException(
              requestOptions: request,
              type: DioExceptionType.receiveTimeout,
            ),
          );
        } else {
          handler.resolve(_savedResponse(request));
        }
      },
    );
    await _submitTotal(tester, month: '本月（2098-12）');
    expect(find.byKey(const ValueKey('budget-revision-retry')), findsOneWidget);
    expect(find.textContaining('尚未确认'), findsOneWidget);
    list['metadata'] = {
      'contract_version': 1,
      'month': '2099-01',
      'current_month': '2099-01',
      'next_month': '2099-02',
      'month_timezone': 'Local',
      'unknown_scope_count': 0,
    };
    (list['total_budget'] as Map<String, dynamic>)['latest_revision'] = 99;
    await tester.tap(find.byKey(const ValueKey('budget-revision-retry')));
    await tester.pumpAndSettle();

    final writes = requests
        .where((request) => request.method == 'POST')
        .toList();
    expect(writes, hasLength(2));
    expect(writes.last.path, '/budgets/revisions');
    expect(writes.last.data, writes.first.data);
    expect(writes.last.data, {
      'effective_month': '2098-12',
      'expected_revision': 4,
      'amount': 3500.0,
      'alert_threshold': 80,
      'is_active': true,
    });
    expect(find.byKey(const ValueKey('budget-revision-retry')), findsNothing);
  });

  testWidgets('未知成员分类预算停用走版本请求且不删除历史', (tester) async {
    final list = _list(unknown: true);
    list['member_budgets'] = [
      {
        ...list['total_budget'] as Map<String, dynamic>,
        'id': 'member-food',
        'category_id': 'food',
        'category_name': '餐饮',
        'member_id': 'member-a',
        'member_name': '成员A',
        'latest_revision': 7,
      },
    ];
    final requests = await _pumpPage(tester, list);
    await tester.scrollUntilVisible(find.text('成员'), 300);
    await tester.tap(find.text('成员'));
    await tester.pumpAndSettle();
    final stop = find.byKey(const ValueKey('budget-member-delete-member-food'));
    await tester.ensureVisible(stop);
    await tester.tap(stop);
    await tester.pumpAndSettle();
    await _chooseMonth(tester, '下月（2099-01）');
    await tester.tap(find.widgetWithText(FilledButton, '停用预算'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '确认停用'));
    await tester.pumpAndSettle();

    final write = requests.singleWhere((request) => request.method == 'POST');
    expect(write.path, '/budgets/revisions');
    expect(write.data, {
      'category_id': 'food',
      'member_id': 'member-a',
      'effective_month': '2099-01',
      'expected_revision': 7,
      'amount': 0.0,
      'alert_threshold': 80,
      'is_active': false,
    });
    expect(requests.any((request) => request.method == 'DELETE'), isFalse);
  });

  test('换账本会清除待确认预算，避免在新会话重发旧变更', () async {
    final container = ProviderContainer(
      overrides: [
        budgetRepositoryProvider.overrideWithValue(
          _UncertainBudgetRepository(),
        ),
      ],
    );
    addTearDown(container.dispose);
    final controller = container.read(
      budgetRevisionControllerProvider.notifier,
    );
    await expectLater(
      controller.submit(
        const BudgetRevisionRequest(
          effectiveMonth: '2098-12',
          expectedRevision: 0,
          amount: 100,
          alertThreshold: 80,
          isActive: true,
        ),
      ),
      throwsA(isA<FormatException>()),
    );
    expect(container.read(budgetRevisionControllerProvider), isNotNull);
    container.read(ledgerSessionRevisionProvider.notifier).bump();
    expect(container.read(budgetRevisionControllerProvider), isNull);
  });
}

Map<String, dynamic> _list({bool unknown = false}) => {
  'metadata': {
    'contract_version': 1,
    'month': '2098-12',
    'current_month': '2098-12',
    'next_month': '2099-01',
    'month_timezone': 'Local',
    'unknown_scope_count': unknown ? 1 : 0,
  },
  'total_budget': {
    'id': 'total',
    'category_id': null,
    'category_name': '',
    'amount': unknown ? null : 1000,
    'spent': 120,
    'remaining': unknown ? null : 880,
    'percentage': unknown ? null : 12,
    'alert_threshold': 80,
    'scope_basis': unknown ? 'unknown' : 'current_settings_trial',
    'latest_revision': unknown ? 4 : 0,
    'revision': 0,
    'effective_month': '',
    'is_active': !unknown,
  },
  'category_budgets': [],
  'member_budgets': [],
};

Future<List<RequestOptions>> _pumpPage(
  WidgetTester tester,
  Map<String, dynamic> list, {
  void Function(RequestOptions, RequestInterceptorHandler)? onPost,
}) async {
  tester.view.physicalSize = const Size(1200, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final requests = <RequestOptions>[];
  final client = ApiClient(serverConfigService: _UnusedConfig());
  client.dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (request, handler) {
        requests.add(request);
        if (request.method == 'POST' && onPost != null) {
          onPost(request, handler);
          return;
        }
        if (request.method == 'POST') {
          handler.resolve(_savedResponse(request));
          return;
        }
        handler.resolve(
          Response(
            requestOptions: request,
            statusCode: 200,
            data: {
              'code': 0,
              'data': request.path == '/budgets'
                  ? list
                  : request.path == '/categories'
                  ? {'categories': []}
                  : {},
            },
          ),
        );
      },
    ),
  );
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        budgetRepositoryProvider.overrideWithValue(BudgetRepository(client)),
        categoryRepositoryProvider.overrideWithValue(
          CategoryRepository(client),
        ),
        familyMembersProvider.overrideWith((ref) async => const []),
      ],
      child: const MaterialApp(home: BudgetPage()),
    ),
  );
  await tester.pumpAndSettle();
  return requests;
}

Future<void> _openTotal(WidgetTester tester) async {
  await tester.tap(find.byKey(const ValueKey('budget-total-edit')));
  await tester.pumpAndSettle();
}

Future<void> _chooseMonth(WidgetTester tester, String label) async {
  await tester.tap(find.byKey(const ValueKey('budget-effective-month')));
  await tester.pumpAndSettle();
  await tester.tap(find.text(label).last);
  await tester.pumpAndSettle();
}

Future<void> _submitTotal(WidgetTester tester, {required String month}) async {
  await _openTotal(tester);
  await _chooseMonth(tester, month);
  await tester.enterText(find.byType(TextFormField), '3500');
  await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
  await tester.pumpAndSettle();
  await tester.tap(find.widgetWithText(FilledButton, '确认生效'));
  await tester.pumpAndSettle();
}

Response<Object?> _savedResponse(RequestOptions request) => Response(
  requestOptions: request,
  statusCode: 200,
  data: {
    'code': 0,
    'data': {
      'id': 'revision-saved',
      'budget_id': 'total',
      'revision': 8,
      'effective_month': (request.data as Map)['effective_month'],
      'amount': (request.data as Map)['amount'],
      'alert_threshold': (request.data as Map)['alert_threshold'],
      'is_active': (request.data as Map)['is_active'],
    },
  },
);

class _UncertainBudgetRepository implements BudgetRepository {
  @override
  Future<BudgetRevision> saveRevision(BudgetRevisionRequest request) async {
    throw const FormatException('synthetic lost response');
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _UnusedConfig implements ServerConfigService {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
