import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/app/theme/app_theme.dart';
import 'package:personal_ledger/app/widgets/premium_surface.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/budgets/data/budget_repository.dart';
import 'package:personal_ledger/features/budgets/presentation/budget_page.dart';
import 'package:personal_ledger/features/categories/application/category_controller.dart';
import 'package:personal_ledger/features/categories/data/category.dart';
import 'package:personal_ledger/features/categories/data/category_repository.dart';
import 'package:personal_ledger/features/family/data/family_repository.dart';

void main() {
  group('BudgetPage', () {
    for (final appearance in AppThemeAppearance.values) {
      for (final mode in [ThemeMode.light, ThemeMode.dark]) {
        testWidgets('$appearance $mode 窄屏大字展示真实进度和已用入口', (tester) async {
          await _pumpPage(
            tester,
            _FakeBudgetRepository(),
            appearance: appearance,
            mode: mode,
            narrow: true,
          );
          expect(
            tester
                .widgetList<LinearProgressIndicator>(
                  find.byType(LinearProgressIndicator),
                )
                .map((bar) => bar.value),
            [0.4, 0.87],
          );
          expect(find.text('接近预算上限'), findsOneWidget);
          expect(find.bySemanticsLabel('查看餐饮已用明细'), findsOneWidget);
          await tester.scrollUntilVisible(find.text('成员'), 240);
          await tester.pumpAndSettle();
          await tester.tap(find.text('成员'));
          await tester.pumpAndSettle();
          final spent = find.byKey(
            const ValueKey('budget-member-spent-member-budget-family'),
          );
          await tester.ensureVisible(spent);
          await tester.pumpAndSettle();
          expect(tester.getSize(spent).height, greaterThanOrEqualTo(44));
          expect(find.text('35%'), findsOneWidget);
          expect(tester.takeException(), isNull);
        });
      }
    }
    testWidgets('展示总预算和分类预算进度', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      expect(find.text('预算'), findsOneWidget);
      expect(find.text('本月预算'), findsOneWidget);
      expect(find.textContaining('¥1,200.00'), findsAtLeastNWidgets(1));
      expect(find.textContaining('¥1,800.00'), findsAtLeastNWidgets(1));
      expect(find.text('餐饮'), findsOneWidget);
      expect(find.text('87%'), findsAtLeastNWidgets(1));

      expect(find.byKey(const ValueKey('budget-command-center')), findsNothing);
      expect(find.byKey(const ValueKey('budget-risk-radar')), findsNothing);
      expect(
        find.byKey(const ValueKey('budget-family-hub-panel')),
        findsNothing,
      );
      expect(
        find.byKey(const ValueKey('budget-ai-guardrail-rail')),
        findsNothing,
      );
      expect(find.text('预算控制台'), findsNothing);
      expect(find.text('预算风险雷达'), findsNothing);
      expect(find.text('家庭预算 Hub'), findsNothing);
      expect(find.text('预算守卫矩阵'), findsNothing);
      expect(find.text('预算燃烧节奏正常'), findsNothing);
      expect(
        find.byKey(const ValueKey('budget-guardrail-matrix-budget-food')),
        findsNothing,
      );

      await tester.scrollUntilVisible(find.text('成员'), 300);
      await tester.pumpAndSettle();
      expect(find.text('成员'), findsOneWidget);
      expect(find.byKey(const ValueKey('budget-member-panel')), findsOneWidget);
      expect(find.text('家人'), findsNothing);
      await tester.tap(find.text('成员'));
      await tester.pumpAndSettle();
      expect(find.text('家人'), findsOneWidget);
      expect(
        find.byKey(
          const ValueKey('budget-guardrail-matrix-member-budget-family'),
        ),
        findsNothing,
      );
      expect(find.text('成员范围'), findsNothing);
    });

    testWidgets('预算总览和预算卡片保持清晰层级', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      expect(find.byType(PremiumSurface), findsAtLeastNWidgets(1));
      expect(find.text('本月预算'), findsOneWidget);
      expect(find.text('分类'), findsOneWidget);
      expect(find.text('成员'), findsOneWidget);
      expect(find.text('餐饮'), findsOneWidget);
    });

    testWidgets('确认本月生效后提交总预算版本、金额和提醒阈值', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      await tester.tap(find.byKey(const ValueKey('budget-total-edit')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField), '3500');
      await _chooseCurrentMonth(tester);
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();
      await _confirmRevision(tester);

      expect(budgetRepository.revisionCalls, hasLength(1));
      expect(budgetRepository.revisionCalls.single.amount, 3500);
      expect(budgetRepository.revisionCalls.single.alertThreshold, 80);
      expect(budgetRepository.revisionCalls.single.effectiveMonth, '2026-11');
      expect(budgetRepository.revisionCalls.single.expectedRevision, 0);
      expect(budgetRepository.setTotalCalls, isEmpty);
    });

    testWidgets('添加分类预算时使用尚未设置预算的支出分类', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      await tester.tap(find.byKey(const ValueKey('budget-category-add')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField), '500');
      await _chooseCurrentMonth(tester);
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();
      await _confirmRevision(tester);

      expect(budgetRepository.revisionCalls, hasLength(1));
      expect(budgetRepository.revisionCalls.single.categoryId, 'cat-traffic');
      expect(budgetRepository.revisionCalls.single.amount, 500);
      expect(budgetRepository.revisionCalls.single.expectedRevision, 0);
      expect(budgetRepository.setCategoryCalls, isEmpty);
    });

    testWidgets('添加成员预算时提交成员范围', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      await tester.scrollUntilVisible(find.text('成员'), 300);
      await tester.tap(find.byKey(const ValueKey('budget-member-add')));
      await tester.pumpAndSettle();
      expect(
        find.descendant(
          of: find.byType(AlertDialog),
          matching: find.byType(SingleChildScrollView),
        ),
        findsOneWidget,
      );
      await tester.enterText(find.byType(TextFormField), '900');
      await _chooseCurrentMonth(tester);
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();
      await _confirmRevision(tester);

      expect(budgetRepository.revisionCalls, hasLength(1));
      expect(budgetRepository.revisionCalls.single.amount, 900);
      expect(budgetRepository.revisionCalls.single.memberId, 'member-family');
      expect(budgetRepository.revisionCalls.single.categoryId, '');
      expect(budgetRepository.setTotalCalls, isEmpty);
    });

    testWidgets('停用分类预算须选月份并确认，历史预算不删除', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(tester, budgetRepository);

      final foodBudgetCard = find.ancestor(
        of: find.text('餐饮'),
        matching: find.byWidgetPredicate(
          (widget) => widget.runtimeType.toString() == '_CategoryBudgetCard',
        ),
      );
      final deleteButton = find.descendant(
        of: foodBudgetCard,
        matching: find.byKey(
          const ValueKey('budget-category-delete-budget-food'),
        ),
      );
      await tester.ensureVisible(deleteButton);
      await tester.pumpAndSettle();
      await tester.tap(deleteButton);
      await tester.pumpAndSettle();
      expect(find.text('停用餐饮预算'), findsOneWidget);
      await _chooseCurrentMonth(tester);
      await tester.tap(find.widgetWithText(FilledButton, '停用预算'));
      await tester.pumpAndSettle();
      await _confirmRevision(tester, stopping: true);

      expect(budgetRepository.deleteCalls, isEmpty);
      expect(budgetRepository.revisionCalls, hasLength(1));
      expect(budgetRepository.revisionCalls.single.isActive, isFalse);
      expect(budgetRepository.revisionCalls.single.categoryId, 'cat-food');
      expect(budgetRepository.revisionCalls.single.effectiveMonth, '2026-11');
    });

    testWidgets('加载失败时展示错误并可重试', (tester) async {
      final budgetRepository = _FakeBudgetRepository()..getListErrors = 1;
      await _pumpPage(tester, budgetRepository);

      expect(find.text('出错了'), findsOneWidget);
      expect(find.textContaining('预算加载失败'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilledButton, '重试'));
      await tester.pumpAndSettle();

      expect(find.text('预算'), findsOneWidget);
      expect(find.text('餐饮'), findsOneWidget);
      expect(budgetRepository.getListCalls, 2);
    });

    testWidgets('没有预算时展示总预算和分类预算空态', (tester) async {
      final budgetRepository = _FakeBudgetRepository()
        ..budgetList = const BudgetListResponse(
          totalBudget: null,
          categoryBudgets: [],
        );
      await _pumpPage(tester, budgetRepository);

      expect(find.text('预算风险雷达'), findsNothing);
      expect(find.text('预算稳态'), findsNothing);
      expect(find.text('等待总预算、分类预算和家庭预算接入'), findsNothing);
      expect(
        find.byKey(const ValueKey('budget-ai-guardrail-rail')),
        findsNothing,
      );
      expect(find.text('家庭预留'), findsNothing);
      expect(find.text('提醒线预留'), findsNothing);
      expect(find.text('本月还没有总预算'), findsWidgets);
      expect(find.text('还没有分类预算'), findsOneWidget);
      expect(find.text('还没有分类预算，先补充分类后添加'), findsNothing);
      expect(find.text('添加分类预算'), findsOneWidget);
      expect(find.text('右上角添加'), findsNothing);
      expect(find.text('未设置总预算'), findsNothing);
      expect(find.text('未设置分类预算'), findsNothing);
      expect(find.text('暂无数据'), findsNothing);
    });

    testWidgets('缺少支出分类时隐藏分类预算新增入口并展示前置引导', (tester) async {
      final budgetRepository = _FakeBudgetRepository()
        ..budgetList = const BudgetListResponse(
          totalBudget: null,
          categoryBudgets: [],
        );
      await _pumpPage(tester, budgetRepository, categories: const []);

      expect(find.text('还没有分类预算'), findsOneWidget);
      expect(find.text('先补充支出分类后再添加'), findsNothing);
      expect(find.text('补充支出分类'), findsOneWidget);
      expect(find.text('先补充支出分类'), findsNothing);
      expect(find.text('当前分类为空，先添加分类预算'), findsNothing);
      expect(find.byKey(const ValueKey('budget-category-add')), findsNothing);
      expect(
        find.byWidgetPredicate((widget) => widget is OutlinedButton),
        findsOneWidget,
      );
      expect(find.byIcon(Icons.category_outlined), findsOneWidget);
    });

    testWidgets('缺少家庭成员时隐藏成员预算新增入口并展示前置引导', (tester) async {
      final budgetRepository = _FakeBudgetRepository()
        ..budgetList = const BudgetListResponse(
          totalBudget: null,
          categoryBudgets: [],
          memberBudgets: [],
        );
      await _pumpPage(tester, budgetRepository, familyMembers: const []);

      await tester.scrollUntilVisible(find.text('成员'), 300);
      await tester.pumpAndSettle();
      await tester.tap(find.text('成员'));
      await tester.pumpAndSettle();

      expect(find.text('还没有成员预算'), findsOneWidget);
      expect(find.text('还没有成员预算，先补充家庭成员后添加'), findsNothing);
      expect(find.text('先补充家庭成员后再添加'), findsNothing);
      expect(find.text('补充家庭成员'), findsOneWidget);
      expect(find.text('先补充家庭成员'), findsNothing);
      expect(find.text('尚未添加家庭成员，先添加成员预算'), findsNothing);
      expect(find.byKey(const ValueKey('budget-member-add')), findsNothing);
      expect(
        find.byWidgetPredicate((widget) => widget is OutlinedButton),
        findsOneWidget,
      );
      expect(find.byIcon(Icons.group_outlined), findsOneWidget);
    });

    testWidgets('保存总预算失败时展示错误面板', (tester) async {
      final budgetRepository = _FakeBudgetRepository()
        ..setTotalError = '总预算保存失败';
      await _pumpPage(tester, budgetRepository);

      await tester.tap(find.byKey(const ValueKey('budget-total-edit')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField), '3500');
      await _chooseCurrentMonth(tester);
      await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
      await tester.pumpAndSettle();
      await _confirmRevision(tester);

      expect(budgetRepository.revisionCalls, hasLength(1));
      expect(budgetRepository.revisionCalls.single.amount, 3500);
      expect(find.text('预算保存失败'), findsOneWidget);
      expect(find.text('总预算已保存'), findsNothing);
      expect(find.text('¥1,800.00'), findsAtLeastNWidgets(1));
    });

    testWidgets('预算页资产面板跟随主题色模板', (tester) async {
      final budgetRepository = _FakeBudgetRepository();
      await _pumpPage(
        tester,
        budgetRepository,
        palette: AppThemePalette.graphite,
      );

      final surfaces = tester.widgetList<PremiumSurface>(
        find.byType(PremiumSurface),
      );
      expect(surfaces.length, greaterThanOrEqualTo(1));
    });

    testWidgets('核对已有成员总额，取消不写入，确认才提交原版本', (tester) async {
      final repo = _FakeBudgetRepository();
      await _pumpPage(tester, repo);
      await _reviewMember(tester);
      expect(find.textContaining('修改对象：家人 · 成员总预算'), findsOneWidget);
      expect(find.textContaining('已有额度：¥1,200.00'), findsOneWidget);
      expect(find.textContaining('新额度：¥900.00'), findsOneWidget);
      expect(find.textContaining('生效月：2026-11'), findsOneWidget);
      expect(find.textContaining('取消不会写入'), findsOneWidget);
      expect(repo.revisionCalls, isEmpty);
      await tester.tap(find.widgetWithText(OutlinedButton, '取消'));
      await tester.pumpAndSettle();
      expect(repo.revisionCalls, isEmpty);
      await _reviewMember(tester);
      await _confirmRevision(tester);
      final call = repo.revisionCalls.single;
      expect(call.memberId, 'member-family');
      expect(call.categoryId, '');
      expect(call.amount, 900);
      expect(call.effectiveMonth, '2026-11');
      expect(call.expectedRevision, 0);
      expect(repo.getListMonthCalls.whereType<String>(), isEmpty);
    });

    testWidgets('成员分类额度和提交版本均取自同一分类，不沿用成员总额', (tester) async {
      final repo = _FakeBudgetRepository();
      repo.budgetList = _withMemberBudget(repo, category: true);
      await _pumpPage(tester, repo);
      await _reviewMember(tester, category: '餐饮');
      expect(find.textContaining('修改对象：家人 · 餐饮'), findsOneWidget);
      expect(find.textContaining('已有额度：¥500.00'), findsOneWidget);
      expect(find.textContaining('新额度：¥900.00'), findsOneWidget);
      await _confirmRevision(tester);
      final call = repo.revisionCalls.single;
      expect(call.categoryId, 'cat-food');
      expect(call.memberId, 'member-family');
      expect(call.expectedRevision, 3);
      expect(call.amount, 900);
    });

    for (final (basis, label) in [
      ('unknown', '未记录'),
      ('inactive', '已停用'),
      ('current_settings_trial', '试算 ¥500.00'),
      ('absent', '未记录'),
    ]) {
      testWidgets('成员分类 $basis 状态核对为 $label', (tester) async {
        final repo = _FakeBudgetRepository();
        if (basis != 'absent') {
          repo.budgetList = _withMemberBudget(
            repo,
            category: true,
            basis: basis,
          );
        }
        await _pumpPage(tester, repo);
        await _reviewMember(tester, category: '餐饮');
        expect(find.textContaining('修改对象：家人 · 餐饮'), findsOneWidget);
        expect(find.textContaining('已有额度：$label'), findsOneWidget);
        expect(repo.revisionCalls, isEmpty);
      });
    }

    testWidgets('选下月时核对下月额度，确认后按下月版本提交', (tester) async {
      final repo = _FakeBudgetRepository();
      repo.targetMonth = Future.value(_withMemberBudget(repo, nextMonth: true));
      await _pumpPage(tester, repo);
      await _reviewMember(tester, nextMonth: true);
      expect(repo.getListMonthCalls.whereType<String>(), ['2026-12']);
      expect(find.textContaining('生效月：2026-12 起生效'), findsOneWidget);
      expect(find.textContaining('已有额度：¥700.00'), findsOneWidget);
      expect(find.textContaining('新额度：¥900.00'), findsOneWidget);
      expect(repo.revisionCalls, isEmpty);
      await _confirmRevision(tester);
      final call = repo.revisionCalls.single;
      expect(call.memberId, 'member-family');
      expect(call.effectiveMonth, '2026-12');
      expect(call.expectedRevision, 4);
      expect(call.amount, 900);
    });

    for (final failure in ['读取失败', '月份不匹配']) {
      testWidgets('下月额度$failure时不确认也不写入', (tester) async {
        final repo = _FakeBudgetRepository();
        await _pumpPage(tester, repo);
        // By default the fake returns the current month even for future reads.
        if (failure == '读取失败') repo.getListErrors = 1;
        await _reviewMember(tester, nextMonth: true);
        expect(repo.getListMonthCalls.whereType<String>(), ['2026-12']);
        expect(find.textContaining('目标月份预算读取失败'), findsOneWidget);
        expect(find.widgetWithText(FilledButton, '确认生效'), findsNothing);
        expect(repo.revisionCalls, isEmpty);
      });
    }

    testWidgets('下月读取期间阻止重复打开，切换会话后丢弃旧结果', (tester) async {
      final repo = _FakeBudgetRepository();
      final response = Completer<BudgetListResponse>();
      repo.targetMonth = response.future;
      await _pumpPage(tester, repo);
      await tester.scrollUntilVisible(find.text('成员'), 300);
      final add = find.byKey(const ValueKey('budget-member-add'));
      final open = tester.widget<IconButton>(add).onPressed!;
      await _reviewMember(tester, nextMonth: true, pending: true);
      expect(find.bySemanticsLabel('正在核对生效月额度'), findsOneWidget);
      expect(add, findsNothing);
      open();
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.byType(TextFormField), findsNothing);
      final container = ProviderScope.containerOf(
        tester.element(find.byType(BudgetPage)),
      );
      container.read(ledgerSessionRevisionProvider.notifier).bump();
      response.complete(_withMemberBudget(repo, nextMonth: true));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(FilledButton, '确认生效'), findsNothing);
      expect(repo.revisionCalls, isEmpty);
    });
  });
}

