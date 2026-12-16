import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/providers/core_providers.dart';
import 'home_preset.dart';

/// 预设决定默认组合，选配卡片与排序保存在本机。
enum HomeLayoutCard {
  flow('本期收支'),
  spending('支出去向'),
  budget('预算摘要'),
  budgetFocus('预算剩余'),
  categoryBudgets('分类预算'),
  activity('交易动态'),
  recent('最近交易'),
  trend('收支趋势'),
  assets('账户净值'),
  accounts('账户概览'),
  family('家庭支出'),
  calendar('收支日历'),
  account('指定账户'),
  reminders('还款提醒'),
  inventory('物品待办'),
  lending('借贷往来'),
  ai('AI 分析');

  const HomeLayoutCard(this.label);

  final String label;

  static HomeLayoutCard? fromName(Object? name) {
    for (final card in values) {
      if (card.name == name) return card;
    }
    return null;
  }
}

/// 卡片密度。紧凑沿用预设原有观感，展开恢复卡片自身的完整留白。
enum HomeLayoutDensity {
  compact('紧凑'),
  expanded('展开');

  const HomeLayoutDensity(this.label);

  final String label;

  static HomeLayoutDensity fromName(Object? name) {
    for (final density in values) {
      if (density.name == name) return density;
    }
    return HomeLayoutDensity.compact;
  }
}

// 旧版固定放在月度区之后的卡片。迁移时保留它们原来的相对位置。
const _sections = [
  HomeLayoutCard.trend,
  HomeLayoutCard.assets,
  HomeLayoutCard.accounts,
  HomeLayoutCard.family,
];

const Map<HomePreset, List<HomeLayoutCard>> _defaultOrders = {
  HomePreset.overview: [
    HomeLayoutCard.flow,
    HomeLayoutCard.budget,
    HomeLayoutCard.spending,
    HomeLayoutCard.recent,
    ..._sections,
  ],
  HomePreset.budget: [
    HomeLayoutCard.budgetFocus,
    HomeLayoutCard.categoryBudgets,
    HomeLayoutCard.recent,
    HomeLayoutCard.flow,
    ..._sections,
  ],
  HomePreset.transactions: [
    HomeLayoutCard.flow,
    HomeLayoutCard.activity,
    HomeLayoutCard.recent,
    HomeLayoutCard.budget,
    ..._sections,
  ],
};

/// 标识随卡片移动，换账户时保留原位置和密度。
class HomeCardSlot {
  const HomeCardSlot(
    this.card, {
    this.number = 1,
    this.accountId,
    this.density,
  });
  final HomeLayoutCard card;
  final int number;
  final String? accountId;
  final HomeLayoutDensity? density;
  String get id => number == 1 ? card.name : '${card.name}-$number';
}

class HomeLayout {
  HomeLayout({
    required this.preset,
    required List<HomeCardSlot> slots,
    Set<HomeLayoutCard> hidden = const {},
    this.density = HomeLayoutDensity.compact,
    this.readOnly = false,
  }) : slots = List.unmodifiable(slots),
       hidden = Set<HomeLayoutCard>.unmodifiable(hidden);

  /// 保留原键与基础字段。catalog 标记扩展卡片集合，未标记的是旧月度布局。
  static const int version = 1;

  factory HomeLayout.defaults(HomePreset preset, {bool readOnly = false}) {
    return HomeLayout(
      preset: preset,
      slots: defaultsFor(preset).map(HomeCardSlot.new).toList(),
      readOnly: readOnly,
    );
  }

  static List<HomeLayoutCard> defaultsFor(HomePreset preset) {
    return _defaultOrders[preset] ?? const [];
  }

  final HomePreset preset;
  final List<HomeCardSlot> slots;
  List<HomeLayoutCard> get order => [for (final slot in slots) slot.card];
  final Set<HomeLayoutCard> hidden;
  final HomeLayoutDensity density;
  Set<String> get accountIds =>
      slots.map((s) => s.accountId).whereType<String>().toSet();
  String? get accountId => accountIds.firstOrNull;
  HomeCardSlot? byId(String id) => slots.where((s) => s.id == id).firstOrNull;

  List<HomeLayoutCard> get available => [
    for (final card in HomeLayoutCard.values)
      if (!order.contains(card)) card,
  ];

  /// 存盘数据来自当前 build 不认识的版本时只读。
  final bool readOnly;

  List<HomeLayoutCard> get visible => [
    for (final card in order)
      if (!hidden.contains(card)) card,
  ];

  bool isHidden(HomeLayoutCard card) => hidden.contains(card);

