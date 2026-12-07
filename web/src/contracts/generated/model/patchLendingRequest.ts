
/**
 * Omission retains a field; null clears supported metadata. Financial principal, original account and lend_date cannot be edited here.
 */
export interface PatchLendingRequest {
  /** @minLength 1 */
  contact_name?: string;
  /** @nullable */
  contact_phone?: string | null;
  /** @nullable */
  contact_remark?: string | null;
  /**
     * @minimum 0
     * @maximum 100
     * @nullable
     */
  interest_rate?: number | null;
  /** @nullable */
  due_date?: string | null;
  /** @nullable */
  remark?: string | null;
  /** @nullable */
  evidence?: string | null;
}
