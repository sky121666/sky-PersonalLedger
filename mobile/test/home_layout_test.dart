import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/features/home/data/home_layout.dart';
import 'package:personal_ledger/features/home/data/home_preset.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _server = 'https://ledger.example';
const _otherServer = 'https://other.example';
const _owner = 7;
const _sections = [
  HomeLayoutCard.trend,
  HomeLayoutCard.assets,
  HomeLayoutCard.accounts,
  HomeLayoutCard.family,
];

HomeLayoutStore _store(String server) =>
    HomeLayoutStore(serverKey: () async => server);

HomeLayoutController _layout({
  required HomeLayoutStore store,
  required HomePreset preset,
  required int? owner,
}) {
  final container = ProviderContainer.test(
    overrides: [
      homeLayoutStoreProvider.overrideWithValue(store),
      homeLayoutOwnerProvider.overrideWithValue(owner),
    ],
  );
  final provider = homeLayoutProvider(preset);
  container.listen(provider, (_, _) {});
  return container.read(provider.notifier);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('默认布局', () {
    test('每个预设给出原有月度卡片顺序', () {
      expect(HomeLayout.defaultsFor(HomePreset.overview), [
        HomeLayoutCard.flow,
        HomeLayoutCard.budget,
        HomeLayoutCard.spending,
        HomeLayoutCard.recent,
        ..._sections,
      ]);
      expect(HomeLayout.defaultsFor(HomePreset.budget), [
        HomeLayoutCard.budgetFocus,
        HomeLayoutCard.categoryBudgets,
        HomeLayoutCard.recent,
        HomeLayoutCard.flow,
        ..._sections,
      ]);
      expect(HomeLayout.defaultsFor(HomePreset.transactions), [
        HomeLayoutCard.flow,
        HomeLayoutCard.activity,
        HomeLayoutCard.recent,
        HomeLayoutCard.budget,
        ..._sections,
      ]);
      for (final preset in HomePreset.values) {
        final layout = HomeLayout.defaults(preset);
        expect(layout.isDefault, isTrue);
        expect(layout.available, contains(HomeLayoutCard.inventory));
        expect(layout.visible, layout.order);
        expect(layout.density, HomeLayoutDensity.compact);
        expect(layout.readOnly, isFalse);
      }
    });

    test('本机键按服务器、用户、预设隔离且稳定', () {
      final base = HomeLayoutStore.keyFor(
        server: _server,
        owner: _owner,
        preset: HomePreset.overview,
      );
      expect(
        base,
        HomeLayoutStore.keyFor(
          server: '$_server/',
          owner: _owner,
          preset: HomePreset.overview,
        ),
      );
      final variants = {
        HomeLayoutStore.keyFor(
          server: _server,
          owner: _owner,
          preset: HomePreset.budget,
        ),
        HomeLayoutStore.keyFor(
          server: _server,
          owner: _owner + 1,
          preset: HomePreset.overview,
        ),
        HomeLayoutStore.keyFor(
          server: _otherServer,
          owner: _owner,
          preset: HomePreset.overview,
        ),
      };
      expect(variants, hasLength(3));
      expect(variants, isNot(contains(base)));
      expect(base, contains('home_layout_v${HomeLayout.version}'));
    });
  });

  group('本机编辑', () {
    test('移动、隐藏、密度写入后重新读取仍然生效', () async {
      final store = _store(_server);
      final controller = _layout(
        store: store,
        preset: HomePreset.overview,
        owner: _owner,
      );
      await controller.load();
      expect(controller.state.isDefault, isTrue);

      expect(await controller.move(HomeLayoutCard.spending, -1), isTrue);
      expect(controller.state.order, [
        HomeLayoutCard.flow,
        HomeLayoutCard.spending,
        HomeLayoutCard.budget,
        HomeLayoutCard.recent,
        ..._sections,
      ]);
      expect(await controller.toggle(HomeLayoutCard.recent), isTrue);
      expect(controller.state.visible, [
        HomeLayoutCard.flow,
        HomeLayoutCard.spending,
        HomeLayoutCard.budget,
        ..._sections,
      ]);
      expect(await controller.setDensity(HomeLayoutDensity.expanded), isTrue);
      expect(controller.state.density, HomeLayoutDensity.expanded);

      final reopened = _layout(
        store: _store(_server),
        preset: HomePreset.overview,
        owner: _owner,
      );
      await reopened.load();
      expect(reopened.state.order, controller.state.order);
      expect(reopened.state.isHidden(HomeLayoutCard.recent), isTrue);
      expect(reopened.state.density, HomeLayoutDensity.expanded);
      expect(reopened.state.isDefault, isFalse);
    });

    test('切换预设保留旧布局，不同用户和服务器互不串用', () async {
      final store = _store(_server);
      final overview = _layout(
        store: store,
        preset: HomePreset.overview,
        owner: _owner,
      );
      await overview.load();
      await overview.toggle(HomeLayoutCard.spending);

      final budget = _layout(
        store: store,
        preset: HomePreset.budget,
        owner: _owner,
      );
      await budget.load();
      expect(budget.state.isDefault, isTrue);
      expect(budget.state.visible, contains(HomeLayoutCard.budgetFocus));

      final reopenedOverview = _layout(
        store: _store(_server),
        preset: HomePreset.overview,
        owner: _owner,
      );
      await reopenedOverview.load();
      expect(reopenedOverview.state.isHidden(HomeLayoutCard.spending), isTrue);

      for (final controller in [
        _layout(store: store, preset: HomePreset.overview, owner: _owner + 1),
        _layout(
          store: _store(_otherServer),
          preset: HomePreset.overview,
          owner: _owner,
        ),
      ]) {
        await controller.load();
        expect(controller.state.isDefault, isTrue);
        expect(controller.state.isHidden(HomeLayoutCard.spending), isFalse);
      }
    });

    test('拖动重排按松手位置插入', () async {
      final controller = _layout(
        store: _store(_server),
        preset: HomePreset.overview,
        owner: _owner,
      );
      await controller.load();
      // 把第四张拖到最前：ReorderableListView 的 newIndex 仍按原列表计数。
      expect(await controller.moveTo(3, 0), isTrue);
      expect(controller.state.order, [
        HomeLayoutCard.recent,
        HomeLayoutCard.flow,
        HomeLayoutCard.budget,
        HomeLayoutCard.spending,
        ..._sections,
      ]);
      // 拖回最后。
      expect(await controller.moveTo(0, 4), isTrue);
      expect(controller.state.order, [
        HomeLayoutCard.flow,
        HomeLayoutCard.budget,
        HomeLayoutCard.spending,
        HomeLayoutCard.recent,
        ..._sections,
      ]);
      expect(await controller.moveTo(1, 1), isFalse);
      expect(await controller.moveTo(1, 2), isFalse);
      expect(await controller.moveTo(-1, 0), isFalse);
    });

    test('至少保留一张可见卡片', () async {
      final controller = _layout(
        store: _store(_server),
        preset: HomePreset.transactions,
        owner: _owner,
      );
      await controller.load();
      for (final card in controller.state.order.take(
        controller.state.order.length - 1,
      )) {
        expect(await controller.toggle(card), isTrue);
      }
      expect(controller.state.visible, hasLength(1));
      expect(await controller.toggle(controller.state.visible.single), isFalse);
      expect(controller.state.visible, hasLength(1));
    });

    test('恢复预设清空顺序、隐藏和密度', () async {
      final controller = _layout(
        store: _store(_server),
        preset: HomePreset.budget,
        owner: _owner,
      );
      await controller.load();
      await controller.move(HomeLayoutCard.flow, -1);
      await controller.toggle(HomeLayoutCard.recent);
      await controller.setDensity(HomeLayoutDensity.expanded);
      expect(controller.state.isDefault, isFalse);

      expect(await controller.reset(), isTrue);
      expect(controller.state.isDefault, isTrue);
      expect(controller.state.density, HomeLayoutDensity.compact);
      expect(controller.state.order, HomeLayout.defaultsFor(HomePreset.budget));

      final reopened = _layout(
        store: _store(_server),
        preset: HomePreset.budget,
        owner: _owner,
      );
      await reopened.load();
      expect(reopened.state.isDefault, isTrue);
    });
  });

  group('只读兼容', () {
    test('不认识的新版本只读且不覆盖本机原文', () async {
      final key = HomeLayoutStore.keyFor(
        server: _server,
        owner: _owner,
        preset: HomePreset.overview,
      );
      final raw = jsonEncode({
        'version': HomeLayout.version + 4,
        'density': 'expanded',
        'order': ['recent', 'flow'],
        'hidden': ['budget'],
      });
      SharedPreferences.setMockInitialValues({key: raw});

      final controller = _layout(
        store: _store(_server),
        preset: HomePreset.overview,
        owner: _owner,
      );
      await controller.load();
      expect(controller.state.readOnly, isTrue);
      expect(controller.editable, isFalse);
      expect(controller.state.isDefault, isTrue);
      expect(
        controller.state.order,
        HomeLayout.defaultsFor(HomePreset.overview),
      );

      expect(await controller.move(HomeLayoutCard.flow, 1), isFalse);
      expect(await controller.toggle(HomeLayoutCard.budget), isFalse);
      expect(await controller.setDensity(HomeLayoutDensity.expanded), isFalse);
      expect(await controller.reset(), isFalse);

      final preferences = await SharedPreferences.getInstance();
      expect(preferences.getString(key), raw);
    });

    test('旧版本存档同样按只读处理', () async {
      final key = HomeLayoutStore.keyFor(
        server: _server,
        owner: _owner,
        preset: HomePreset.transactions,
      );
      final raw = jsonEncode({
        'version': 0,
        'order': ['flow'],
      });
      SharedPreferences.setMockInitialValues({key: raw});
      final controller = _layout(
        store: _store(_server),
        preset: HomePreset.transactions,
        owner: _owner,
      );
      await controller.load();
      expect(controller.state.readOnly, isTrue);
      expect(controller.state.isDefault, isTrue);
    });

    test('无法解析的存档回落到默认布局且仍可编辑', () async {
      final key = HomeLayoutStore.keyFor(
        server: _server,
        owner: _owner,
        preset: HomePreset.overview,
      );
      SharedPreferences.setMockInitialValues({key: '{not json'});
      final controller = _layout(
        store: _store(_server),
        preset: HomePreset.overview,
        owner: _owner,
      );
      await controller.load();
      expect(controller.state.isDefault, isTrue);
      expect(controller.state.readOnly, isFalse);
      expect(await controller.toggle(HomeLayoutCard.spending), isTrue);
    });

    test('全隐藏的存档按默认全部显示处理', () async {
      final key = HomeLayoutStore.keyFor(
        server: _server,
        owner: _owner,
        preset: HomePreset.overview,
      );
      SharedPreferences.setMockInitialValues({
        key: jsonEncode({
          'version': HomeLayout.version,
          'density': 'compact',
          'order': ['flow', 'budget', 'spending', 'recent'],
          'hidden': ['flow', 'budget', 'spending', 'recent'],
        }),
      });
      final controller = _layout(
        store: _store(_server),
        preset: HomePreset.overview,
        owner: _owner,
      );
      await controller.load();
      expect(
        controller.state.visible,
        HomeLayout.defaultsFor(HomePreset.overview),
      );
    });

    test('未知卡片名和别的预设卡片被忽略', () async {
      final key = HomeLayoutStore.keyFor(
        server: _server,
        owner: _owner,
        preset: HomePreset.overview,
      );
      SharedPreferences.setMockInitialValues({
        key: jsonEncode({
          'version': HomeLayout.version,
          'density': 'unknown',
          'order': ['activity', 'spending', 'spending', 'future-card'],
          'hidden': ['activity', 'future-card'],
        }),
      });
      final controller = _layout(
        store: _store(_server),
        preset: HomePreset.overview,
        owner: _owner,
      );
      await controller.load();
      expect(controller.state.order, [
        HomeLayoutCard.spending,
        HomeLayoutCard.flow,
        HomeLayoutCard.budget,
        HomeLayoutCard.recent,
        ..._sections,
      ]);
      expect(controller.state.hidden, isEmpty);
      expect(controller.state.density, HomeLayoutDensity.compact);
      expect(controller.state.readOnly, isFalse);
    });
  });

  test('旧首页顺序和隐藏设置不丢失，固定区域可编排，跨预设卡片可往返', () async {
    final key = HomeLayoutStore.keyFor(
      server: _server,
      owner: _owner,
      preset: HomePreset.overview,
    );
    final prior = jsonEncode({
      'version': 1,
      'order': ['recent', 'flow', 'budget', 'spending'],
      'hidden': ['budget'],
      'density': 'expanded',
    });
    SharedPreferences.setMockInitialValues({key: prior});
    final controller = _layout(
      store: _store(_server),
      preset: HomePreset.overview,
      owner: _owner,
    );
    await controller.load();
    expect(controller.state.visible, [
      HomeLayoutCard.recent,
      HomeLayoutCard.flow,
      HomeLayoutCard.spending,
      ..._sections,
    ]);
    expect((await SharedPreferences.getInstance()).getString(key), prior);
    expect(
      await controller.moveTo(
        controller.state.order.indexOf(HomeLayoutCard.assets),
        0,
      ),
      isTrue,
    );
    expect(await controller.toggle(HomeLayoutCard.family), isTrue);
    expect(await controller.add(HomeLayoutCard.account), isFalse);
    for (final card in [...controller.state.available]) {
      expect(await controller.add(card, accountId: 'wallet-1'), isTrue);
      expect(await controller.add(card, accountId: 'wallet-1'), isFalse);
    }
    final saved = await _store(_server)
        .read(preset: HomePreset.overview, owner: _owner);
    expect(saved!.available, isEmpty);
    expect(saved.order, controller.state.order);
    expect(saved.visible.first, HomeLayoutCard.assets);
    expect(saved.hidden, {HomeLayoutCard.budget, HomeLayoutCard.family});
    expect(saved.accountId, 'wallet-1');
    expect(saved.density, HomeLayoutDensity.expanded);
    expect(await controller.reset(), isTrue);
    expect(controller.state.accountId, isNull);
  });
  test('单账户目录升级后，多账户独立重排、密度、替换和删除跨重启保留', () async {
    const preset = HomePreset.overview;
    const account = HomeLayoutCard.account;
    final key = HomeLayoutStore.keyFor(
      server: _server,
      owner: _owner,
      preset: preset,
    );
    final raw = jsonEncode({
      'version': 1,
      'catalog': 1,
      'order': ['account', 'recent', 'flow'],
      'account': 'a',
      'density': 'expanded',
      'hidden': ['budget'],
    });
    SharedPreferences.setMockInitialValues({key: raw});
    Future<HomeLayoutController> reopen() async {
      final controller = _layout(
        store: _store(_server),
        preset: preset,
        owner: _owner,
      );
      await controller.load();
      return controller;
    }

    final first = await reopen();
    expect(first.state.slots.first.accountId, 'a');
    expect((await SharedPreferences.getInstance()).getString(key), raw);
    expect(await first.add(account, accountId: ' a '), isFalse);
    expect(await first.add(account, accountId: 'b'), isTrue);
    expect(await first.add(account, accountId: 'c'), isTrue);
    expect(await first.changeAccount('b', slotId: 'account-3'), isFalse);
    expect(
      await first.setCardDensity('account-2', HomeLayoutDensity.compact),
      isTrue,
    );
    expect(await first.changeAccount('d', slotId: 'account-2'), isTrue);
    expect(await first.moveTo(2, 0), isTrue);
    final second = await reopen();
    expect(second.state.slots.take(3).map((s) => s.accountId), ['d', 'a', 'c']);
    expect(second.state.slots.first.density, HomeLayoutDensity.compact);
    expect(second.state.slots[1].density, isNull);
    expect(second.state.density, HomeLayoutDensity.expanded);
    expect(second.state.hidden, {HomeLayoutCard.budget});
    expect(await second.remove(account, id: 'account'), isTrue);
    final third = await reopen();
    expect(third.state.accountIds, {'d', 'c'});
    expect(third.state.byId('account-2')?.density, HomeLayoutDensity.compact);
    expect(await third.add(account, accountId: 'a'), isTrue);
    expect(third.state.byId('account')?.density, isNull);
    expect(
      await _store(_server).read(preset: preset, owner: _owner + 1),
      isNull,
    );
  });

  test('旧页面不能覆盖后来写入的新版卡片目录', () async {
    final key = HomeLayoutStore.keyFor(
      server: _server,
      owner: _owner,
      preset: HomePreset.budget,
    );
    final controller = _layout(
      store: _store(_server),
      preset: HomePreset.budget,
      owner: _owner,
    );
    await controller.load();
    final prefs = await SharedPreferences.getInstance();
    const future = '{"version":1,"catalog":99,"order":["new"]}';
    await prefs.setString(key, future);
    expect(await controller.toggle(HomeLayoutCard.recent), isFalse);
    expect(controller.state.isDefault, isTrue);
    expect(prefs.getString(key), future);
  });

  test('服务器地址不可用时不写共享布局，也不保留未保存的顺序', () async {
    final controller = _layout(
      store: _store(''),
      preset: HomePreset.overview,
      owner: _owner,
    );
    await controller.load();
    expect(await controller.move(HomeLayoutCard.flow, 1), isFalse);
    expect(controller.state.isDefault, isTrue);
    expect((await SharedPreferences.getInstance()).getKeys(), isEmpty);
  });

  test('未知账号不读写本机布局', () async {
    final controller = _layout(
      store: _store(_server),
      preset: HomePreset.overview,
      owner: null,
    );
    await controller.load();
    expect(controller.editable, isFalse);
    expect(controller.state.isDefault, isTrue);
    expect(await controller.toggle(HomeLayoutCard.spending), isFalse);
    expect(await controller.move(HomeLayoutCard.flow, 1), isFalse);
  });
}
