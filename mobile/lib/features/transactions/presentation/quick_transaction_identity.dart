/// The row and the expanded form share one Hero identity per list scope so
/// IndexedStack branches displaying the same transaction never share a tag.
String quickTransactionHeroTag(
  String transactionId, {
  String scope = 'default',
}) => 'quick-transaction-$scope-$transactionId';