BudgetListResponse _withMemberBudget(
  _FakeBudgetRepository repo, {
  bool category = false,
  bool nextMonth = false,
  String basis = 'recorded',
}) {
  final list = repo.budgetList;
  final known = basis != 'inactive' && basis != 'unknown';
  final amount = nextMonth ? 700.0 : 500.0;
  return BudgetListResponse(
    metadata: nextMonth
        ? const BudgetMetadata(
            contractVersion: 1,
            month: '2026-12',
            currentMonth: '2026-11',
            nextMonth: '2026-12',
            monthTimezone: 'Local',
          )
        : list.metadata,
    totalBudget: list.totalBudget,
    categoryBudgets: list.categoryBudgets,
    memberBudgets: [
      if (category) ...list.memberBudgets,
      BudgetItem(
        id: 'member-budget-test',
        categoryId: category ? 'cat-food' : null,
        categoryName: category ? '餐饮' : '',
        memberId: 'member-family',
        memberName: '家人',
        amount: known ? amount : null,
        spent: 0,
        remaining: known ? amount : null,
        percentage: known ? 0 : null,
        alertThreshold: 80,
        latestRevision: nextMonth ? 4 : 3,
        scopeBasis: basis,
        isActive: known,
      ),
    ],
  );
}

Future<void> _reviewMember(
  WidgetTester tester, {
  String? category,
  bool nextMonth = false,
  bool pending = false,
}) async {
  await tester.scrollUntilVisible(find.text('成员'), 300);
  await tester.tap(find.byKey(const ValueKey('budget-member-add')));
  await tester.pumpAndSettle();
  if (category != null) await _chooseCategory(tester, category);
  await tester.enterText(find.byType(TextFormField), '900');
  await (nextMonth ? _chooseNextMonth(tester) : _chooseCurrentMonth(tester));
  await tester.tap(find.widgetWithText(FilledButton, '保存预算'));
  if (pending) {
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    return;
  }
  await tester.pumpAndSettle();
}