  bool get isDefault =>
      _sameOrder(order, defaultsFor(preset)) &&
      hidden.isEmpty &&
      slots.every((s) => s.density == null) &&
      density == HomeLayoutDensity.compact;

  HomeLayout copyWith({
    List<HomeCardSlot>? slots,
    Set<HomeLayoutCard>? hidden,
    HomeLayoutDensity? density,
  }) {
    return HomeLayout(
      preset: preset,
      slots: slots ?? this.slots,
      hidden: hidden ?? this.hidden,
      density: density ?? this.density,
      readOnly: readOnly,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'version': version,
      'catalog': 2,
      'density': density.name,
      'order': [for (final slot in slots) slot.id],
      'accounts': {
        for (final slot in slots)
          if (slot.accountId != null) slot.id: slot.accountId,
      },
      'densities': {
        for (final slot in slots)
          if (slot.density != null) slot.id: slot.density!.name,
      },
      'hidden': [
        for (final card in order)
          if (hidden.contains(card)) card.name,
      ],
    };
  }

  /// 解析本机保存的布局。无法识别的内容返回 null，由调用方回落到默认布局。
  ///
  /// 版本不一致时返回只读的默认布局：既不丢弃本机数据，也不把它当成本版本
  /// 的结构去覆盖。
  static HomeLayout? tryParse(HomePreset preset, String? raw) {
    if (raw == null || raw.isEmpty) return null;
    Object? decoded;
    try {
      decoded = jsonDecode(raw);
    } on FormatException {
      return null;
    }
    if (decoded is! Map) return null;
    final stored = decoded['version'];
    if (stored is! int) return null;
    if (stored != version) {
      return HomeLayout.defaults(preset, readOnly: true);
    }
    final catalog = decoded['catalog'];
    if (catalog != null && catalog != 1 && catalog != 2) {
      return HomeLayout.defaults(preset, readOnly: true);
    }
    final defaults = defaultsFor(preset);
    final allowed = catalog == null
        ? defaults.where((card) => !_sections.contains(card))
        : HomeLayoutCard.values;
    final slots = <HomeCardSlot>[];
    final seen = <String>{};
    final ids = <String>{};
    final accounts = catalog == 2
        ? decoded['accounts']
        : {'account': decoded['account']};
    final densities = catalog == 2 ? decoded['densities'] : null;
    final rawOrder = decoded['order'];
    if (rawOrder is List) {
      for (final name in rawOrder) {
        if (name is! String || !seen.add(name)) continue;
        final extra = catalog == 2 && name.startsWith('account-');
        final number = extra
            ? int.tryParse(name.substring('account-'.length))
            : 1;
        if (number == null ||
            (extra && (number < 2 || name != 'account-$number'))) {
          continue;
        }
        final card = extra
            ? HomeLayoutCard.account
            : HomeLayoutCard.fromName(name);
        if (card == null || !allowed.contains(card)) continue;
        String? accountId;
        if (card == HomeLayoutCard.account) {
          final rawId = accounts is Map ? accounts[name] : null;
          if (rawId is String && rawId.trim().isNotEmpty) {
            accountId = rawId.trim();
          }
          if (accountId == null ? extra : !ids.add(accountId)) continue;
        }
        final density = densities is Map ? densities[name] : null;
        slots.add(
          HomeCardSlot(
            card,
            number: number,
            accountId: accountId,
            density: HomeLayoutDensity.values
                .where((d) => d.name == density)
                .firstOrNull,
          ),
        );
      }
    }
    for (final card in defaults) {
      if (!seen.contains(card.name)) slots.add(HomeCardSlot(card));
    }
    final hidden = <HomeLayoutCard>{};
    final rawHidden = decoded['hidden'];
    if (rawHidden is List) {
      for (final name in rawHidden) {
        final card = HomeLayoutCard.fromName(name);
        if (card != null && slots.any((s) => s.card == card)) hidden.add(card);
      }
    }
    if (slots.every((s) => hidden.contains(s.card)) ||
        (catalog == null && allowed.every(hidden.contains))) {
      hidden.clear();
    }
    return HomeLayout(
      preset: preset,
      slots: slots,
      hidden: hidden,
      density: HomeLayoutDensity.fromName(decoded['density']),
    );
  }

  static bool _sameOrder(List<HomeLayoutCard> a, List<HomeLayoutCard> b) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] != b[i]) return false;
    }
    return true;
  }
}

/// 按服务器 + 用户 + 预设隔离的本机布局存储。
///
/// 服务器地址先哈希成稳定的键片段，避免把完整地址写进偏好键，同时保证换
/// 服务器后不会读到另一台服务器的布局。
class HomeLayoutStore {
  HomeLayoutStore({required this._serverKey});

