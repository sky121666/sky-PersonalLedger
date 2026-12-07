
/**
 * Cookie-mode refresh/logout must match the readable ledger_csrf_token cookie. Shared HTTP/session infrastructure owns this value.
 */
export type CSRFTokenParameter = string;
