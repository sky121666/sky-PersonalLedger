
export type TransactionImportDecision = {
  /** @minimum 1 */
  row: number;
  action: 'link';
  /**
     * @minLength 1
     * @maxLength 36
     */
  transaction_id: string;
} | {
  /** @minimum 1 */
  row: number;
  action: 'create' | 'skip';
};
