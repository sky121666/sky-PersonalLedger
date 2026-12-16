import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/config/server_config_service.dart';

// Keep setup outside session refresh, logging and pending-write interceptors.
final setupApiProvider = Provider.autoDispose.family<SetupApi, String>((
  ref,
  server,
) {
  final dio = Dio(
    BaseOptions(
      baseUrl: ServerConfig(baseUrl: server).apiBaseUrl,
      followRedirects: false,
      connectTimeout: const Duration(seconds: 10),
      receiveTimeout: const Duration(seconds: 30),
      sendTimeout: const Duration(seconds: 15),
      headers: const {'Cache-Control': 'no-store'},
    ),
  );
  ref.onDispose(() => dio.close(force: true));
  return SetupApi(dio);
});

typedef DatabaseSummary = ({
  String driver,
  String path,
  bool configured,
  int open,
  int idle,
});

class SetupApi {
  SetupApi(this._dio);
  final Dio _dio;

  Future<DatabaseSummary?> status() async {
    final result = await _request('/setup/status');
    if (result['initialized'] == true) return null;
    if (result case {
      'initialized': false,
      'database': {
        'driver': String driver,
        'path': String path,
        'dsn_configured': bool configured,
        'max_open_conns': int open,
        'max_idle_conns': int idle,
      },
    }) {
      if (open >= 0 &&
          idle >= 0 &&
          (driver == 'sqlite'
              ? path.trim().isNotEmpty
              : (driver == 'postgres' || driver == 'mysql') && configured)) {
        return (
          driver: driver,
          path: path,
          configured: configured,
          open: open,
          idle: idle,
        );
      }
    }
    throw const FormatException();
  }

  Future<Map> _request(
    String path, {
    Map<String, Object>? body,
    String token = '',
  }) async {
    final response = await _dio.request<Object?>(
      path,
      data: body,
      options: Options(
        method: body == null ? 'GET' : 'POST',
        headers: {if (token.isNotEmpty) 'X-Setup-Token': token},
      ),
    );
    if (response.data case {'code': 0, 'data': Map data}
        when response.statusCode == (path == '/auth/init' ? 201 : 200)) {
      return data;
    }
    throw const FormatException();
  }

  Future<void> test(Map<String, Object> body, String token) async {
    final test = await _request(
      '/setup/test-database',
      body: body,
      token: token,
    );
    if (test['ok'] != true) throw const FormatException();
  }

  Future<void> apply(Map<String, Object> body, String token) async {
    final result = await _request('/setup/apply', body: body, token: token);
    if (result['restart_required'] != true) throw const FormatException();
  }

  Future<void> initialize(String value, String token) async {
    await _request('/auth/init', body: {'password': value}, token: token);
  }
}
