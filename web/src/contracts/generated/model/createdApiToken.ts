import type { ApiTokenScope } from './apiTokenScope.ts';
import type { NullableDateTime } from './nullableDateTime.ts';

export interface CreatedApiToken {
  id: number;
  name: string;
  /** Disclosed only in this creation response. */
  token: string;
  token_prefix: string;
  scopes: ApiTokenScope[];
  expires_at: NullableDateTime | null;
  created_at: string;
}
