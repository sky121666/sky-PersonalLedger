import 'package:flutter_test/flutter_test.dart';
import 'package:personal_ledger/core/network/idempotency_key.dart';
import 'package:personal_ledger/features/lendings/data/lending_repository.dart';
import 'package:personal_ledger/features/templates/data/template_repository.dart';
import 'package:personal_ledger/features/transactions/presentation/quick_transaction_identity.dart';

void main() {
  test('quickTransactionHeroTag isolates tags across IndexedStack scopes', () {
    final homeTag = quickTransactionHeroTag('tx-1', scope: 'home');
    final listTag = quickTransactionHeroTag('tx-1', scope: 'transactions');
    expect(homeTag, isNot(equals(listTag)));
    expect(homeTag, equals(quickTransactionHeroTag('tx-1', scope: 'home')));
  });

  test('newIdempotencyKey generates unique RFC 4122 v4 keys', () {
    final uuidV4 = RegExp(
      r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    );
    final keys = {for (var i = 0; i < 64; i++) newIdempotencyKey()};
    expect(keys.length, equals(64));
    for (final key in keys) {
      expect(uuidV4.hasMatch(key), isTrue, reason: 'invalid UUIDv4: $key');
    }
  });

  test(
    'CreateLendingRequest and ApplyTemplateRequest serialize idempotency_key',
    () {
      const lending = CreateLendingRequest(
        type: LendingType.lendOut,
        contactName: 'Alice',
        principal: 100,
        lendDate: '2026-12-07',
        idempotencyKey: 'lend-key-1',
      );
      expect(lending.toJson()['idempotency_key'], equals('lend-key-1'));

      const apply = ApplyTemplateRequest(
        idempotencyKey: 'tpl-key-1',
        amount: 42.5,
      );
      expect(apply.toJson()['idempotency_key'], equals('tpl-key-1'));
    },
  );
}
