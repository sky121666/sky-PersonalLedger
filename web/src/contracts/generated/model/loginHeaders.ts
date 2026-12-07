import type { BrowserTokenModeParameter } from './browserTokenModeParameter.ts';

export type LoginHeaders = {
  /** Set cookie for browser mode; omission preserves native JSON-token mode. */
  'X-Refresh-Token-Mode'?: BrowserTokenModeParameter;
};
