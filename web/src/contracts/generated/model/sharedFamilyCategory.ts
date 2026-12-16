import type { Money } from './money.ts';

export interface SharedFamilyCategory {
  name: string;
  amount: Money;
  /** @minimum 0 */
  count: number;
}
