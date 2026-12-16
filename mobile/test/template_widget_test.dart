import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:personal_ledger/app/router/app_route_paths.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/core/storage/pending_write_store.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/app/widgets/finance_dashboard_widgets.dart';
import 'package:personal_ledger/app/widgets/premium_surface.dart';
import 'package:personal_ledger/features/templates/data/template_repository.dart';
import 'package:personal_ledger/features/home/data/home_repository.dart';
import 'package:personal_ledger/features/templates/presentation/template_page.dart';
import 'package:personal_ledger/features/transactions/data/transaction_models.dart';

void main() {
  group('TemplatePage', () {
    testWidgets('展示快捷模板列表和使用次数', (tester) async {
      final repository = _FakeTemplateRepository();
      await _pumpPage(tester, repository);

      expect(find.text('快捷模板'), findsOneWidget);
      expect(find.text('午餐'), findsOneWidget);
      expect(find.text('支出 · 现金 · 餐饮'), findsOneWidget);
      expect(find.text('已用 3 次'), findsOneWidget);
      expect(find.text('套用'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('template-execution-matrix-tpl-1')),
        findsNothing,
      );
      expect(find.text('模板执行矩阵'), findsNothing);
      expect(find.text('交易方向'), findsNothing);
      expect(find.text('账户通道'), findsNothing);
      expect(find.text('分类节点'), findsNothing);
    });

    testWidgets('快捷模板列表保持清晰层级', (tester) async {
      final repository = _FakeTemplateRepository();
      await _pumpPage(tester, repository);

      expect(find.byType(PremiumSurface), findsAtLeastNWidgets(1));
      expect(find.text('快捷模板'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('template-apply-tpl-1')),
        findsOneWidget,
      );
    });

    testWidgets('快捷模板页不展示复用效率和说明头部', (tester) async {
      final repository = _FakeTemplateRepository();
      await _pumpPage(tester, repository);

      expect(find.text('快捷模板库'), findsNothing);
      expect(find.text('把高频收支做成可复用模板，减少重复录入。'), findsNothing);
      expect(find.text('模板数'), findsNothing);
      expect(find.text('累计使用'), findsNothing);
      expect(find.text('可用账户'), findsNothing);
      expect(find.text('复用效率雷达'), findsNothing);
      expect(find.text('平均复用'), findsNothing);
      expect(find.byKey(const ValueKey('template-reuse-radar')), findsNothing);
      expect(find.text('模板执行流水线'), findsNothing);
      expect(
        find.byKey(const ValueKey('template-automation-strip')),
        findsNothing,
      );
      expect(
        find.byKey(const ValueKey('template-orchestration-panel')),
        findsNothing,
      );
      expect(find.text('模板编排面板'), findsNothing);
      expect(find.text('高频自动化'), findsNothing);
      expect(
        find.byKey(const ValueKey('template-execution-evidence-pill')),
        findsNothing,
      );
    });

    testWidgets('补齐账户返回后重读依赖并显示新增入口', (tester) async {
      final repository = _FakeTemplateRepository()
        ..templates = []
        ..accounts = [];
      final router = GoRouter(
        routes: [
          GoRoute(path: '/', builder: (_, _) => const TemplatePage()),
          GoRoute(
            path: AppRoutePaths.accounts,
            builder: (context, _) => Scaffold(
              body: TextButton(
                onPressed: () {
                  repository.accounts = _FakeTemplateRepository().accounts;
                  context.pop();
                },
                child: const Text('完成添加'),
              ),
            ),
          ),
        ],
      );
      addTearDown(router.dispose);
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            templateRepositoryProvider.overrideWithValue(repository),
            pendingWriteStoreProvider('template')
                .overrideWithValue(MemoryPendingWriteStore()),
          ],
          child: MaterialApp.router(routerConfig: router),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('template-add')), findsNothing);
      await tester.tap(find.text('账户'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('完成添加'));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('template-add')), findsOneWidget);
      expect(repository.listCalls, 2);
    });

    testWidgets('新增模板直接展示已确认的记录，不因列表不可用而重复保存', (tester) async {
      final repository = _FakeTemplateRepository();
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('template-add')));
      await tester.pumpAndSettle();
      repository.listErrors = 1;
      await tester.enterText(find.byKey(const ValueKey('template-name')), '咖啡');
      await tester.enterText(
        find.byKey(const ValueKey('template-amount')),
        '18.5',
      );
      await _selectDropdownItem(tester, fieldLabel: '分类', itemText: '餐饮');
      expect(
        find.byKey(const ValueKey('template-remark-field-toggle')),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('template-remark')), findsNothing);
      await tester.tap(
        find.byKey(const ValueKey('template-remark-field-toggle')),
      );
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const ValueKey('template-remark')),
        '下午咖啡',
      );
      await tester.tap(find.byKey(const ValueKey('template-save')));
      await tester.pumpAndSettle();

      expect(repository.createCalls, hasLength(1));
      expect(repository.listCalls, 1);
      expect(find.byKey(const ValueKey('template-save')), findsNothing);
      expect(repository.createCalls.single.name, '咖啡');
      expect(repository.createCalls.single.amount, 18.5);
      expect(repository.createCalls.single.accountId, 'account-1');
      expect(repository.createCalls.single.categoryId, 'category-expense');
      expect(repository.createCalls.single.remark, '下午咖啡');
      expect(find.text('咖啡'), findsOneWidget);
      expect(find.text('模板已保存'), findsOneWidget);
    });

    testWidgets('套用模板时创建交易并刷新模板', (tester) async {
      final repository = _FakeTemplateRepository();
      await _pumpPage(tester, repository);

      expect(
        find.byKey(const ValueKey('template-apply-tpl-1')),
        findsOneWidget,
      );
      await tester.tap(find.byKey(const ValueKey('template-apply-tpl-1')));
      await tester.pumpAndSettle();

      expect(repository.applyCalls, isEmpty);
      expect(find.text('32'), findsOneWidget);
      expect(find.text('支出 · 现金 · 餐饮'), findsWidgets);
      final field = find.byKey(const ValueKey('template-apply-amount'));
      for (final bad in ['0', '-1', '1.001', 'NaN', '1e4']) {
        await tester.enterText(field, bad);
        await tester.tap(find.text('确认记账'));
        await tester.pumpAndSettle();
        expect(repository.applyCalls, isEmpty);
      }
      await tester.enterText(field, '25.39');
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.calendar_today_outlined));
      await tester.pumpAndSettle();
      Navigator.pop(
        tester.element(find.byType(DatePickerDialog)),
        DateTime(2026, 3, 11),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.schedule));
      await tester.pumpAndSettle();
      Navigator.pop(
        tester.element(find.byType(TimePickerDialog)),
        const TimeOfDay(hour: 18, minute: 45),
      );
      await tester.pumpAndSettle();
      expect(find.text('2026-03-11'), findsOneWidget);
      expect(find.text('18:45'), findsOneWidget);
      await tester.tap(find.text('确认记账'));
      await tester.pumpAndSettle();

      expect(repository.applyCalls, hasLength(1));
      expect(repository.applyCalls.single.$1, 'tpl-1');
      final request = repository.applyCalls.single.$2;
      expect(request.amount, 25.39);
      expect(request.transactionDate, DateTime(2026, 3, 11, 18, 45));
      expect(
        request.toJson()['transaction_date'],
        request.transactionDate!.toUtc().toIso8601String(),
      );
      expect(find.text('已按模板记账'), findsOneWidget);
      expect(find.text('已用 4 次'), findsOneWidget);
    });

    testWidgets('模板记账成功后列表失败仍报告成功且刷新只重读不重记', (tester) async {
      final repository = _FakeTemplateRepository();
      await _pumpPage(tester, repository);
      repository.listErrors = 1;
      await tester.tap(find.byKey(const ValueKey('template-apply-tpl-1')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('确认记账'));
      await tester.pumpAndSettle();
      expect(repository.applyCalls, hasLength(1));
      expect(find.text('模板使用失败'), findsNothing);
      expect(find.text('已按模板记账，模板列表刷新失败'), findsOneWidget);
      await tester.tap(find.text('刷新列表'));
      await tester.pumpAndSettle();
      expect(repository.applyCalls, hasLength(1));
      expect(find.text('已用 4 次'), findsOneWidget);
    });

    testWidgets('提交后提前关闭弹层，成功仍刷新列表', (tester) async {
      final release = Completer<void>();
      final repository = _FakeTemplateRepository()..applyRelease = release;
      await _pumpPage(tester, repository);
      await tester.tap(find.byKey(const ValueKey('template-apply-tpl-1')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('确认记账'));
      await tester.pump();
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      release.complete();
      await tester.pumpAndSettle();
      expect(find.text('已用 4 次'), findsOneWidget);
      expect(repository.applyCalls, hasLength(1));
    });

    testWidgets('模板套用请求期间返回后成功仍刷新首页账务缓存', (tester) async {
      final release = Completer<void>();
      final repository = _FakeTemplateRepository()..applyRelease = release;
      var assets = 123.0;
      final container = ProviderContainer(
        overrides: [
          templateRepositoryProvider.overrideWithValue(repository),
          pendingWriteStoreProvider('template')
              .overrideWithValue(MemoryPendingWriteStore()),
          homeSummaryProvider.overrideWith(
            (ref) async => _assetSummary(assets),
          ),
        ],
      );
      addTearDown(container.dispose);
      final subscription = container.listen(homeSummaryProvider, (_, _) {});
      addTearDown(subscription.close);
      expect(
        (await container.read(homeSummaryProvider.future)).accounts.netAssets,
        123,
      );
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            home: Builder(
              builder: (context) => Scaffold(
                body: TextButton(
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const TemplatePage(),
                    ),
                  ),
                  child: const Text('打开模板'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('打开模板'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('template-apply-tpl-1')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('确认记账'));
      await tester.tap(find.text('确认记账'));
      await tester.pump();
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      assets = 456;
      release.complete();
      await tester.pumpAndSettle();
      expect(
        (await container.read(homeSummaryProvider.future)).accounts.netAssets,
        456,
      );
      expect(repository.applyCalls, hasLength(1));
      expect(tester.takeException(), isNull);
    });

    testWidgets('删除模板前需要确认', (tester) async {
      final repository = _FakeTemplateRepository();
      await _pumpPage(tester, repository);

      await tester.tap(
        find.byKey(const ValueKey('template-toggle-details-tpl-1')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('删除'));
      await tester.pumpAndSettle();
      expect(find.text('删除「午餐」？'), findsOneWidget);
      expect(find.text('已记交易不变。'), findsNothing);
      expect(find.text('历史交易保留。'), findsNothing);
      await tester.tap(find.widgetWithText(FilledButton, '删除'));
      await tester.pumpAndSettle();

      expect(repository.deleteCalls, ['tpl-1']);
      expect(find.text('午餐'), findsNothing);
      expect(find.text('模板已删除'), findsOneWidget);
    });

    testWidgets('加载失败时展示错误并可重试', (tester) async {
      final repository = _FakeTemplateRepository()..listErrors = 1;
      await _pumpPage(tester, repository);

      expect(find.text('出错了'), findsOneWidget);
      expect(find.textContaining('模板加载失败'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilledButton, '重试'));
      await tester.pumpAndSettle();

      expect(repository.listCalls, 2);
      expect(find.text('午餐'), findsOneWidget);
    });

    testWidgets('没有模板时展示空状态', (tester) async {
      final repository = _FakeTemplateRepository()..templates = const [];
      await _pumpPage(tester, repository);

      expect(find.text('还没有模板'), findsOneWidget);
      expect(find.text('右上角添加'), findsOneWidget);
      expect(find.text('还没有模板，先补充账户和分类后创建'), findsNothing);
      expect(find.text('暂无数据'), findsNothing);
      expect(find.text('新增模板'), findsNothing);
      expect(find.byKey(const ValueKey('template-add')), findsOneWidget);
    });

    testWidgets('缺少账户和分类时隐藏新增入口并展示前置引导', (tester) async {
      final repository = _FakeTemplateRepository()
        ..templates = const []
        ..accounts = const []
        ..categories = const [];
      await _pumpPage(tester, repository);

      expect(find.text('还没有模板'), findsOneWidget);
      expect(find.text('补充账户和分类'), findsOneWidget);
      expect(find.text('先补充账户和分类后再创建'), findsNothing);
      expect(find.text('账户'), findsOneWidget);
      expect(find.text('分类'), findsOneWidget);
      expect(find.byKey(const ValueKey('template-add')), findsNothing);
    });

    testWidgets('收入模板跟随主题收入色', (tester) async {
      final repository = _FakeTemplateRepository()
        ..templates = const [
          QuickTemplateItem(
            id: 'tpl-income',
            name: '工资',
            type: TransactionType.income,
            amount: 12000,
            accountId: 'account-1',
            categoryId: 'category-income',
          ),
        ];
      await _pumpPage(tester, repository, palette: AppThemePalette.graphite);

      final surface = tester.widget<PremiumSurface>(
        find.byType(PremiumSurface).last,
      );
      final badge = tester.widget<IconBadge>(
        find
            .ancestor(
              of: find.byIcon(Icons.trending_up_outlined),
              matching: find.byType(IconBadge),
            )
            .first,
      );
      expect(surface.accentColor, AppThemePalette.graphite.incomeColor);
      expect(badge.color, AppThemePalette.graphite.incomeColor);
    });

    testWidgets('新增模板失败时展示错误且保留输入和原列表', (tester) async {
      final repository = _FakeTemplateRepository()..createError = '新增模板失败';
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('template-add')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const ValueKey('template-name')), '咖啡');
      await tester.enterText(
        find.byKey(const ValueKey('template-amount')),
        '18.5',
      );
      await _selectDropdownItem(tester, fieldLabel: '分类', itemText: '餐饮');
      await tester.tap(find.byKey(const ValueKey('template-save')));
      await tester.pumpAndSettle();

      expect(repository.createCalls, hasLength(1));
      expect(find.text('模板保存失败'), findsOneWidget);
      expect(find.text('模板已保存'), findsNothing);
      expect(find.text('咖啡'), findsOneWidget);
      expect(find.text('午餐'), findsOneWidget);
    });

    testWidgets('未知结果重开仅手动核对原请求，明确拒绝重试也不释放', (tester) async {
      final repository = _FakeTemplateRepository()..applyError = '套用模板失败';
      final store = MemoryPendingWriteStore();
      await _pumpPage(tester, repository, store: store);

      expect(
        find.byKey(const ValueKey('template-apply-tpl-1')),
        findsOneWidget,
      );
      await tester.tap(find.byKey(const ValueKey('template-apply-tpl-1')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('确认记账'));
      await tester.pumpAndSettle();
      expect(repository.applyCalls, hasLength(1));
      expect(find.textContaining('结果待确认'), findsOneWidget);
      expect(find.text('已按模板记账'), findsNothing);
      expect(find.text('已用 3 次'), findsOneWidget);
      final original = repository.applyCalls.single.$2.toJson();
      expect(store.record!['payload'], original);
      await tester.pumpWidget(const SizedBox());
      await _pumpPage(tester, repository, store: store);
      await tester.tap(find.text('恢复上次模板记账'));
      await tester.pumpAndSettle();
      expect(repository.applyCalls, hasLength(1));
      expect(
        tester
            .widget<TextField>(
              find.byKey(const ValueKey('template-apply-amount')),
            )
            .readOnly,
        isTrue,
      );
      repository.applyError = const ApiException(
        message: '已拒绝',
        statusCode: 422,
      );
      await tester.tap(find.text('重试确认结果'));
      await tester.pumpAndSettle();
      expect(store.record!['attempt'], 2);
      repository.applyError = null;
      await tester.tap(find.text('重试确认结果'));
      await tester.pumpAndSettle();
      expect(repository.applyCalls.map((pair) => pair.$2.toJson()), [
        original,
        original,
        original,
      ]);
      expect(store.record, isNull);
    });

    testWidgets('会话变化后旧弹层不再显示或提交原请求', (tester) async {
      final repository = _FakeTemplateRepository();
      await _pumpPage(tester, repository);
      await tester.tap(find.byKey(const ValueKey('template-apply-tpl-1')));
      await tester.pumpAndSettle();
      final container = ProviderScope.containerOf(
        tester.element(find.byType(TemplatePage)),
        listen: false,
      );
      container.read(ledgerSessionRevisionProvider.notifier).bump();
      await tester.pumpAndSettle();
      expect(find.text('确认记账'), findsNothing);
      expect(find.textContaining('会话已变更'), findsOneWidget);
      expect(repository.applyCalls, isEmpty);
    });

    testWidgets('暗色窄屏键盘展开后可滚动，取消不提交', (tester) async {
      final repository = _FakeTemplateRepository();
      await _pumpPage(tester, repository, mode: ThemeMode.dark);
      tester.view.physicalSize = const Size(320, 640);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('template-apply-tpl-1')));
      await tester.pumpAndSettle();
      tester.view.viewInsets = const FakeViewPadding(bottom: 320);
      addTearDown(tester.view.resetViewInsets);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('确认记账'));
      await tester.pumpAndSettle();
      expect(tester.getBottomLeft(find.text('确认记账')).dy, lessThan(320));
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(repository.applyCalls, isEmpty);
    });

    testWidgets('删除模板失败时展示错误且保留模板', (tester) async {
      final repository = _FakeTemplateRepository()..deleteError = '删除模板失败';
      await _pumpPage(tester, repository);

      await tester.tap(
        find.byKey(const ValueKey('template-toggle-details-tpl-1')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('删除'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, '删除'));
      await tester.pumpAndSettle();

      expect(repository.deleteCalls, ['tpl-1']);
      expect(find.text('模板删除失败'), findsOneWidget);
      expect(find.text('模板已删除'), findsNothing);
      expect(find.text('午餐'), findsOneWidget);
    });
  });
}

