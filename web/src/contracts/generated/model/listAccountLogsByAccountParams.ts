import type { LogPageParameter } from './logPageParameter.ts';
import type { LogPageSizeParameter } from './logPageSizeParameter.ts';

export type ListAccountLogsByAccountParams = {
  /** Values below 1 normalize to 1. */
  page?: LogPageParameter;
  /** Values outside 1..100 normalize to 50. */
  page_size?: LogPageSizeParameter;
};
