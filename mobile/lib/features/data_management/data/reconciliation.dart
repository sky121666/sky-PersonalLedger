import 'dart:math';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/providers/core_providers.dart';
import 'data_management_repository.dart';

final reconciliationProvider = Provider(
  (ref) => ReconciliationRepository(ref.watch(ledgerApiClientProvider)),
);

void _require(bool valid) {
  if (!valid) throw const FormatException('对账数据不完整，请重新读取');
}

String _requiredText(Object? value) {
  _require(value is String && value.trim().isNotEmpty);
  return value as String;
}

int _count(Object? value) {
  _require(value is int && value >= 0);
  return value as int;
}

int _cents(Object? raw) {
  _require(raw is num && RegExp(r'^\d+(\.\d{1,2})?$').hasMatch('$raw'));
  final parts = '$raw'.split('.');
  final cents = int.parse(
    '${parts.first}${parts.length == 1 ? '00' : parts.last.padRight(2, '0')}',
  );
  _require(cents <= 9007199254740991);
  return cents;
}

class BillEntry {
  BillEntry(Map json)
    : account = json['account'] as String,
      remark = json['remark'] as String? ?? '',
      date = json['transaction_date'] as String,
      cents = _cents(json['amount']);

  final String account, remark, date;
  final int cents;
  String get money =>
      '¥${cents ~/ 100}.${(cents % 100).toString().padLeft(2, '0')}';
}

class BillMatch extends BillEntry {
  BillMatch(super.json)
    : id = _requiredText(json['id']),
      linkable = json['linkable'] as bool;
  final String id;
  final bool linkable;
}

enum BillState { review, different, duplicate, invalid, fresh }

class BillRow extends BillEntry {
  BillRow(super.json)
    : row = _count(json['row']),
      type = json['type'] as String,
      state = json['state'] == 'new'
          ? BillState.fresh
          : BillState.values
                .where((s) => s != BillState.fresh && s.name == json['state'])
                .single,
      matches = [
        for (final item in json['matches'] as List? ?? const [])
          BillMatch(item as Map),
      ] {
    _require(row > 0 && (!needsReview || matches.isNotEmpty));
    if (state != BillState.invalid) {
      _require(
        account.trim().isNotEmpty &&
            date.isNotEmpty &&
            cents > 0 &&
            {'income', 'expense'}.contains(type),
      );
    }
    _require(matches.map((e) => e.id).toSet().length == matches.length);
    for (final match in matches) {
      _require(
        !match.linkable ||
            (state == BillState.review &&
                match.cents == cents &&
                match.account == account),
      );
    }
  }
  final int row;
  final String type;
  final BillState state;
  final List<BillMatch> matches;
  bool get needsReview =>
      state == BillState.review || state == BillState.different;
}

typedef BillSummary = ({
  String revision,
  int total,
  int review,
  int fresh,
  int duplicate,
  int invalid,
});

class BillPage {
  static const limit = 40;
  BillPage(Map json, TransactionImportPreview batch, this.offset)
    : summary = (
        revision: _requiredText(json['revision']),
        total: _count(json['total']),
        review: _count(json['review_rows']),
        fresh: _count(json['new_rows']),
        duplicate: _count(json['duplicate_rows']),
        invalid: _count(json['invalid_rows']),
      ),
      rows = [for (final row in json['rows'] as List) BillRow(row as Map)] {
    _require(
      json['id'] == batch.id &&
          json['offset'] == offset &&
          summary.total == batch.totalRows &&
          summary.total ==
              summary.review +
                  summary.fresh +
                  summary.duplicate +
                  summary.invalid &&
          rows.isNotEmpty &&
          rows.length == min(limit, summary.total - offset) &&
          rows.map((e) => e.row).toSet().length == rows.length,
    );
    for (final (i, row) in rows.indexed) {
      _require(row.needsReview == (offset + i < summary.review));
    }
  }
  final BillSummary summary;
  final int offset;
  final List<BillRow> rows;
}

enum BillAction { link, skip, create }

typedef BillDecision = ({BillAction action, String? id});

class BillChoices {
  BillChoices(this.summary);
  final BillSummary summary;
  final _decisions = <int, BillDecision>{};
  final _required = <int>{};
  final _links = <String, int>{};

