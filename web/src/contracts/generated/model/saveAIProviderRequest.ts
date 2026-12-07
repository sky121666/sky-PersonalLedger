
export interface SaveAIProviderRequest {
  /** @minLength 1 */
  name: string;
  provider_type?: string;
  /** @minLength 1 */
  base_url: string;
  api_key?: string;
  /** @minLength 1 */
  model: string;
  enabled?: boolean;
}
