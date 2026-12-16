import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/config/server_config_service.dart';
import 'package:personal_ledger/core/storage/secure_storage_service.dart';
import 'package:personal_ledger/features/server_config/data/ledger_bookmarks.dart';
import 'package:personal_ledger/features/server_config/presentation/ledger_bookmarks_panel.dart';

class _Store extends LedgerBookmarks {
  _Store() : super(ServerConfigService(SecureStorageService()));
  final result = Completer<List<LedgerBookmark>>();
  @override
  Future<List<LedgerBookmark>> read() => result.future;
  @override
  Future<void> write(List<LedgerBookmark> items) async =>
      throw StateError('offline fixture');
}

void main() {
  test('规范化地址，拒绝凭据和参数，远程 HTTP 不可收藏', () {
    final store = _Store();
    final first = store.validate('一', 'BOOK.example:443/', []);
    expect(first.address, 'https://book.example');
    for (final address in [
      'https://book.example',
      'http://other.example',
      'https://user@host.example',
      'https://host.example?key',
      'https://host.example/a',
      'https://host.example#fragment',
    ]) {
      expect(
        () => store.validate('二', address, [first]),
        throwsFormatException,
      );
    }
  });
  for (final close in [true, false]) {
    testWidgets(close ? '关闭后读取返回不更新界面' : '移除失败保留收藏', (tester) async {
      final store = _Store();
      final address = TextEditingController();
      addTearDown(address.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ListView(
              children: [
                LedgerBookmarksPanel(
                  store: store,
                  address: address,
                  onSelect: (_) => fail('unexpected selection'),
                ),
              ],
            ),
          ),
        ),
      );
      await tester.tap(find.text('常用账本'));
      await tester.pump();
      if (close) await tester.pumpWidget(const SizedBox());
      store.result.complete([(name: '家用', address: 'https://book.example')]);
      await tester.pumpAndSettle();
      if (close) {
        expect(tester.takeException(), isNull);
        return;
      }
      await tester.tap(find.byTooltip('移除家用'));
      await tester.pumpAndSettle();
      expect(find.text('保存失败，请重试'), findsOneWidget);
      expect(find.text('家用'), findsOneWidget);
    });
  }
}
