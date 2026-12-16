import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/widgets/auth_flow_shell.dart';
import 'setup_api.dart';

class SetupWizard extends ConsumerStatefulWidget {
  const SetupWizard({
    super.key,
    required this.server,
    required this.onExit,
    required this.recheck,
  });
  final String server;
  final VoidCallback onExit;
  final Future<void> Function() recheck;

  @override
  ConsumerState<SetupWizard> createState() => _SetupWizardState();
}

enum _Step { check, database, edit, restart, access, done }

class _SetupWizardState extends ConsumerState<SetupWizard> {
  static const drivers = {
    'sqlite': 'SQLite',
    'mysql': 'MySQL / MariaDB',
    'postgres': 'PostgreSQL',
  };
  final fields = <String, TextEditingController>{};
  TextEditingController field(String name) =>
      fields.putIfAbsent(name, () => TextEditingController());
  String value(String name) => field(name).text.trim();
  _Step step = _Step.check;
  DatabaseSummary? current;
  String driver = 'sqlite';
  bool advanced = false;
  bool busy = false;
  bool retry = false;
  String? error;

  @override
  void initState() {
    super.initState();
    _run(_check);
  }

  @override
  void dispose() {
    for (final controller in fields.values) {
      controller.dispose();
    }
    super.dispose();
  }

  void _move(_Step next) {
    for (final controller in fields.values) {
      controller.clear();
    }
    setState(() {
      step = next;
      retry = false;
      error = null;
    });
  }

