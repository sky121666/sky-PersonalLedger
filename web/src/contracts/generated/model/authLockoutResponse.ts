
export interface AuthLockoutResponse {
  code: 42902;
  message: string;
  locked_until: string;
  retry_after: number;
}