  final Future<String> Function() _serverKey;

  /// 本机偏好键：服务器 + 用户 + 预设 + 结构版本。
  static String keyFor({
    required String server,
    required int owner,
    required HomePreset preset,
  }) {
    return 'home_layout_v${HomeLayout.version}.'
        '${_serverFingerprint(server)}.$owner.${preset.name}';
  }

  static String _serverFingerprint(String server) {
    if (server.isEmpty) return 'none';
    final trimmed = server.endsWith('/')
        ? server.substring(0, server.length - 1)
        : server;
    var hash = 0x811c9dc5;
    for (final unit in trimmed.codeUnits) {
      hash ^= unit;
      hash = (hash * 0x01000193) & 0xFFFFFFFF;
    }
    return hash.toRadixString(16).padLeft(8, '0');
  }

  Future<String> _key({required HomePreset preset, required int owner}) async {
    final server = await _serverKey();
    if (server.isEmpty) throw StateError('无法确认布局所属的服务器');
    return keyFor(server: server, owner: owner, preset: preset);
  }

  /// 读取本机布局；没有存档或读写失败时返回 null。
  Future<HomeLayout?> read({
    required HomePreset preset,
    required int owner,
  }) async {
    try {
      final preferences = await SharedPreferences.getInstance();
      final raw = preferences.getString(
        await _key(preset: preset, owner: owner),
      );
      return HomeLayout.tryParse(preset, raw);
    } catch (_) {
      return null;
    }
  }

  /// 写入本机布局。只读存档不会走到这里。
  Future<bool> save({
    required HomePreset preset,
    required int owner,
    required HomeLayout layout,
  }) async {
    if (layout.readOnly || layout.preset != preset || owner <= 0) return false;
    try {
      final preferences = await SharedPreferences.getInstance();
      final key = await _key(preset: preset, owner: owner);
      if (HomeLayout.tryParse(preset, preferences.getString(key))?.readOnly ==
          true) {
        return false;
      }
      try {
        if (await preferences.setString(key, jsonEncode(layout.toJson()))) {
          return true;
        }
      } catch (_) {
        // 平台写入失败时 SharedPreferences 可能仍持有新值。
      }
      await preferences.reload();
      return false;
    } catch (_) {
      return false;
    }
  }
}

final homeLayoutStoreProvider = Provider<HomeLayoutStore>((ref) {
  ref.watch(ledgerSessionRevisionProvider);
  final config = ref.watch(serverConfigServiceProvider);
  final address = config.readStoredConfig().then(
    (value) => value?.baseUrl ?? '',
    onError: (_) => '',
  );
  return HomeLayoutStore(serverKey: () => address);
});

final homeLayoutOwnerProvider = Provider.autoDispose<int?>((ref) {
  ref.watch(homePresetProvider);
  return ref.read(homePresetProvider.notifier).ownerId;
});

/// 当前预设的本机布局控制器。
///
/// 同一个服务器 + 用户下，每个预设各自独立；切换预设只是换一份存档，旧预设
/// 的布局原样保留。
class HomeLayoutController extends Notifier<HomeLayout> {
  HomeLayoutController(this._preset);
  final HomePreset _preset;
  late HomeLayoutStore _store;
  int? _owner;

  @override
  HomeLayout build() {
    _store = ref.watch(homeLayoutStoreProvider);
    _owner = ref.watch(homeLayoutOwnerProvider);
    _loading = _owner != null;
    _saving = false;
    final lifecycle = ref;
    final token = _loadToken;
    Future.microtask(() {
      if (lifecycle.mounted && token == _loadToken) return load();
    });
    return HomeLayout.defaults(_preset);
  }

  int _loadToken = 0;
  bool _loading = false;
  bool _saving = false;

  HomePreset get preset => _preset;

  bool get editable =>
      !_loading && !_saving && !state.readOnly && _owner != null;

  /// 读取本机存档。失败或没有存档时保留预设默认布局。
  Future<void> load() async {
    final owner = _owner;
    if (owner == null) return;
    _loading = true;
    final lifecycle = ref;
    final token = ++_loadToken;
    final stored = await _store.read(preset: _preset, owner: owner);
    if (!lifecycle.mounted || token != _loadToken) return;
    _loading = false;
    if (stored != null) state = stored;
  }

  /// 上移或下移一张卡，包含已隐藏的卡，方便先排好再恢复。
  Future<bool> move(HomeLayoutCard card, int delta, {String? id}) {
    final order = [...state.slots];
    final from = order.indexWhere((s) => s.id == (id ?? card.name));
    final to = from + delta;
    if (from < 0 || to < 0 || to >= order.length) return Future.value(false);
    order
      ..removeAt(from)
      ..insert(to, state.slots[from]);
    return _apply(state.copyWith(slots: order));
  }

