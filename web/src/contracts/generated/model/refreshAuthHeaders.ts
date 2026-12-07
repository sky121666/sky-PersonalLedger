import type { BrowserTokenModeParameter } from './browserTokenModeParameter.ts';
import type { CSRFTokenParameter } from './cSRFTokenParameter.ts';

export type RefreshAuthHeaders = {
  /** Set cookie for browser mode; omission preserves native JSON-token mode. */
  'X-Refresh-Token-Mode'?: BrowserTokenModeParameter;
  /** Cookie-mode refresh/logout must match the readable ledger_csrf_token cookie. Shared HTTP/session infrastructure owns this value. */
  'X-CSRF-Token'?: CSRFTokenParameter;
};
