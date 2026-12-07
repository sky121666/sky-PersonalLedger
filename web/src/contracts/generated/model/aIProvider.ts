
export interface AIProvider {
  id: string;
  user_id: number;
  name: string;
  provider_type: string;
  base_url: string;
  /** omitempty field; the current response constructor leaves it empty so it is omitted, never a usable credential. */
  api_key?: string;
  model: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}
