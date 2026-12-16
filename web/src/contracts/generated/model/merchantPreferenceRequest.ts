
export type MerchantPreferenceRequest = {
  action: 'remember';
  /**
     * @minLength 1
     * @maxLength 80
     */
  merchant: string;
  type: 'expense' | 'income';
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
} | {
  action: 'forget';
  /**
     * @minLength 1
     * @maxLength 80
     */
  merchant: string;
  type: 'expense' | 'income';
};
