import type { AccountLog } from './accountLog.ts';

export type AccountLogListResponseData = {
  list: AccountLog[];
  total: number;
  page: number;
  page_size: number;
};
