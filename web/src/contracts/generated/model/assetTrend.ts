import type { AssetTrendItem } from './assetTrendItem.ts';
import type { Money } from './money.ts';

export interface AssetTrend {
  items: AssetTrendItem[];
  current_assets: Money;
  current_debts: Money;
  current_net_worth: Money;
}
