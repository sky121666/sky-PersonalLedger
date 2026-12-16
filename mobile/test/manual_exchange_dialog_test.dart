import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/transactions/presentation/manual_exchange_dialog.dart';

void main() {
  test('整数精度半入，替换已有标记并保留前后备注', () {
    final value = manualExchange('USD', '1.00', '1.005', '咖啡 ☕');
    expect(value, (amount: '1.01', remark: '咖啡 ☕ 【折算 USD 1.00 × 1.005 CNY】'));
    expect(manualExchange('JPY', '100', '0.04994999', '${value.remark} 收据'), (
      amount: '4.99',
      remark: '咖啡 ☕ 【折算 JPY 100 × 0.04994999 CNY】 收据',
    ));
    expect(manualExchange('HKD', '0.01', '0.5', '').amount, '0.01');
  });

  test('拒绝无效数值、超额、舍入为零和超长备注', () {
    expect(
      () => manualExchange('EUR', '35184372088832.13', '1', ''),
      throwsFormatException,
    );
    for (final input in [
      'NaN',
      'Infinity',
      '1e5',
      '-1',
      '0',
      '0.00',
      '1.',
      '1.000000001',
      '90071992547409.92',
    ]) {
      expect(
        () => manualExchange('USD', input, '1', ''),
        throwsFormatException,
      );
      expect(
        () => manualExchange('USD', '1', input, ''),
        throwsFormatException,
      );
    }
    expect(
      () => manualExchange('EUR', '1.001', '1', ''),
      throwsFormatException,
    );
    expect(
      () => manualExchange('JPY', '0.01', '0.49', ''),
      throwsFormatException,
    );
    expect(
      () => manualExchange('EUR', '1', '1', '旅' * 500),
      throwsFormatException,
    );
  });

  testWidgets('暗色小屏大字和键盘下可以取消及确认', (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    ExchangeValue? result;
    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData.dark(),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async {
                result = await showDialog<ExchangeValue>(
                  context: context,
                  builder: (context) => MediaQuery(
                    data: MediaQuery.of(context).copyWith(
                      textScaler: const TextScaler.linear(1.5),
                      viewInsets: const EdgeInsets.only(bottom: 225),
                    ),
                    child: const ManualExchangeDialog(remark: '餐'),
                  ),
                );
              },
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );
    for (final action in ['取消', '填入人民币']) {
      await tester.tap(find.text('打开'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, '3');
      await tester.enterText(find.byType(TextField).last, '7.125');
      await tester.pumpAndSettle();
      expect(find.text('人民币 ¥21.38'), findsOneWidget);
      await tester.ensureVisible(find.text(action));
      await tester.pumpAndSettle();
      await tester.tap(find.text(action));
      await tester.pumpAndSettle();
      expect(find.byType(ManualExchangeDialog), findsNothing);
      if (action == '取消') expect(result, isNull);
    }
    expect(result, (amount: '21.38', remark: '餐 【折算 USD 3 × 7.125 CNY】'));
  });
}
