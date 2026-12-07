import type { Money } from './money.ts';
import type { NetWorthCandidate } from './netWorthCandidate.ts';
import type { NetWorthSnapshotCoverage } from './netWorthSnapshotCoverage.ts';
import type { NetWorthTarget } from './netWorthTarget.ts';
import type { NullableMoney } from './nullableMoney.ts';

export interface NetWorthSnapshot {
  contract_version: 1;
  scope: 'current_confirmed_financial';
  as_of: string;
  account_assets: Money;
  account_liabilities: Money;
  account_net_assets: Money;
  confirmed_receivable: Money;
  confirmed_payable: Money;
  confirmed_net_worth: Money;
  extended_net_worth: NullableMoney | null;
  coverage: NetWorthSnapshotCoverage;
  /** @minimum 0 */
  pending_count: number;
  /** @minimum 0 */
  account_component_count: number;
  candidates: NetWorthCandidate[];
  representation_targets: NetWorthTarget[];
}
