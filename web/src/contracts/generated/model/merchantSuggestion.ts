import type { MerchantSuggestionSource } from './merchantSuggestionSource.ts';

export interface MerchantSuggestion {
  /**
     * @minLength 1
     * @maxLength 36
     */
  account_id: string;
  /**
     * @minLength 1
     * @maxLength 36
     */
  category_id: string;
  /** @minimum 1 */
  count: number;
  source: MerchantSuggestionSource;
}
