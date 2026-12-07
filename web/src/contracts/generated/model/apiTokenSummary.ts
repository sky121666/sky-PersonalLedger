import type { ApiTokenScope } from './apiTokenScope.ts';
import type { NullableDateTime } from './nullableDateTime.ts';

export interface ApiTokenSummary {
  id: number;
  name: string;
  token_prefix: string;
  scopes: ApiTokenScope[];
  last_used_at: NullableDateTime | null;
  expires_at: NullableDateTime | null;
  created_at: string;
}
