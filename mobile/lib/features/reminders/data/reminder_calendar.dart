import 'dart:convert';
import 'dart:math';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'reminder_repository.dart';

String _label(DateTime date) => date.toIso8601String().substring(0, 10);

DateTime? _boundary(String raw) {
  final match = RegExp(
    r'^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)?$',
  ).firstMatch(raw);
  if (match == null) return null;
  final date = DateTime.tryParse('${match[1]}T09:00:00');
  return date != null && _label(date) == match[1] ? date : null;
}

// FNV-1a 128, shared with Web including HTTP LAN deployments.
String _occurrenceId(String key) {
  var hash = BigInt.parse('6c62272e07bb014262b821756295c58d', radix: 16);
  final prime = BigInt.parse('1000000000000000000013b', radix: 16);
  for (final byte in utf8.encode(key)) {
    hash = ((hash ^ BigInt.from(byte)) * prime).toUnsigned(128);
  }
  return hash.toRadixString(16).padLeft(32, '0');
}

class ReminderCalendar {
  const ReminderCalendar._(this.date, this.alarm, this.days, this._uid);

  final String date;
  final String alarm;
  final int days;
  final String _uid;
  String get filename => 'reminder-${date.replaceAll('-', '')}.ics';

  static ReminderCalendar? preview(ReminderItem item, DateTime now) {
    final balance = item.currentBalance;
    if (!item.calendarFieldsValid ||
        !item.isEnabled ||
        item.paidOffAt != null ||
        item.id.trim().isEmpty ||
        (balance != null && (!balance.isFinite || balance <= 0)) ||
        item.paymentDay < 1 ||
        item.paymentDay > 31 ||
        item.advanceDays < 0 ||
        item.advanceDays > 365) {
      return null;
    }
    final start = item.startDate == null ? now : _boundary(item.startDate!);
    final end = item.targetDate == null ? null : _boundary(item.targetDate!);
    if (start == null || (item.targetDate != null && end == null)) return null;
    final base = start.isAfter(now) ? start : now;
    DateTime monthly(int month) => DateTime(
      base.year,
      month,
      min(item.paymentDay, DateTime(base.year, month + 1, 0).day),
      9,
    );
    var due = monthly(base.month);
    if (_label(due).compareTo(_label(base)) < 0) due = monthly(base.month + 1);
    if (_label(due).compareTo(_label(now)) <= 0 ||
        (end != null && due.isAfter(end))) {
      return null;
    }
    final alarm = DateTime(due.year, due.month, due.day - item.advanceDays, 9);
    final days = alarm.isAfter(now) ? item.advanceDays : 0;
    final key = 'reminder:${item.id}:${_label(due).replaceAll('-', '')}';
    return ReminderCalendar._(
      _label(due),
      _label(days > 0 ? alarm : due),
      days,
      _occurrenceId(key),
    );
  }

  Uint8List bytes(DateTime now) {
    final stamp = now
        .toUtc()
        .toIso8601String()
        .substring(0, 19)
        .replaceAll(RegExp('[-:]'), '');
    // Floating local time keeps 09:00 across daylight-saving boundaries.
    return utf8.encode(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//PersonalLedger//Reminders//ZH',
        'BEGIN:VEVENT',
        'UID:$_uid@reminders.personal-ledger.invalid',
        'DTSTAMP:${stamp}Z',
        'DTSTART:${date.replaceAll('-', '')}T090000',
        'DURATION:PT15M',
        'SUMMARY:到期提醒',
        'CLASS:PRIVATE',
        'TRANSP:TRANSPARENT',
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'DESCRIPTION:到期提醒',
        days > 0 ? 'TRIGGER:-P${days}D' : 'TRIGGER:PT0S',
        'END:VALARM',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n'),
    );
  }
}

typedef CalendarSaver = Future<bool> Function(
  ReminderCalendar calendar,
  bool Function() current,
);
final calendarSaverProvider = Provider<CalendarSaver>(
  (ref) => saveReminderCalendar,
);

Future<bool> saveReminderCalendar(
  ReminderCalendar calendar,
  bool Function() current,
) async {
  if (!current()) return false;
  final uri = await FilePicker.saveFile(
    dialogTitle: '保存日历文件',
    fileName: calendar.filename,
    mimeType: 'text/calendar',
    darwinOptions: const DarwinOptions(saveExtensions: ['ics']),
    linuxOptions: const LinuxOptions(saveExtensions: ['ics']),
    windowsOptions: const WindowsOptions(saveExtensions: ['ics']),
    bytes: calendar.bytes(DateTime.now()),
  );
  return uri != null && uri.toString().isNotEmpty && current();
}