  BillDecision? operator [](BillRow row) => _decisions[row.row];
  bool available(BillRow row, BillMatch match) =>
      match.linkable &&
      (_links[match.id] == null || _links[match.id] == row.row);
  int get remaining => summary.review - _required.length;
  int get linked => _links.length;
  int get skipped =>
      _decisions.values.where((d) => d.action == BillAction.skip).length;
  int get created => summary.review + summary.fresh - linked - skipped;
  bool get ready => remaining == 0 && summary.invalid == 0 && created >= 0;

  void choose(BillRow row, BillAction action, [String? id]) {
    _require(row.needsReview || row.state == BillState.fresh);
    if (action == BillAction.link) {
      _require(
        row.needsReview &&
            row.matches.any((m) => m.id == id && available(row, m)),
      );
    } else {
      _require(id == null);
    }
    _links.remove(_decisions[row.row]?.id);
    if (id != null) _links[id] = row.row;
    if (row.needsReview) _required.add(row.row);
    if (!row.needsReview && action == BillAction.create) {
      _decisions.remove(row.row);
    } else {
      _decisions[row.row] = (action: action, id: id);
    }
  }

  Map<String, Object> toJson() {
    _require(ready);
    return {
      'revision': summary.revision,
      'decisions': [
        for (final entry in _decisions.entries)
          {
            'row': entry.key,
            'action': entry.value.action.name,
            if (entry.value.id != null) 'transaction_id': entry.value.id,
          },
      ],
    };
  }
}

class ReconciliationRepository {
  ReconciliationRepository(this._client);
  final ApiClient _client;
  final _writing = <String>{};
  // A lost response must not turn into a fresh POST after leaving the page.
  final _unconfirmed = <String>{};
  bool requiresCheck(String id) => _unconfirmed.contains(id);

  Future<TransactionImportPreview> check(TransactionImportPreview batch) async {
    _path(batch);
    _require(!_writing.contains(batch.id));
    final result = await DataManagementRepository(_client)
        .getTransactionImport(batch.id);
    _require(
      result.id == batch.id &&
          result.format == batch.format &&
          result.totalRows == batch.totalRows,
    );
    if (result.status == 'committed') {
      _require(
        result.createdRows >= 0 &&
            result.linkedRows >= 0 &&
            result.skippedRows >= 0 &&
            result.duplicateRows >= 0 &&
            result.createdRows +
                    result.linkedRows +
                    result.duplicateRows +
                    result.skippedRows ==
                result.totalRows,
      );
    } else {
      _require(result.canCommit);
    }
    _unconfirmed.remove(batch.id);
    return result;
  }

  String _path(TransactionImportPreview batch) {
    _require(
      batch.channel != null &&
          batch.canCommit &&
          RegExp(r'^[a-zA-Z0-9_-]+$').hasMatch(batch.id),
    );
    return '/imports/transactions/${batch.id}/reconciliation';
  }

  Future<BillPage> load(TransactionImportPreview batch, int offset) async {
    final raw = await _client.get<Object>(
      _path(batch),
      queryParameters: {'offset': offset, 'limit': BillPage.limit},
    );
    return BillPage(raw as Map, batch, offset);
  }

  Future<TransactionImportPreview> commit(
    TransactionImportPreview batch,
    BillChoices choices,
  ) async {
    final path = _path(batch);
    final body = choices.toJson();
    if (requiresCheck(batch.id) || !_writing.add(batch.id)) {
      throw StateError('需要查询提交结果');
    }
    _unconfirmed.add(batch.id);
    try {
      final raw = await _client.post<Object>(path, data: body);
      _require(
        raw is Map &&
            raw['created_rows'] == choices.created &&
            raw['duplicate_rows'] == choices.summary.duplicate &&
            _count(raw['linked_rows'] ?? 0) == choices.linked &&
            _count(raw['skipped_rows'] ?? 0) == choices.skipped,
      );
      final result = TransactionImportPreview.fromJson(raw);
      _require(
        result.id == batch.id &&
            result.format == batch.format &&
            result.status == 'committed' &&
            result.totalRows == batch.totalRows,
      );
      _unconfirmed.remove(batch.id);
      return result;
    } on ApiException catch (error) {
      if ({400, 403, 404, 405, 409, 422, 501}.contains(error.statusCode)) {
        _unconfirmed.remove(batch.id);
      }
      rethrow;
    } finally {
      _writing.remove(batch.id);
    }
  }
}
