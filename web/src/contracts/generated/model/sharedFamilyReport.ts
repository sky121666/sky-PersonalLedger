import type { Money } from './money.ts';
import type { SharedFamilyCategory } from './sharedFamilyCategory.ts';

export interface SharedFamilyReport {
  /** @pattern ^[0-9]{4}-(0[1-9]|1[0-2])$ */
  month: string;
  name: string;
  /** @minimum 0 */
  count: number;
  expense_total: Money;
  categories: SharedFamilyCategory[];
}
