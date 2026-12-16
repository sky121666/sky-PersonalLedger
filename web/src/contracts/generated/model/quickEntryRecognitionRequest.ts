
export type QuickEntryRecognitionRequest = (unknown & {
  /**
     * @minLength 1
     * @maxLength 36
     */
  provider_id: string;
  /**
     * @minLength 1
     * @maxLength 36
     */
  account_id: string;
  /**
     * @minLength 1
     * @maxLength 2048
     */
  text?: string;
  /** @pattern ^data:image/(jpeg|png);base64, */
  image_data_url?: string;
  /** Pin the exact configuration shown to the user before sharing an image or text. */
  expected_provider_updated_at?: string;
});
