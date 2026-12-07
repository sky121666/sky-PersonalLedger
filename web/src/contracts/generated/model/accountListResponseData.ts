import type { Account } from './account.ts';
import type { Money } from './money.ts';

export type AccountListResponseData = {
  list: Account[];
  total_assets: Money;
  total_liabilities: Money;
  net_assets: Money;
};
