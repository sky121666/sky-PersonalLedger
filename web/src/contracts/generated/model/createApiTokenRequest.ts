
export interface CreateApiTokenRequest {
  /**
     * @minLength 1
     * @maxLength 100
     */
  name: string;
  /**
     * @minimum 0
     * @maximum 3650
     */
  expires_in_days?: number;
  /**
     * Omission, null or [] defaults to all allowed scopes. Supplied strings are normalized to lower case and trimmed, duplicates removed.
     * @nullable
     */
  scopes?: string[] | null;
}
