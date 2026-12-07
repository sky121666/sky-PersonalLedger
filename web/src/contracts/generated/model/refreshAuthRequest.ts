
/**
 * Cookie mode accepts {}; native mode requires refresh_token.
 */
export interface RefreshAuthRequest {
  refresh_token?: string;
}
