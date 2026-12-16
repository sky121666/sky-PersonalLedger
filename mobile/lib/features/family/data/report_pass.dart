import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/config/server_config_service.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/api_response.dart';
import '../../../core/network/api_session.dart';
import '../../../core/network/auth_interceptor.dart';
import '../../../core/providers/core_providers.dart';
import '../../auth/application/auth_controller.dart';

bool canShareReport(String url) {
  final uri = Uri.tryParse(url);
  if (uri == null ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty ||
      uri.hasQuery ||
      uri.hasFragment ||
      uri.port < 1 ||
      uri.port > 65535 ||
      url.contains(RegExp(r'[\s\\@%]')) ||
      uri.toString() != url) {
    return false;
  }
  return uri.scheme == 'https' ||
      (kDebugMode &&
          uri.scheme == 'http' &&
          const {'localhost', '127.0.0.1', '::1'}.contains(uri.host));
}

final reportPassProvider = Provider.autoDispose<ReportPassClient?>((ref) {
  ref.watch(ledgerSessionRevisionProvider);
  ref.watch(ledgerDataRevisionProvider);
  final api = ref.watch(apiClientProvider);
  if (api.dio.options.baseUrl.isEmpty) return null;
  final auth = ref.watch(authControllerProvider);
  final url = auth.serverUrl;
  if (url == null ||
      !canShareReport(url) ||
      ServerConfig(baseUrl: url).apiBaseUrl != api.dio.options.baseUrl ||
      (auth.stage != AuthStage.loginRequired && !auth.isAuthenticated)) {
    return null;
  }
  final client = ReportPassClient(api, owner: auth.isAuthenticated);
  ref.onDispose(client.dispose);
  return client;
});

bool validReportPass(String value) =>
    RegExp(r'^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$').hasMatch(value);

bool _month(String value) =>
    RegExp(r'^[1-9]\d{3}-(0[1-9]|1[0-2])$').hasMatch(value);

Never _invalid() => throw const FormatException('月报授权无效');

Map<String, dynamic> _fields(Object? data, Set<String> keys) {
  if (data is! Map<String, dynamic> ||
      data.length != keys.length ||
      !keys.every(data.containsKey)) {
    _invalid();
  }
  return data;
}

String _name(Object? value) =>
    value is String && value.trim().isNotEmpty ? value : _invalid();

int _cents(Object? amount) {
  if (amount is! num ||
      !amount.isFinite ||
      !RegExp(r'^\d{1,13}(\.\d{1,2})?$').hasMatch('$amount')) {
    _invalid();
  }
  final parts = amount.toString().split('.');
  return int.parse(parts.first) * 100 +
      (parts.length == 1 ? 0 : int.parse(parts.last.padRight(2, '0')));
}

typedef ReportCategory = ({String name, int cents, int count});
typedef ReportPass = ({String pass, DateTime expires});

class SharedReport {
  SharedReport._(
    this.name,
    this.month,
    this.cents,
    this.count,
    this.categories,
  );
  final String name;
  final String month;
  final int cents;
  final int count;
  final List<ReportCategory> categories;

  factory SharedReport.parse(Object? json) {
    final data = _fields(json, {
      'name',
      'month',
      'expense_total',
      'count',
      'categories',
    });
    final month = data['month'];
    final count = data['count'];
    final rows = data['categories'];
    final total = _cents(data['expense_total']);
    if (month is! String ||
        !_month(month) ||
        count is! int ||
        count < 0 ||
        rows is! List) {
      _invalid();
    }
    var remaining = total;
    var entries = count;
    final categories = <ReportCategory>[];
    for (final row in rows) {
      final category = _fields(row, {'name', 'amount', 'count'});
      final n = category['count'];
      final cents = _cents(category['amount']);
      if (n is! int || n <= 0 || n > entries || cents > remaining) _invalid();
      entries -= n;
      remaining -= cents;
      categories.add((name: _name(category['name']), cents: cents, count: n));
    }
    if (entries != 0 || remaining != 0) _invalid();
    return SharedReport._(_name(data['name']), month, total, count, categories);
  }
}

class ReportPassClient {
  ReportPassClient(this._api, {required this.owner})
    : _generation = _api.session.generation,
      _base = _api.dio.options.baseUrl;

  final ApiClient _api;
  final bool owner;
  final int _generation;
  final String _base;
  bool _disposed = false;
  CancelToken? _pending;

  bool get current =>
      !_disposed &&
      _api.session.isCurrent(_generation) &&
      _base == _api.dio.options.baseUrl &&
      canShareReport(_base);

  void cancel() => _pending?.cancel();
  void dispose() {
    _disposed = true;
    cancel();
  }

  String _path(String id) {
    if (!owner || !RegExp(r'^[a-zA-Z0-9_-]+$').hasMatch(id)) _invalid();
    return '/family/members/$id/report-pass';
  }

  Future<ReportPass> issue(String id, String month) async {
    if (!_month(month)) _invalid();
    final data = _fields(await _request(_path(id), {'month': month}), {
      'pass',
      'expires_at',
    });
    final pass = data['pass'];
    final raw = data['expires_at'];
    if (pass is! String ||
        !validReportPass(pass) ||
        raw is! String ||
        !RegExp(
          r'^\d{4}-(0[1-9]|1[012])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$',
        ).hasMatch(raw)) {
      _invalid();
    }
    final expires = DateTime.tryParse(raw);
    final now = DateTime.now();
    if (expires == null ||
        !expires.isAfter(now) ||
        expires.isAfter(now.add(const Duration(minutes: 10, seconds: 5)))) {
      _invalid();
    }
    return (pass: pass, expires: expires);
  }

  Future<void> revoke(String id) async {
    final data = _fields(await _request(_path(id), null), {'revoked'});
    if (data['revoked'] != true) _invalid();
  }

  Future<SharedReport> redeem(String pass) async {
    if (owner || !validReportPass(pass)) _invalid();
    return SharedReport.parse(
      await _request('/family/shared-report', {'pass': pass}),
    );
  }

  Future<Object?> _request(String path, Map<String, String>? body) async {
    if (!current || _pending != null) _invalid();
    _api.session.check(_generation, requireActive: owner);
    final token = _pending = CancelToken();
    try {
      // Keep the existing transport and auth interceptor, with cancellation
      // scoped to this sheet instead of cancelling the entire ledger session.
      final response = await _api.dio.request<Object?>(
        path,
        data: body,
        cancelToken: token,
        options: Options(
          method: body == null ? 'DELETE' : 'POST',
          followRedirects: false,
          validateStatus: (status) => status == 200,
          extra: {
            ApiSession.generationExtraKey: _generation,
            ApiSession.requiresActiveExtraKey: owner,
            AuthInterceptor.skipAuthExtraKey: !owner,
            AuthInterceptor.retriedExtraKey: true,
          },
        ),
      );
      if (!current || token.isCancelled || response.statusCode != 200) {
        _invalid();
      }
      return ApiResponseParser.parse<Object?>(response.data);
    } catch (_) {
      _invalid();
    } finally {
      _pending = null;
    }
  }
}
