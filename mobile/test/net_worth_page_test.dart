import 'package:material_ui/material_ui.dart';
import 'package:personal_ledger/core/providers/retry_policy.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/api_exception.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_commands.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_decision_journal.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_models.dart';
import 'package:personal_ledger/features/net_worth/data/net_worth_repository.dart';
import 'package:personal_ledger/features/net_worth/presentation/net_worth_page.dart';

import 'net_worth_test_support.dart';

void main() {
  group('NetWorthPage', () {
    testWidgets('刷新后切换账本，加载或失败时都不显示旧净值', (tester) async {
      final account = NotifierProvider<_Owner, int>(_Owner.new);
      final first = FakeNetWorthRepository();
      final other = FakeNetWorthRepository(
        snapshot: buildNetWorthSnapshot(accountAssets: 950),
        currentErrors: [const ApiException(message: '暂不可用')],
      );
      final container = ProviderContainer(
        retry: manualRetryOnly,
        overrides: [
          netWorthRepositoryProvider.overrideWith(
            (ref) => ref.watch(account) == 1 ? first : other,
          ),
        ],
      );
      addTearDown(container.dispose);
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const MaterialApp(home: NetWorthPage()),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('net-worth-refresh')));
      await tester.pumpAndSettle();
      expect(find.text('¥700.00'), findsWidgets);
      container.read(account.notifier).set(2);
      await tester.pump();
      expect(find.text('¥700.00'), findsNothing);
      await tester.pumpAndSettle();
      expect(find.text('净值暂不可用'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('net-worth-refresh')));
      await tester.pumpAndSettle();
      expect(find.text('¥950.00'), findsWidgets);
    });

    testWidgets('待核对时分开显示账户净值、确认后净值与已确认小计', (tester) async {
      final repository = FakeNetWorthRepository(
        snapshot: buildNetWorthSnapshot(
          confirmedReceivable: 300,
          coverage: NetWorthCoverage.pending,
          pendingCount: 1,
          candidates: [buildCandidate()],
        ),
      );
      await _pumpPage(tester, repository);

      expect(
        _text(tester, const ValueKey('net-worth-account-value')),
        '¥700.00',
      );
      expect(_text(tester, const ValueKey('net-worth-confirmed-value')), '待核对');
      expect(
        _text(tester, const ValueKey('net-worth-confirmed-subtotal')),
        contains('¥1,000.00'),
      );
      expect(
        _text(tester, const ValueKey('net-worth-pending-warning')),
        contains('1 项待核对'),
      );
      expect(find.text('张三借款'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('net-worth-pending-lending:loan-1')),
        findsOneWidget,
      );
      expect(find.textContaining('应收 · 借贷'), findsOneWidget);
      expect(find.text('¥300.00'), findsOneWidget);
      expect(find.byKey(const ValueKey('asset-trend-card')), findsOneWidget);
      expect(find.text('核对来源 · 1'), findsOneWidget);
    });

    testWidgets('覆盖完整时只显示确认后净值并说明口径', (tester) async {
      final repository = FakeNetWorthRepository(
        snapshot: buildNetWorthSnapshot(
          confirmedReceivable: 300,
          coverage: NetWorthCoverage.complete,
          candidates: [buildCandidate(decision: NetWorthDecisionKind.include)],
        ),
      );
      await _pumpPage(tester, repository);

      expect(
        _text(tester, const ValueKey('net-worth-account-value')),
        '¥700.00',
      );
      expect(
        _text(tester, const ValueKey('net-worth-confirmed-value')),
        '¥1,000.00',
      );
      expect(
        find.byKey(const ValueKey('net-worth-pending-warning')),
        findsNothing,
      );
      expect(find.text('已完整'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('net-worth-pending-empty')),
        findsNothing,
      );
      expect(find.text('当前净值'), findsNothing);
      expect(find.textContaining('账户内 2 项计划与提醒只作分解'), findsNothing);
    });

    testWidgets('核对来源并独立纳入后使用服务端返回的新快照', (tester) async {
      final repository = FakeNetWorthRepository(
        snapshot: buildNetWorthSnapshot(
          confirmedReceivable: 300,
          coverage: NetWorthCoverage.pending,
          pendingCount: 1,
          candidates: [buildCandidate()],
        ),
        decideResult: buildNetWorthSnapshot(
          confirmedReceivable: 300,
          coverage: NetWorthCoverage.complete,
          candidates: [buildCandidate(decision: NetWorthDecisionKind.include)],
        ),
      );
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('net-worth-review-open')));
      await tester.pumpAndSettle();
      expect(find.text('核对净值来源'), findsOneWidget);

      await tester.ensureVisible(
        find.byKey(const ValueKey('net-worth-candidate-lending:loan-1')),
      );
      await tester.tap(
        find.byKey(const ValueKey('net-worth-candidate-lending:loan-1')),
      );
      await tester.pumpAndSettle();
      await tester.ensureVisible(
        find.byKey(const ValueKey('net-worth-choice-include')),
      );
      await tester.tap(find.byKey(const ValueKey('net-worth-choice-include')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(
        find.byKey(const ValueKey('net-worth-acknowledge')),
      );
      await tester.tap(find.byKey(const ValueKey('net-worth-acknowledge')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const ValueKey('net-worth-save')));
      await tester.tap(find.byKey(const ValueKey('net-worth-save')));
      await tester.pumpAndSettle();

      expect(repository.decideCalls, 1);
      final decision = repository.decisions.single;
      expect(decision.decision, NetWorthDecisionKind.include);
      expect(decision.expectedRevision, 0);
      expect(decision.sourceRevision, testHashA);
      expect(decision.sourceId, 'loan-1');
      expect(
        _text(tester, const ValueKey('net-worth-confirmed-value')),
        '¥1,000.00',
      );
      expect(
        find.byKey(const ValueKey('net-worth-review-open')),
        findsOneWidget,
      );
    });

    testWidgets('选择代表记录时提交目标类型、ID 与目标哈希', (tester) async {
      final repository = FakeNetWorthRepository(
        snapshot: buildNetWorthSnapshot(
          confirmedReceivable: 300,
          coverage: NetWorthCoverage.pending,
          pendingCount: 1,
          candidates: [buildCandidate()],
          representationTargets: [buildTarget()],
        ),
      );
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('net-worth-review-open')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const ValueKey('net-worth-candidate-lending:loan-1')),
      );
      await tester.pumpAndSettle();
      await tester.ensureVisible(
        find.byKey(const ValueKey('net-worth-choice-represented')),
      );
      await tester.tap(
        find.byKey(const ValueKey('net-worth-choice-represented')),
      );
      await tester.pumpAndSettle();
      await tester.ensureVisible(
        find.byKey(const ValueKey('net-worth-target-account:account-1')),
      );
      await tester.tap(
        find.byKey(const ValueKey('net-worth-target-account:account-1')),
      );
      await tester.pumpAndSettle();
      await tester.ensureVisible(
        find.byKey(const ValueKey('net-worth-acknowledge')),
      );
      await tester.tap(find.byKey(const ValueKey('net-worth-acknowledge')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const ValueKey('net-worth-save')));
      await tester.tap(find.byKey(const ValueKey('net-worth-save')));
      await tester.pumpAndSettle();

      final decision = repository.decisions.single;
      expect(decision.decision, NetWorthDecisionKind.represented);
      expect(decision.representedByType, NetWorthTargetType.account);
      expect(decision.representedById, 'account-1');
      expect(decision.representedByRevision, testHashB);
    });

    testWidgets('冲突时保留原快照并提示重新加载，不展示虚假成功', (tester) async {
      final repository =
          FakeNetWorthRepository(
              snapshot: buildNetWorthSnapshot(
                confirmedReceivable: 300,
                coverage: NetWorthCoverage.pending,
                pendingCount: 1,
                candidates: [buildCandidate()],
              ),
            )
            ..decideError = const ApiException(
              message: '来源余额或确认关系已变化，请刷新后重新核对。',
              statusCode: 409,
              code: 40900,
            );
      await _pumpPage(tester, repository);

      await tester.tap(find.byKey(const ValueKey('net-worth-review-open')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const ValueKey('net-worth-candidate-lending:loan-1')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('net-worth-choice-include')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('net-worth-acknowledge')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const ValueKey('net-worth-save')));
      await tester.tap(find.byKey(const ValueKey('net-worth-save')));
      await tester.pumpAndSettle();

      expect(
        _text(tester, const ValueKey('net-worth-action-error')),
        contains('来源余额或确认关系已变化'),
      );
      expect(
        find.byKey(const ValueKey('net-worth-stale-note')),
        findsOneWidget,
      );
      expect(
        _text(tester, const ValueKey('net-worth-account-value')),
        '¥700.00',
      );
      expect(_text(tester, const ValueKey('net-worth-confirmed-value')), '待核对');
    });

    testWidgets('存在未确认请求时只能重试同一确认', (tester) async {
      final journal = NetWorthDecisionJournal.memory(owner: 'test');
      const payload = NetWorthDecisionRequest(
        sourceType: NetWorthSourceType.lending,
        sourceId: 'loan-1',
        sourceRevision: testHashA,
        expectedRevision: 0,
        decision: NetWorthDecisionKind.include,
      );
      await journal.claim(payload);
      final repository = FakeNetWorthRepository(
        snapshot: buildNetWorthSnapshot(
          confirmedReceivable: 300,
          coverage: NetWorthCoverage.pending,
          pendingCount: 1,
          candidates: [buildCandidate()],
        ),
        decideResult: buildNetWorthSnapshot(
          confirmedReceivable: 300,
          coverage: NetWorthCoverage.complete,
        ),
      );
      await _pumpPage(tester, repository, journal: journal);

      await tester.tap(find.byKey(const ValueKey('net-worth-review-open')));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('net-worth-retry-confirm')),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('net-worth-save')), findsNothing);

      await tester.tap(find.byKey(const ValueKey('net-worth-retry-confirm')));
      await tester.pumpAndSettle();

      expect(repository.decisions.single, payload);
      expect(await journal.read(), isNull);
      expect(
        _text(tester, const ValueKey('net-worth-confirmed-value')),
        '¥1,000.00',
      );
    });

    testWidgets('加载失败时展示可重试错误', (tester) async {
      final repository = FakeNetWorthRepository()
        ..currentErrors.add(
          const FormatException('扩展净值接口尚不支持当前核对契约，请更新服务后重试。'),
        );
      await _pumpPage(tester, repository);

      expect(find.text('净值暂不可用'), findsOneWidget);
      expect(find.textContaining('扩展净值接口尚不支持当前核对契约'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilledButton, '重试'));
      await tester.pumpAndSettle();

      expect(repository.currentCalls, 2);
      expect(
        _text(tester, const ValueKey('net-worth-account-value')),
        '¥700.00',
      );
    });

    testWidgets('窄屏暗色模式下保持单列且不溢出', (tester) async {
      final repository = FakeNetWorthRepository(
        snapshot: buildNetWorthSnapshot(
          confirmedReceivable: 300,
          coverage: NetWorthCoverage.pending,
          pendingCount: 1,
          candidates: [buildCandidate(title: '一段很长很长的应收名称用于检查窄屏换行')],
        ),
      );
      await _pumpPage(
        tester,
        repository,
        dark: true,
        size: const Size(360, 900),
      );

      expect(tester.takeException(), isNull);
      expect(find.widgetWithText(AppBar, '净值'), findsOneWidget);
      expect(
        _text(tester, const ValueKey('net-worth-account-value')),
        '¥700.00',
      );

      await tester.drag(
        find.byKey(const ValueKey('net-worth-list')),
        const Offset(0, -700),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.byKey(const ValueKey('asset-trend-card')), findsOneWidget);
    });
  });
}

String _text(WidgetTester tester, Key key) {
  return tester.widget<Text>(find.byKey(key)).data ?? '';
}

Future<void> _pumpPage(
  WidgetTester tester,
  FakeNetWorthRepository repository, {
  NetWorthDecisionJournal? journal,
  bool dark = false,
  Size size = const Size(430, 1400),
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    ProviderScope(
      retry: manualRetryOnly,
      overrides: [
        netWorthRepositoryProvider.overrideWithValue(repository),
        netWorthDecisionJournalProvider.overrideWith(
          (ref) async =>
              journal ?? NetWorthDecisionJournal.memory(owner: 'test'),
        ),
      ],
      child: MaterialApp(
        theme: _theme(Brightness.light),
        darkTheme: _theme(Brightness.dark),
        themeMode: dark ? ThemeMode.dark : ThemeMode.light,
        home: const NetWorthPage(),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

ThemeData _theme(Brightness brightness) {
  return ThemeData(
    useMaterial3: true,
    colorScheme: ColorScheme.fromSeed(
      seedColor: const Color(0xFF0F766E),
      brightness: brightness,
    ),
  );
}

class _Owner extends Notifier<int> {
  @override
  int build() => 1;
  void set(int value) => state = value;
}
