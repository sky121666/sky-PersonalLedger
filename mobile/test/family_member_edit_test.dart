import 'dart:async';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/network/api_client.dart';
import 'package:personal_ledger/features/budgets/data/budget_repository.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';
import 'package:personal_ledger/features/family/presentation/family_page.dart';

void main() {
  testWidgets('停用默认成员会取消默认并提交相容状态', (tester) async {
    final api = await _openMemberSheet(tester);

    await tester.tap(find.widgetWithText(SwitchListTile, '启用'));
    await tester.pumpAndSettle();
    final defaultSwitch = tester.widget<SwitchListTile>(
      find.widgetWithText(SwitchListTile, '常用成员'),
    );
    expect(defaultSwitch.value, isFalse);
    expect(defaultSwitch.onChanged, isNull);

    await tester.tap(find.widgetWithText(FilledButton, '保存成员'));
    await tester.pumpAndSettle();

    expect(api.writes, [
      {
        'name': '原成员',
        'relationship': 'self',
        'avatar': '/uploads/1/avatars/member/original.png',
        'color': '#2563EB',
        'is_default': false,
        'is_enabled': false,
      },
    ]);
    expect(find.byKey(const ValueKey('family-member-name')), findsNothing);
    expect(api.member['is_default'], isFalse);
    expect(api.member['is_enabled'], isFalse);
  });

  testWidgets('已停用成员不能直接开启默认且重新启用不恢复默认', (tester) async {
    final api = await _openMemberSheet(tester, enabled: false);
    final defaultFinder = find.widgetWithText(SwitchListTile, '常用成员');

    expect(tester.widget<SwitchListTile>(defaultFinder).value, isFalse);
    expect(tester.widget<SwitchListTile>(defaultFinder).onChanged, isNull);

    await tester.tap(find.widgetWithText(SwitchListTile, '启用'));
    await tester.pumpAndSettle();
    expect(tester.widget<SwitchListTile>(defaultFinder).value, isFalse);
    expect(tester.widget<SwitchListTile>(defaultFinder).onChanged, isNotNull);

    await tester.tap(find.widgetWithText(FilledButton, '保存成员'));
    await tester.pumpAndSettle();
    expect(api.writes.single['is_default'], isFalse);
    expect(api.writes.single['is_enabled'], isTrue);
  });

  testWidgets('编辑失败在原弹层保留草稿和API原因并可修正重试', (tester) async {
    const reason = '默认成员必须启用，请先启用成员或取消默认';
    final api = await _openMemberSheet(tester);
    api.nextWriteFailure = reason;
    await tester.enterText(
      find.byKey(const ValueKey('family-member-name')),
      '编辑草稿',
    );
    await tester.enterText(
      find.byKey(const ValueKey('family-member-relationship')),
      '保留关系草稿',
    );
    await tester.tap(find.byKey(const ValueKey('family-member-color-#059669')));
    await tester.tap(find.widgetWithText(FilledButton, '保存成员'));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('family-member-name')), findsOneWidget);
    expect(find.text(reason), findsOneWidget);
    expect(_fieldValue(tester, 'family-member-name'), '编辑草稿');
    expect(_fieldValue(tester, 'family-member-relationship'), '保留关系草稿');
    expect(api.member['name'], '原成员');
    expect(api.writes, hasLength(1));

    await tester.tap(find.widgetWithText(SwitchListTile, '启用'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '保存成员'));
    await tester.pumpAndSettle();

    expect(api.writes, [
      {
        'name': '编辑草稿',
        'relationship': '保留关系草稿',
        'avatar': '/uploads/1/avatars/member/original.png',
        'color': '#059669',
        'is_default': true,
        'is_enabled': true,
      },
      {
        'name': '编辑草稿',
        'relationship': '保留关系草稿',
        'avatar': '/uploads/1/avatars/member/original.png',
        'color': '#059669',
        'is_default': false,
        'is_enabled': false,
      },
    ]);
    expect(find.byKey(const ValueKey('family-member-name')), findsNothing);
    expect(find.text('编辑草稿'), findsWidgets);
    expect(find.text('成员已保存'), findsOneWidget);
  });

  testWidgets('新增失败保留名称草稿并允许原地重试', (tester) async {
    const reason = 'attachment recovery is pending';
    final api = await _openMemberSheet(tester, create: true);
    api.nextWriteFailure = reason;
    await tester.enterText(
      find.byKey(const ValueKey('family-member-name')),
      '新增草稿',
    );
    await tester.tap(find.widgetWithText(FilledButton, '保存成员'));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('family-member-name')), findsOneWidget);
    expect(_fieldValue(tester, 'family-member-name'), '新增草稿');
    expect(find.text(reason), findsOneWidget);
    expect(api.created, isEmpty);

    await tester.tap(find.widgetWithText(FilledButton, '保存成员'));
    await tester.pumpAndSettle();
    expect(api.writes, hasLength(2));
    expect(api.writes[1], api.writes[0]);
    expect(api.writes[1], {
      'name': '新增草稿',
      'color': '#2563EB',
      'is_default': false,
      'is_enabled': true,
    });
    expect(api.created.single['name'], '新增草稿');
    expect(find.byKey(const ValueKey('family-member-name')), findsNothing);
    expect(find.text('成员已添加'), findsOneWidget);
  });

  testWidgets('请求完成前保持弹层且阻止重复保存和修改', (tester) async {
    final api = await _openMemberSheet(tester);
    final gate = Completer<void>();
    api.pendingWrite = gate.future;
    final saveButton = tester.widget<FilledButton>(
      find.widgetWithText(FilledButton, '保存成员'),
    );
    try {
      await tester.tap(find.widgetWithText(FilledButton, '保存成员'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));

      expect(find.byKey(const ValueKey('family-member-name')), findsOneWidget);
      expect(
        tester
            .widget<TextFormField>(
              find.byKey(const ValueKey('family-member-name')),
            )
            .enabled,
        isFalse,
      );
      expect(
        tester
            .widget<SwitchListTile>(find.widgetWithText(SwitchListTile, '常用成员'))
            .onChanged,
        isNull,
      );
      expect(
        tester
            .widget<SwitchListTile>(find.widgetWithText(SwitchListTile, '启用'))
            .onChanged,
        isNull,
      );
      expect(
        tester
            .widget<FilledButton>(find.widgetWithText(FilledButton, '保存中…'))
            .onPressed,
        isNull,
      );
      expect(
        tester
            .widget<IconButton>(find.widgetWithIcon(IconButton, Icons.close))
            .onPressed,
        isNull,
      );

      saveButton.onPressed!();
      await tester.pump();
      expect(api.writes, hasLength(1));
    } finally {
      gate.complete();
      await tester.pumpAndSettle();
    }
    expect(find.byKey(const ValueKey('family-member-name')), findsNothing);
    expect(find.text('成员已保存'), findsOneWidget);
  });

  testWidgets('未保存关闭弹层不发送写请求', (tester) async {
    final api = await _openMemberSheet(tester);
    await tester.enterText(
      find.byKey(const ValueKey('family-member-name')),
      '未保存草稿',
    );
    await tester.tap(find.byTooltip('关闭成员表单'));
    await tester.pumpAndSettle();

    expect(api.writes, isEmpty);
    expect(find.byKey(const ValueKey('family-member-name')), findsNothing);
    expect(api.member['name'], '原成员');
  });

  final dismissals = <String, Future<void> Function(WidgetTester)>{
    '遮罩': (tester) => tester.tapAt(const Offset(12, 12)),
    '下滑': (tester) => tester.timedDragFrom(
      tester.getTopLeft(find.byType(BottomSheet)) + const Offset(215, 8),
      const Offset(0, 650),
      const Duration(milliseconds: 400),
    ),
    '系统返回': (tester) async {
      await tester.binding.handlePopRoute();
    },
  };
  for (final dismissal in dismissals.entries) {
    testWidgets('保存期间${dismissal.key}不能丢失延迟失败的草稿和原因', (tester) async {
      const reason = '默认成员必须启用，请先启用成员或取消默认';
      final api = await _openMemberSheet(tester);
      final gate = Completer<void>();
      api.pendingWrite = gate.future;
      api.nextWriteFailure = reason;
      await tester.enterText(
        find.byKey(const ValueKey('family-member-name')),
        '延迟失败草稿',
      );
      await tester.enterText(
        find.byKey(const ValueKey('family-member-relationship')),
        '延迟失败关系',
      );
      final originalTop = tester.getTopLeft(find.byType(BottomSheet)).dy;
      final observed = <String, Object?>{};
      try {
        await tester.tap(find.widgetWithText(FilledButton, '保存成员'));
        await tester.pumpAndSettle();
        expect(api.writes, hasLength(1));

        await dismissal.value(tester);
        await tester.pumpAndSettle();
        observed['visibleWhileSaving'] = find
            .text('编辑成员')
            .hitTestable()
            .evaluate()
            .isNotEmpty;
        observed['positionRetainedWhileSaving'] =
            find.byType(BottomSheet).evaluate().isNotEmpty &&
            (tester.getTopLeft(find.byType(BottomSheet)).dy - originalTop)
                    .abs() <
                1;
      } finally {
        gate.complete();
        await tester.pumpAndSettle();
      }
      final hasForm = find
          .byKey(const ValueKey('family-member-name'))
          .evaluate()
          .isNotEmpty;
      observed['nameAfterFailure'] = hasForm
          ? _fieldValue(tester, 'family-member-name')
          : null;
      observed['relationshipAfterFailure'] = hasForm
          ? _fieldValue(tester, 'family-member-relationship')
          : null;
      observed['errorVisibleAfterFailure'] = find
          .text(reason)
          .hitTestable()
          .evaluate()
          .isNotEmpty;
      expect(observed, {
        'visibleWhileSaving': true,
        'positionRetainedWhileSaving': true,
        'nameAfterFailure': '延迟失败草稿',
        'relationshipAfterFailure': '延迟失败关系',
        'errorVisibleAfterFailure': true,
      });
      expect(api.member['name'], '原成员');

      await dismissal.value(tester);
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('family-member-name')), findsNothing);
      expect(api.writes, hasLength(1));
    });

    testWidgets('未保存时${dismissal.key}仍可关闭且不发送写请求', (tester) async {
      final api = await _openMemberSheet(tester);
      await tester.enterText(
        find.byKey(const ValueKey('family-member-name')),
        '未保存草稿',
      );

      await dismissal.value(tester);
      await tester.pumpAndSettle();

      expect(find.byKey(const ValueKey('family-member-name')), findsNothing);
      expect(api.writes, isEmpty);
      expect(api.member['name'], '原成员');
    });
  }
}