Future<void> _pumpPage(
  WidgetTester tester,
  _FakeTemplateRepository repository, {
  AppThemePalette palette = AppThemePalette.teal,
  PendingWriteStore? store,
  ThemeMode mode = ThemeMode.light,
}) async {
  tester.view.physicalSize = const Size(1200, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        templateRepositoryProvider.overrideWithValue(repository),
        pendingWriteStoreProvider('template')
            .overrideWithValue(store ?? MemoryPendingWriteStore()),
      ],
      child: MaterialApp(
        themeMode: mode,
        theme: AppTheme.lightTheme(palette),
        darkTheme: AppTheme.darkTheme(palette),
        home: const TemplatePage(),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _selectDropdownItem(
  WidgetTester tester, {
  required String fieldLabel,
  required String itemText,
}) async {
  final dropdown = find.ancestor(
    of: find.text(fieldLabel),
    matching: find.byType(DropdownButtonFormField<String>),
  );
  await tester.tap(dropdown);
  await tester.pumpAndSettle();
  await tester.tap(find.text(itemText).last);
  await tester.pumpAndSettle();
}

class _FakeTemplateRepository implements TemplateRepository {
  var templates = <QuickTemplateItem>[
    const QuickTemplateItem(
      id: 'tpl-1',
      name: '午餐',
      type: TransactionType.expense,
      amount: 32,
      accountId: 'account-1',
      categoryId: 'category-expense',
      remark: '工作日午餐',
      usedCount: 3,
    ),
  ];

  final List<QuickTemplateRequest> createCalls = [];
  final List<(String, ApplyTemplateRequest)> applyCalls = [];
  final List<String> deleteCalls = [];
  var listCalls = 0;
  var listErrors = 0;
  String? createError;
  Object? applyError;
  Completer<void>? applyRelease;
  String? deleteError;
  List<LedgerAccount> accounts = const [
    LedgerAccount(id: 'account-1', name: '现金', type: 'cash'),
    LedgerAccount(id: 'account-2', name: '储蓄卡', type: 'bank_card'),
  ];
  List<LedgerCategory> categories = const [
    LedgerCategory(id: 'category-expense', name: '餐饮', type: 'expense'),
    LedgerCategory(id: 'category-income', name: '工资', type: 'income'),
  ];

  @override
  Future<TransactionItem> apply(String id, ApplyTemplateRequest request) async {
    applyCalls.add((id, request));
    await applyRelease?.future;
    final error = applyError;
    if (error != null) {
      throw error;
    }
    final template = templates.firstWhere((item) => item.id == id);
    templates = [
      for (final item in templates)
        item.id == id
            ? QuickTemplateItem(
                id: item.id,
                name: item.name,
                type: item.type,
                amount: item.amount,
                accountId: item.accountId,
                categoryId: item.categoryId,
                remark: item.remark,
                usedCount: item.usedCount + 1,
              )
            : item,
    ];
    return TransactionItem(
      id: 'tx-1',
      type: template.type,
      amount: request.amount ?? template.amount,
      accountId: template.accountId,
      categoryId: template.categoryId,
      transactionDate: request.transactionDate ?? DateTime(2026, 5, 18),
      remark: template.remark,
    );
  }

  @override
  Future<QuickTemplateItem> create(QuickTemplateRequest request) async {
    createCalls.add(request);
    final error = createError;
    if (error != null) {
      throw StateError(error);
    }
    final template = QuickTemplateItem(
      id: 'tpl-${templates.length + 1}',
      name: request.name,
      type: request.type,
      amount: request.amount,
      accountId: request.accountId,
      categoryId: request.categoryId,
      remark: request.remark,
    );
    templates = [...templates, template];
    return template;
  }

  @override
  Future<void> delete(String id) async {
    deleteCalls.add(id);
    final error = deleteError;
    if (error != null) {
      throw StateError(error);
    }
    templates = templates.where((item) => item.id != id).toList();
  }

  @override
  Future<List<LedgerAccount>> listAccounts() async {
    return accounts;
  }

  @override
  Future<List<LedgerCategory>> listCategories() async {
    return categories;
  }

  @override
  Future<List<QuickTemplateItem>> list() async {
    listCalls += 1;
    if (listErrors > 0) {
      listErrors -= 1;
      throw StateError('模板加载失败');
    }
    return templates;
  }
}

HomeSummary _assetSummary(double assets) => HomeSummary(
  accounts: AccountListResponse(
    list: const [],
    totalAssets: assets,
    totalLiabilities: 0,
    netAssets: assets,
  ),
  overview: const StatisticsOverview(
    income: 0,
    expense: 0,
    balance: 0,
    transactionCount: 0,
  ),
  budgetSummary: const BudgetSummary(
    totalAmount: 0,
    totalSpent: 0,
    percentage: 0,
    dailyAvailable: 0,
    daysRemaining: 0,
    overBudgetCategories: [],
  ),
);
