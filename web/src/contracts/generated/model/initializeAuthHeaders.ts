import type { BrowserTokenModeParameter } from './browserTokenModeParameter.ts';
import type { SetupTokenParameter } from './setupTokenParameter.ts';

export type InitializeAuthHeaders = {
  /** Set cookie for browser mode; omission preserves native JSON-token mode. */
  'X-Refresh-Token-Mode'?: BrowserTokenModeParameter;
  /** Required when the server is configured with a setup token; otherwise only direct loopback setup access is permitted. */
  'X-Setup-Token'?: SetupTokenParameter;
};
