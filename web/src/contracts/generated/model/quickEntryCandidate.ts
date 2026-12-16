import type { MerchantSuggestion } from './merchantSuggestion.ts';
import type { QuickEntryCandidateCurrency } from './quickEntryCandidateCurrency.ts';
import type { QuickEntryCandidateType } from './quickEntryCandidateType.ts';

export interface QuickEntryCandidate {
  type: QuickEntryCandidateType;
  /** @pattern ^(0|[1-9][0-9]*)\.[0-9]{2}$ */
  amount: string;
  transaction_date: string;
  /**
     * @minLength 1
     * @maxLength 36
     */
  account_id: string;
  /**
     * @minLength 1
     * @maxLength 36
     */
  category_id?: string;
  category_name?: string;
  remark: string;
  /**
     * @minimum 0
     * @maximum 1
     */
  confidence: number;
  currency: QuickEntryCandidateCurrency;
  auto_eligible: boolean;
  warnings: string[];
  /** @pattern ^quick-entry:[a-f0-9]{64}$ */
  entry_key: string;
  duplicate: boolean;
  suggestion?: MerchantSuggestion;
}
