import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/ai/data/ai_report_repository.dart';
import 'package:personal_ledger/features/ai/presentation/ai_reports_page.dart';

void main() {
  test(
    'monthly budget snapshot retains its own period and negative remainder',
    () {
      final snapshot = AIReportSnapshotData.parse('''{
      "budget": {"period_start":"2026-05-01","period_end":"2026-05-24",
        "settings_basis":"current_budget_settings","spent":1120,"remaining":-820},
      "account_changes":[{"account_name":"账户1","balance_delta":-120}]
    }''');
      expect(snapshot.budget?.periodStart, '2026-05-01');
      expect(snapshot.budget?.periodEnd, '2026-05-24');
      expect(snapshot.budget?.spent, 1120);
      expect(snapshot.budget?.remaining, -820);
      expect(snapshot.accountChanges.single.balanceDelta, -120);
    },
  );

  test(
    'legacy report keeps account facts without inventing a monthly budget period',
    () {
      final snapshot = AIReportSnapshotData.parse('''{
      "budget":{"monthly_budget":300,"spent":120,"remaining":180},
      "account_changes":[{"account_name":"账户1","balance_delta":380}]
    }''');
      expect(snapshot.budget, isNull);
      expect(snapshot.accountChanges.single.balanceDelta, 380);
    },
  );

  test('missing total budget does not become a zero allowance', () {
    final budget = AIReportBudgetData.parse({
      'period_start': '2026-05-01',
      'period_end': '2026-05-24',
      'settings_basis': 'current_budget_settings',
      'spent': 120,
      'remaining': null,
    });
    expect(budget?.spent, 120);
    expect(budget?.remaining, isNull);
  });

  test('malformed budget values do not replace valid account changes', () {
    final snapshot = AIReportSnapshotData.parse('''{
      "budget":{"period_start":42,"spent":"NaN"},
      "account_changes":[{"account_name":"账户1","balance_delta":380}]
    }''');
    expect(snapshot.budget, isNull);
    expect(snapshot.accountChanges.single.balanceDelta, 380);
  });

  for (final basis in ['recorded', 'unknown', 'inactive']) {
    test('AI budget $basis retains actual spending and nullable allowance', () {
      final snapshot = AIReportSnapshotData.parse(
        jsonEncode({'budget': _budget(basis)}),
      );
      expect(snapshot.budget, isNotNull);
      expect(snapshot.budget!.spent, 120);
      expect(snapshot.budget!.remaining, basis == 'recorded' ? 180 : isNull);
      expect(snapshot.budget!.periodStart, '2026-11-01');
      expect(snapshot.budget!.periodEnd, '2026-11-03');
    });
  }

  for (final entry in const {
    'current_budget_settings': '按生成时的预算设置试算',
    'recorded': '按该月已记录额度计算',
    'unknown': '额度未知',
    'inactive': '已停用',
  }.entries) {
    testWidgets('AI 月预算 ${entry.key} 不丢失或误标', (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            aiReportsProvider.overrideWith(
              (ref) async => [
                AIReportSummary(
                  id: 'budget-snapshot',
                  reportType: 'weekly',
                  status: 'completed',
                  periodStart: '2026-11-01',
                  periodEnd: '2026-11-03',
                  providerName: '测试快照',
                  model: 'fixture',
                  contentJson: '{"summary":"仅展示保存的快照"}',
                  snapshotJson: jsonEncode({'budget': _budget(entry.key)}),
                ),
              ],
            ),
            aiReportScheduleProvider.overrideWith(
              (ref) async => const AIReportScheduleSettings(),
            ),
            aiProviderSetupProvider.overrideWith(
              (ref) async =>
                  const AIProviderSetupData(presets: [], providers: []),
            ),
          ],
          child: const MaterialApp(home: AIReportsPage()),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('每周总结'));
      await tester.pumpAndSettle();
      expect(find.textContaining('月预算进度'), findsOneWidget);
      expect(find.textContaining(entry.value), findsOneWidget);
      expect(find.textContaining('已用 ¥120.00'), findsOneWidget);
      expect(find.textContaining('按当前预算设置计算'), findsNothing);
      if (entry.key == 'unknown' || entry.key == 'inactive') {
        expect(find.textContaining('剩余 ¥0.00'), findsNothing);
        expect(find.textContaining('未设置总预算'), findsNothing);
      }
    });
  }
}

Map<String, dynamic> _budget(String basis) {
  final known = basis == 'recorded' || basis == 'current_budget_settings';
  return {
    'period_start': '2026-11-01',
    'period_end': '2026-11-03',
    'settings_basis': basis,
    'monthly_budget': known ? 300 : null,
    'spent': 120,
    'remaining': known ? 180 : null,
    'used_percent': known ? 40 : null,
    'over_budget_categories': [],
    'member_budgets': [],
  };
}
