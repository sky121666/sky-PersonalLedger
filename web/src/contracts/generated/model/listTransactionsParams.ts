import type { ListTransactionsScope } from './listTransactionsScope.ts';
import type { TransactionType } from './transactionType.ts';

export type ListTransactionsParams = {
  scope?: ListTransactionsScope;
  member_id?: string;
  unassigned_member?: boolean;
  uncategorized?: boolean;
  tag_name?: string;
  with_summary?: boolean;
  include_system?: boolean;
  /** @minimum 0 */
  min_amount?: number;
  /** @minimum 0 */
  max_amount?: number;
  /** Non-positive values fall back to 1. */
  page?: number;
  /** Values outside 1..100 fall back to 20. */
  page_size?: number;
  start_date?: string;
  end_date?: string;
  type?: TransactionType;
  account_id?: string;
  category_id?: string;
  keyword?: string;
};
