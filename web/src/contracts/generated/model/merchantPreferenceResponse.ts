import type { MerchantPreference } from './merchantPreference.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type MerchantPreferenceResponse = SuccessEnvelope & {
  data: MerchantPreference;
};
