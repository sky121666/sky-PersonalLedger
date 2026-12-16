import 'dart:async';
import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/providers/core_providers.dart';
import 'package:personal_ledger/features/reminders/data/reminder_calendar.dart';
import 'package:personal_ledger/features/reminders/data/reminder_repository.dart';
import 'package:personal_ledger/features/reminders/presentation/reminder_page.dart';

ReminderItem item([Map<String, dynamic> overrides = const {}]) =>
    ReminderItem.fromJson(<String, dynamic>{
      'id': 'r1',
      'payment_day': 31,
      'advance_days': 3,
      'is_enabled': true,
      'name': '张三',
      'remark': '秘密',
      'account_id': '账户',
      'amount': 123456,
      ...overrides,
    });

void main() {
  final now = DateTime(2028, 2, 1);
  test('月底按本地日历并与列表一致，UTC 时间戳、稳定 UID、无业务字段', () {
    final event = ReminderCalendar.preview(item(), now)!;
    expect(event.filename, 'reminder-20280229.ics');
    expect(event.alarm, '2028-02-26');
    expect(item().daysUntilPayment(now), 28);
    final data = utf8.decode(event.bytes(DateTime.utc(2028, 1, 31, 23, 5)));
    expect(data, contains('DTSTAMP:20280131T230500Z\r\n'));
    expect(data, contains('DTSTART:20280229T090000\r\n'));
    expect(data, contains('TRIGGER:-P3D\r\n'));
    expect(data, contains('UID:e7835124cc37dde4a91cf8d8778009df@'));
    expect(data, endsWith('END:VCALENDAR\r\n'));
    expect(data, isNot(matches(RegExp('张三|秘密|账户|123456|RRULE'))));
    for (final line in data.split('\r\n')) {
      expect(utf8.encode(line).length, lessThanOrEqualTo(75));
    }
    expect(
      ReminderCalendar.preview(item(), DateTime(2027, 2, 27, 17))!.days,
      0,
    );
    expect(
      ReminderCalendar.preview(
        item({'payment_day': 1}),
        DateTime(2027, 12, 30),
      )!.date,
      '2028-01-01',
    );
  });

  test('忽略无效、已停用、已还清、今天及超期记录', () {
    for (final fields in <Map<String, dynamic>>[
      {'id': ''},
      {'payment_day': 32},
      {'payment_day': 1},
      {'advance_days': -1},
      {'is_enabled': null},
      {'is_enabled': false},
      {'paid_off_at': '2028-01-01'},
      {'current_balance': 0},
      {'target_date': '2028-02-28'},
      {'start_date': '2027-02-29'},
    ]) {
      expect(
        ReminderCalendar.preview(item(fields), now),
        isNull,
        reason: fields.toString(),
      );
    }
  });

  test('系统文件选择器收到 UTF-8 文件内容，取消与 URI 成功分开处理', () async {
    final picker = _CalendarPicker();
    FilePickerPlatform.instance = picker;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    final event = ReminderCalendar.preview(item(), now)!;
    for (final platform in [TargetPlatform.iOS, TargetPlatform.android]) {
      debugDefaultTargetPlatformOverride = platform;
      picker.destination = null;
      expect(await saveReminderCalendar(event, () => true), isFalse);
      picker.destination = 'content://fixture/reminder.ics';
      expect(await saveReminderCalendar(event, () => true), isTrue);
      expect(picker.name, 'reminder-20280229.ics');
      expect(utf8.decode(picker.data!), contains('SUMMARY:到期提醒'));
    }
  });

  for (final mode in ['cancel', 'failure', 'changed', 'late', 'saved']) {
    testWidgets('单笔导出 $mode', (tester) async {
      final pending = Completer<bool>();
      var calls = 0;
      final day = DateTime.now().day == 1 ? 2 : 1;
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            reminderDashboardProvider.overrideWith(
              (ref) async => ReminderDashboard(
                reminders: [
                  item({'payment_day': day}),
                ],
                summary: const DebtSummary.empty(),
                accounts: const [],
              ),
            ),
            calendarSaverProvider.overrideWithValue((calendar, current) async {
              calls++;
              if (mode == 'failure') throw Exception('private');
              if (mode == 'late') return pending.future;
              return mode == 'saved';
            }),
          ],
          child: MaterialApp(
            theme: ThemeData.dark(),
            home: const ReminderPage(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final scope = ProviderScope.containerOf(
        tester.element(find.byType(ReminderPage)),
        listen: false,
      );
      for (final key in [
        'reminder-toggle-details-r1',
        'reminder-more-menu-r1',
      ]) {
        await tester.tap(find.byKey(ValueKey(key)));
        await tester.pumpAndSettle();
      }
      await tester.tap(find.text('导出日历'));
      await tester.pumpAndSettle();
      expect(calls, 0);
      if (mode == 'changed') {
        scope.read(ledgerSessionRevisionProvider.notifier).bump();
      }
      await tester.tap(find.text('保存 .ics'));
      await tester.pumpAndSettle();
      if (mode == 'late') {
        scope.read(ledgerSessionRevisionProvider.notifier).bump();
        pending.complete(true);
        await tester.pumpAndSettle();
      }
      expect(calls, mode == 'changed' ? 0 : 1);
      expect(
        find.textContaining('文件已保存'),
        mode == 'saved' ? findsOneWidget : findsNothing,
      );
      expect(
        find.textContaining('保存日历文件失败'),
        mode == 'failure' ? findsOneWidget : findsNothing,
      );
    });
  }
}

class _CalendarPicker extends FilePickerPlatform {
  String? destination;
  String? name;
  Uint8List? data;

  @override
  Future<Uri?> saveFile({
    required String fileName,
    required Uint8List bytes,
    required String mimeType,
    String? dialogTitle,
    String? initialDirectory,
    List<String>? allowedExtensions,
    Function(FilePickerStatus)? onFileSaving,
    DarwinOptions darwinOptions = const DarwinOptions(),
    WindowsOptions windowsOptions = const WindowsOptions(),
    LinuxOptions linuxOptions = const LinuxOptions(),
    WebOptions webOptions = const WebOptions(),
  }) async {
    name = fileName;
    data = bytes;
    return destination == null ? null : Uri.parse(destination!);
  }
}
