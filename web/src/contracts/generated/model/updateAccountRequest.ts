import type { NullableDate } from './nullableDate.ts';

/**
 * Absent fields are preserved; explicit null clears optional metadata. name cannot be null or empty.
 */
export interface UpdateAccountRequest {
  /** @minLength 1 */
  name?: string;
  /** @nullable */
  icon?: string | null;
  /** @nullable */
  color?: string | null;
  /** @nullable */
  remark?: string | null;
  /**
     * @minimum 1
     * @maximum 31
     * @nullable
     */
  payment_day?: number | null;
  /**
     * @minimum 1
     * @maximum 31
     * @nullable
     */
  billing_day?: number | null;
  /**
     * @minimum 0
     * @nullable
     */
  credit_limit?: number | null;
  /**
     * @minimum 0
     * @maximum 100
     * @nullable
     */
  interest_rate?: number | null;
  start_date?: NullableDate | null;
  target_date?: NullableDate | null;
}