  /// 按拖动列表的下标语义重排：`newIndex` 是松手后插入位置之前的原下标。
  Future<bool> moveTo(int oldIndex, int newIndex) {
    if (oldIndex < 0 || oldIndex >= state.order.length) {
      return Future.value(false);
    }
    var target = newIndex > oldIndex ? newIndex - 1 : newIndex;
    target = target.clamp(0, state.order.length - 1);
    if (target == oldIndex) return Future.value(false);
    final order = [...state.slots];
    order.insert(target, order.removeAt(oldIndex));
    return _apply(state.copyWith(slots: order));
  }

  /// 隐藏或恢复一张卡。至少保留一张可见卡片，避免首页月度区域整段消失。
  Future<bool> toggle(HomeLayoutCard card) {
    if (!state.order.contains(card)) return Future.value(false);
    final hidden = {...state.hidden};
    if (hidden.remove(card)) {
      return _apply(state.copyWith(hidden: hidden));
    }
    if (state.visible.every((item) => item == card)) return Future.value(false);
    hidden.add(card);
    return _apply(state.copyWith(hidden: hidden));
  }

  Future<bool> add(HomeLayoutCard card, {String? accountId}) {
    final needsAccount = card == HomeLayoutCard.account;
    final id = needsAccount ? accountId?.trim() : null;
    if (needsAccount
        ? (id == null ||
              id.isEmpty ||
              state.accountIds.contains(id) ||
              state.isHidden(card))
        : state.order.contains(card)) {
      return Future.value(false);
    }
    final order = [...state.slots];
    final taken = {
      for (final slot in order)
        if (slot.card == card) slot.number,
    };
    var number = 1;
    while (taken.contains(number)) {
      number++;
    }
    // 新选的卡片放在收支概要之后，关闭面板即可看到。
    order.insert(
      state.order.indexOf(state.visible.first) + 1,
      HomeCardSlot(card, number: number, accountId: id),
    );
    return _apply(state.copyWith(slots: order));
  }

  Future<bool> changeAccount(String id, {String slotId = 'account'}) {
    final slot = state.byId(slotId);
    final next = id.trim();
    if (slot == null ||
        slot.card != HomeLayoutCard.account ||
        next.isEmpty ||
        (slot.accountId != next && state.accountIds.contains(next))) {
      return Future.value(false);
    }
    return _replace(
      HomeCardSlot(
        slot.card,
        number: slot.number,
        accountId: next,
        density: slot.density,
      ),
    );
  }

  Future<bool> setCardDensity(String id, HomeLayoutDensity? density) {
    final slot = state.byId(id);
    if (slot == null) return Future.value(false);
    return _replace(
      HomeCardSlot(
        slot.card,
        number: slot.number,
        accountId: slot.accountId,
        density: density,
      ),
    );
  }

  Future<bool> _replace(HomeCardSlot next) => _apply(
    state.copyWith(
      slots: [for (final slot in state.slots) slot.id == next.id ? next : slot],
    ),
  );

  Future<bool> remove(HomeLayoutCard card, {String? id}) {
    final slot = state.byId(id ?? card.name);
    if (HomeLayout.defaultsFor(_preset).contains(card) ||
        slot == null ||
        slot.card != card ||
        (state.visible.length == 1 && !state.isHidden(card))) {
      return Future.value(false);
    }
    return _apply(
      state.copyWith(
        slots: [...state.slots]..remove(slot),
        hidden: {...state.hidden}..remove(card),
      ),
    );
  }

  Future<bool> setDensity(HomeLayoutDensity density) {
    if (state.density == density) return Future.value(true);
    return _apply(state.copyWith(density: density));
  }

  /// 恢复该预设的默认顺序、全部显示和紧凑密度。
  Future<bool> reset() => _apply(HomeLayout.defaults(_preset));

  Future<bool> _apply(HomeLayout next) async {
    if (!editable) return false;
    final previous = state;
    final owner = _owner;
    if (owner == null) return false;
    final lifecycle = ref;
    _saving = true;
    state = next;
    try {
      final saved = await _store.save(
        preset: _preset,
        owner: owner,
        layout: next,
      );
      if (!saved && lifecycle.mounted) state = previous;
      return saved;
    } finally {
      if (lifecycle.mounted) _saving = false;
    }
  }
}

final homeLayoutProvider = NotifierProvider.autoDispose
    .family<HomeLayoutController, HomeLayout, HomePreset>(
      HomeLayoutController.new,
    );