Future<void> _chooseCurrentMonth(WidgetTester tester) async {
  await tester.tap(find.byKey(const ValueKey('budget-effective-month')));
  await tester.pumpAndSettle();
  await tester.tap(find.text('本月（2026-11）').last);
  await tester.pumpAndSettle();
}

Future<void> _chooseNextMonth(WidgetTester tester) async {
  await tester.tap(find.byKey(const ValueKey('budget-effective-month')));
  await tester.pumpAndSettle();
  await tester.tap(find.text('下月（2026-12）').last);
  await tester.pumpAndSettle();
}

Future<void> _chooseCategory(WidgetTester tester, String label) async {
  final dropdown = find.ancestor(
    of: find.text('支出分类'),
    matching: find.byType(DropdownButtonFormField<String>),
  );
  await tester.tap(dropdown);
  await tester.pumpAndSettle();
  await tester.tap(find.text(label).last);
  await tester.pumpAndSettle();
}

Future<void> _confirmRevision(
  WidgetTester tester, {
  bool stopping = false,
}) async {
  await tester.tap(
    find.widgetWithText(FilledButton, stopping ? '确认停用' : '确认生效'),
  );
  await tester.pumpAndSettle();
}

Future<void> _pumpPage(
  WidgetTester tester,
  _FakeBudgetRepository budgetRepository, {
  AppThemePalette palette = AppThemePalette.teal,
  bool narrow = false,
  AppThemeAppearance appearance = AppThemeAppearance.classic,
  ThemeMode mode = ThemeMode.light,
  List<Category> categories = const [
    Category(
      id: 'cat-food',
      name: '餐饮',
      type: CategoryType.expense,
      icon: '🍽️',
      color: '#EF4444',
      isSystem: true,
      sortOrder: 1,
    ),
    Category(
      id: 'cat-traffic',
      name: '交通',
      type: CategoryType.expense,
      icon: '🚗',
      color: '#3B82F6',
      isSystem: true,
      sortOrder: 2,
    ),
  ],
  List<FamilyMember> familyMembers = const [
    FamilyMember(
      id: 'member-family',
      name: '家人',
      relationship: '家人',
      color: '#2563EB',
      isDefault: true,
      isEnabled: true,
    ),
  ],
}) async {
  tester.view.physicalSize = narrow
      ? const Size(320, 740)
      : const Size(1200, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        budgetRepositoryProvider.overrideWithValue(budgetRepository),
        categoryRepositoryProvider.overrideWithValue(
          _FakeCategoryRepository(categories: categories),
        ),
        familyMembersProvider.overrideWith((ref) async => familyMembers),
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme(palette, appearance),
        darkTheme: AppTheme.darkTheme(palette, appearance),
        themeMode: mode,
        home: Builder(
          builder: (context) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: TextScaler.linear(narrow ? 1.6 : 1)),
            child: const BudgetPage(),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

class _FakeBudgetRepository implements BudgetRepository {
  BudgetListResponse budgetList = const BudgetListResponse(
    metadata: BudgetMetadata(
      contractVersion: 1,
      month: '2026-11',
      currentMonth: '2026-11',
      nextMonth: '2026-12',
      monthTimezone: 'Local',
    ),
    totalBudget: BudgetItem(
      id: 'total',
      categoryId: null,
      categoryName: '',
      amount: 3000,
      spent: 1200,
      remaining: 1800,
      percentage: 40,
      alertThreshold: 80,
    ),
    categoryBudgets: [
      BudgetItem(
        id: 'budget-food',
        categoryId: 'cat-food',
        categoryName: '餐饮',
        amount: 800,
        spent: 700,
        remaining: 100,
        percentage: 87,
        alertThreshold: 80,
      ),
    ],
    memberBudgets: [
      BudgetItem(
        id: 'member-budget-family',
        categoryId: null,
        categoryName: '',
        memberId: 'member-family',
        memberName: '家人',
        amount: 1200,
        spent: 420,
        remaining: 780,
        percentage: 35,
        alertThreshold: 80,
      ),
    ],
  );

  var getListCalls = 0;
  var getListErrors = 0;
  Future<BudgetListResponse>? targetMonth;
  final List<String?> getListMonthCalls = [];
  String? setTotalError;

  final List<_SetTotalCall> setTotalCalls = [];
  final List<_SetCategoryCall> setCategoryCalls = [];
  final List<String> deleteCalls = [];
  final List<BudgetRevisionRequest> revisionCalls = [];

  @override
  Future<BudgetRevision> saveRevision(BudgetRevisionRequest request) async {
    revisionCalls.add(request);
    if (setTotalError != null) throw StateError(setTotalError!);
    return BudgetRevision(
      id: 'revision-1',
      budgetId: 'synthetic-budget',
      revision: 1,
      effectiveMonth: request.effectiveMonth,
      amount: request.amount,
      alertThreshold: request.alertThreshold,
      isActive: request.isActive,
    );
  }

  @override
  Future<void> deleteBudget(String id) async {
    deleteCalls.add(id);
    budgetList = BudgetListResponse(
      totalBudget: budgetList.totalBudget,
      categoryBudgets: budgetList.categoryBudgets
          .where((budget) => budget.id != id)
          .toList(),
      memberBudgets: budgetList.memberBudgets,
    );
  }

  @override
  Future<BudgetListResponse?> getList({String? month}) async {
    getListCalls += 1;
    getListMonthCalls.add(month);
    if (getListErrors > 0) {
      getListErrors -= 1;
      throw StateError('预算加载失败');
    }
    if (month != null && targetMonth != null) return targetMonth!;
    return budgetList;
  }

  @override
  Future<BudgetItem?> setCategoryBudget({
    required String categoryId,
    required double amount,
    required int alertThreshold,
    String? memberId,
  }) async {
    setCategoryCalls.add(
      _SetCategoryCall(
        categoryId: categoryId,
        amount: amount,
        alertThreshold: alertThreshold,
        memberId: memberId,
      ),
    );
    final item = BudgetItem(
      id: 'budget-$categoryId',
      categoryId: categoryId,
      categoryName: '交通',
      amount: amount,
      spent: 0,
      remaining: amount,
      percentage: 0,
      alertThreshold: alertThreshold,
    );
    budgetList = BudgetListResponse(
      totalBudget: budgetList.totalBudget,
      categoryBudgets: [...budgetList.categoryBudgets, item],
      memberBudgets: budgetList.memberBudgets,
    );
    return item;
  }

  @override
  Future<BudgetItem?> setTotalBudget({
    required double amount,
    required int alertThreshold,
    String? memberId,
  }) async {
    setTotalCalls.add(
      _SetTotalCall(
        amount: amount,
        alertThreshold: alertThreshold,
        memberId: memberId,
      ),
    );
    final error = setTotalError;
    if (error != null) {
      throw StateError(error);
    }
    final item = BudgetItem(
      id: 'total',
      categoryId: null,
      categoryName: '',
      amount: amount,
      spent: 1200,
      remaining: amount - 1200,
      percentage: 1200 / amount * 100,
      alertThreshold: alertThreshold,
    );
    budgetList = BudgetListResponse(
      totalBudget: item,
      categoryBudgets: budgetList.categoryBudgets,
      memberBudgets: budgetList.memberBudgets,
    );
    return item;
  }
}

class _FakeCategoryRepository implements CategoryRepository {
  _FakeCategoryRepository({
    this.categories = const [
      Category(
        id: 'cat-food',
        name: '餐饮',
        type: CategoryType.expense,
        icon: '🍽️',
        color: '#EF4444',
        isSystem: true,
        sortOrder: 1,
      ),
      Category(
        id: 'cat-traffic',
        name: '交通',
        type: CategoryType.expense,
        icon: '🚗',
        color: '#3B82F6',
        isSystem: true,
        sortOrder: 2,
      ),
    ],
  });

  final List<Category> categories;

  @override
  Future<Category> create(CreateCategoryRequest request) {
    throw UnimplementedError();
  }

  @override
  Future<void> delete(String id) {
    throw UnimplementedError();
  }

  @override
  Future<CategoryListResult> list(CategoryType type) async {
    return CategoryListResult(categories: categories);
  }

  @override
  Future<Category> update(String id, UpdateCategoryRequest request) {
    throw UnimplementedError();
  }
}

class _SetTotalCall {
  const _SetTotalCall({
    required this.amount,
    required this.alertThreshold,
    this.memberId,
  });

  final double amount;
  final int alertThreshold;
  final String? memberId;
}

class _SetCategoryCall {
  const _SetCategoryCall({
    required this.categoryId,
    required this.amount,
    required this.alertThreshold,
    this.memberId,
  });

  final String categoryId;
  final double amount;
  final int alertThreshold;
  final String? memberId;
}
