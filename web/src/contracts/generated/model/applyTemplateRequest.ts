
export interface ApplyTemplateRequest {
  /**
     * @minLength 1
     * @maxLength 128
     */
  idempotency_key: string;
  transaction_date?: string;
  /**
     * @exclusiveMinimum 0
     * @nullable
     */
  amount?: number | null;
}