  Future<void> _run(Future<void> Function(SetupApi) action) async {
    if (busy) return;
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action(ref.read(setupApiProvider(widget.server)));
    } on DioException catch (e) {
      retry = true;
      error = switch (e.response?.statusCode) {
        401 => '请核对部署时设置的初始化令牌。',
        403 => '请重新检查账本。远程初始化需在服务端配置 LEDGER_SETUP_TOKEN。',
        400 when step == _Step.edit => '请检查数据库配置和连接。',
        400 => '请重新检查账本，确认是否已初始化。',
        _ => '无法确认结果，请检查网络和账本状态后重试。',
      };
    } catch (_) {
      retry = true;
      error = '无法确认服务端状态，请重新检查。';
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _check(SetupApi api) async {
    final db = await api.status();
    if (!mounted) return;
    if (db == null) {
      _move(_Step.done);
      return;
    }
    if (step == _Step.restart && db != current) {
      error = '配置尚未生效，请确认服务已重启。';
      return;
    }
    current = db;
    _move(_Step.database);
  }

  Future<bool> _unchanged(SetupApi api) async {
    final db = await api.status();
    if (!mounted) return false;
    if (db == current) return true;
    current = db;
    _move(db == null ? _Step.done : _Step.database);
    if (db != null) error = '当前数据库已变更，请重新确认。';
    return false;
  }

  void _edit() {
    _move(_Step.edit);
    final db = current!;
    driver = db.driver;
    advanced = false;
    field('path').text = db.path.isEmpty ? './data/ledger.db' : db.path;
    field('host').text = '127.0.0.1';
    field('port').text = driver == 'postgres' ? '5432' : '3306';
    field('ssl_mode').text = 'disable';
    field('max_open_conns').text = '${db.open}';
    field('max_idle_conns').text = '${db.idle}';
  }

  Map<String, Object> _database() {
    int number(String key) {
      final text = value(key);
      return text.isEmpty ? 0 : int.tryParse(text, radix: 10) ?? -1;
    }

    final open = number('max_open_conns');
    final idle = number('max_idle_conns');
    if (open < 0 || idle < 0) throw const FormatException('连接数须为非负整数');
    final body = <String, Object>{
      'driver': driver,
      'max_open_conns': open,
      'max_idle_conns': idle,
    };
    if (driver == 'sqlite') {
      if (value('path').isEmpty) throw const FormatException('请填写 SQLite 路径');
      body['path'] = value('path');
    } else if (advanced) {
      if (value('dsn').isEmpty) throw const FormatException('请填写 DSN');
      body['dsn'] = field('dsn').text;
    } else {
      final port = number('port');
      if (port < 1 || port > 65535) {
        throw const FormatException('端口范围为 1 至 65535');
      }
      if (['host', 'database', 'username'].any((k) => value(k).isEmpty)) {
        throw const FormatException('请填写主机、数据库名和用户名');
      }
      body.addAll({
        for (final key in [
          'host',
          'database',
          'username',
          'timezone',
          if (driver == 'postgres') 'ssl_mode',
        ])
          key: value(key),
        'port': port,
        'password': field('dbSecret').text,
      });
    }
    return body;
  }

  Future<void> _submit(SetupApi api) async {
    final edit = step == _Step.edit;
    final token = value('token');
    if (RegExp(r'[\r\n]').hasMatch(token)) {
      error = '请核对初始化令牌';
      return;
    }
    final access = field('access').text;
    Map<String, Object>? body;
    if (edit) {
      try {
        body = _database();
      } on FormatException catch (e) {
        error = e.message;
        return;
      }
    } else {
      if (access.runes.length < 8) {
        error = '访问密码至少 8 个字符';
        return;
      }
      if (utf8.encode(access).length > 72) {
        error = '访问密码不能超过 72 个 UTF-8 字节';
        return;
      }
      if (access != field('confirm').text) {
        error = '两次输入的密码不一致';
        return;
      }
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        scrollable: true,
        title: Text(edit ? '保存数据库配置？' : '初始化此账本？'),
        content: Text(
          '${widget.server}\n${edit ? '将测试并写入 ${drivers[driver]} 配置，随后需重启服务。' : '将在当前 ${drivers[current!.driver]} 数据库创建管理员。'}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(edit ? '确认保存' : '确认初始化'),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true || !await _unchanged(api)) return;
    if (body != null) {
      await api.test(body, token);
      if (!mounted || !await _unchanged(api)) return;
      await api.apply(body, token);
      if (!mounted) return;
      current = (
        driver: driver,
        path: body['path'] as String? ?? '',
        configured: driver != 'sqlite',
        open: body['max_open_conns'] as int,
        idle: body['max_idle_conns'] as int,
      );
      _move(_Step.restart);
    } else {
      await api.initialize(access, token);
      if (mounted) _move(_Step.done);
    }
  }

  Widget _input(
    String key,
    String label, {
    bool secret = false,
    bool numeric = false,
  }) => Padding(
    padding: const EdgeInsets.only(top: 12),
    child: TextField(
      key: ValueKey('setup-$key'),
      controller: field(key),
      enabled: !busy,
      obscureText: secret,
      enableIMEPersonalizedLearning: false,
      enableSuggestions: false,
      autocorrect: false,
      autofillHints: null,
      keyboardType: numeric
          ? TextInputType.number
          : secret
          ? TextInputType.visiblePassword
          : TextInputType.text,
      decoration: InputDecoration(labelText: label),
    ),
  );

  List<Widget> _editor() => [
    DropdownButtonFormField<String>(
      initialValue: driver,
      isExpanded: true,
      decoration: const InputDecoration(labelText: '数据库类型'),
      items: [
        for (final entry in drivers.entries)
          DropdownMenuItem(value: entry.key, child: Text(entry.value)),
      ],
      onChanged: busy
          ? null
          : (next) => setState(() {
              driver = next!;
              advanced = false;
              field('port').text = driver == 'postgres' ? '5432' : '3306';
              for (final key in ['dsn', 'dbSecret']) {
                field(key).clear();
              }
            }),
    ),
    if (driver == 'sqlite')
      _input('path', 'SQLite 路径')
    else ...[
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: const Text('使用 DSN'),
        value: advanced,
        onChanged: busy ? null : (v) => setState(() => advanced = v),
      ),
      if (advanced)
        _input('dsn', 'DSN', secret: true)
      else ...[
        _input('host', '主机'),
        _input('port', '端口', numeric: true),
        _input('database', '数据库名'),
        _input('username', '用户名'),
        _input('dbSecret', '数据库密码', secret: true),
        if (driver == 'postgres') _input('ssl_mode', 'SSL 模式'),
        _input('timezone', '时区（可选）'),
      ],
    ],
    ExpansionTile(
      tilePadding: EdgeInsets.zero,
      title: const Text('连接池'),
      children: [
        _input('max_open_conns', '最大连接数', numeric: true),
        _input('max_idle_conns', '最大空闲数', numeric: true),
      ],
    ),
  ];

  @override
  Widget build(BuildContext context) {
    ref.watch(setupApiProvider(widget.server));
    final form = step == _Step.edit || step == _Step.access;
    return AuthFlowShell(
      accentColor: Theme.of(context).colorScheme.primary,
      icon: Icons.admin_panel_settings_outlined,
      title: switch (step) {
        _Step.check => '检查账本',
        _Step.database => '确认数据库',
        _Step.edit => '配置数据库',
        _Step.restart => '请重启服务',
        _Step.access => '设置访问密码',
        _Step.done => '账本已初始化',
      },
      subtitle: '请核对账本地址',
      primaryLabel: '首次使用',
      serverUrl: widget.server,
      footer: TextButton(
        onPressed: busy
            ? null
            : form
            ? () => _move(_Step.database)
            : widget.onExit,
        child: Text(form ? '返回数据库选择' : '返回首次设置'),
      ),
      children: [
        if (step == _Step.database) ...[
          Text(
            '当前使用 ${drivers[current!.driver]}${current!.driver == 'sqlite' ? '\n${current!.path}' : ''}',
          ),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: busy ? null : () => _move(_Step.access),
            child: const Text('继续使用当前配置'),
          ),
          TextButton(
            onPressed: busy ? null : _edit,
            child: const Text('更改数据库'),
          ),
        ],
        if (step == _Step.restart)
          const Text('配置已保存。请在部署端重启服务并核实目标数据库，再继续设置密码。'),
        if (form) ...[
          const Text('远程设置需填写部署令牌。仅未设令牌的服务端本机直连可留空。'),
          _input('token', '初始化令牌', secret: true),
          if (step == _Step.edit)
            ..._editor()
          else ...[
            _input('access', '访问密码（至少 8 个字符）', secret: true),
            _input('confirm', '确认密码', secret: true),
          ],
        ],
        if (error != null)
          Semantics(
            liveRegion: true,
            child: Text(
              error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ),
        const SizedBox(height: 12),
        if (busy)
          Semantics(liveRegion: true, child: const Text('正在处理…'))
        else if (form)
          FilledButton(
            onPressed: () => _run(_submit),
            child: Text(
              retry
                  ? '重试'
                  : step == _Step.edit
                  ? '测试并保存'
                  : '初始化账本',
            ),
          )
        else if (step == _Step.check || step == _Step.restart)
          FilledButton(
            onPressed: () => _run(_check),
            child: Text(step == _Step.check ? '重试' : '已重启，重新检查'),
          ),
        if (step == _Step.done || form && error != null)
          OutlinedButton(
            onPressed: busy ? null : widget.recheck,
            child: const Text('重新检查账本'),
          ),
      ],
    );
  }
}