String _fieldValue(WidgetTester tester, String key) {
  return tester
      .widget<TextFormField>(find.byKey(ValueKey(key)))
      .controller!
      .text;
}

Future<_FamilyApi> _openMemberSheet(
  WidgetTester tester, {
  bool create = false,
  bool enabled = true,
}) async {
  tester.view.physicalSize = const Size(430, 1100);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final api = _FamilyApi(enabled: enabled);
  addTearDown(() => api.client.dio.close(force: true));
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        familyRepositoryProvider.overrideWithValue(
          FamilyRepository(api.client),
        ),
        memberBudgetsProvider.overrideWith((ref) async => const []),
      ],
      child: const MaterialApp(home: FamilyPage()),
    ),
  );
  await tester.pumpAndSettle();
  if (create) {
    await tester.tap(find.byKey(const ValueKey('family-add-member')));
  } else {
    await tester.tap(
      find.byKey(const ValueKey('family-member-toggle-member-1')),
    );
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const ValueKey('family-member-action-edit-member-1')),
    );
  }
  await tester.pumpAndSettle();
  return api;
}

class _FamilyApi {
  _FamilyApi({required bool enabled}) {
    member['is_default'] = enabled;
    member['is_enabled'] = enabled;
    client = ApiClient(serverConfigService: _UnusedConfig());
    client.dio.options.baseUrl = 'https://family.invalid/api/v1';
    client.dio.interceptors.add(InterceptorsWrapper(onRequest: _respond));
  }

