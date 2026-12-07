
export interface AuthTokens {
  access_token: string;
  /** Present only in native mode; omitted for cookie mode. */
  refresh_token?: string;
  expires_in: number;
}
