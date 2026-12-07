import type { AssetTrend } from './assetTrend.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AssetTrendResponse = SuccessEnvelope & {
  data: AssetTrend;
};