  late final ApiClient client;
  String? nextWriteFailure;
  Future<void>? pendingWrite;
  final writes = <Map<String, dynamic>>[];
  final created = <Map<String, dynamic>>[];
  Map<String, dynamic> member = {
    'id': 'member-1',
    'user_id': 1,
    'name': '原成员',
    'relationship': 'self',
    'avatar': '/uploads/1/avatars/member/original.png',
    'color': '#2563EB',
    'sort_order': 0,
    'is_default': true,
    'is_enabled': true,
    'created_at': '2026-11-01T00:00:00Z',
    'updated_at': '2026-11-01T00:00:00Z',
  };

  void _respond(
    RequestOptions request,
    RequestInterceptorHandler handler,
  ) async {
    void resolve(Object data, {int status = 200}) {
      handler.resolve(
        Response(
          requestOptions: request,
          statusCode: status,
          data: {'code': 0, 'message': 'ok', 'data': data},
        ),
      );
    }

    if (request.method == 'GET' && request.path == '/family/members') {
      resolve([member, ...created]);
      return;
    }
    if (request.method == 'GET' &&
        (request.path == '/family/summary' ||
            request.path == '/family/statistics')) {
      resolve({
        'month': request.queryParameters['month'],
        'period': request.queryParameters['period'] ?? 'month',
        'label': '2026年11月',
        'total_expense': 0,
        'members': <Map<String, dynamic>>[],
      });
      return;
    }
    if ((request.method == 'PUT' &&
            request.path == '/family/members/member-1') ||
        (request.method == 'POST' && request.path == '/family/members')) {
      final payload = Map<String, dynamic>.from(request.data as Map);
      writes.add(payload);
      final pending = pendingWrite;
      pendingWrite = null;
      if (pending != null) {
        await pending;
      }
      final failure = nextWriteFailure;
      nextWriteFailure = null;
      if (failure != null) {
        handler.reject(
          DioException(
            requestOptions: request,
            type: DioExceptionType.badResponse,
            response: Response(
              requestOptions: request,
              statusCode: 400,
              data: {'code': 40000, 'message': failure},
            ),
          ),
        );
        return;
      }
      if (request.method == 'POST') {
        final added = {...member, ...payload, 'id': 'member-2'};
        created.add(added);
        resolve(added, status: 201);
      } else {
        member = {...member, ...payload};
        resolve(member);
      }
      return;
    }
    handler.reject(
      DioException(
        requestOptions: request,
        error: StateError(
          'Unexpected family request: ${request.method} ${request.path}',
        ),
      ),
    );
  }
}

class _UnusedConfig implements ServerConfigService {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
