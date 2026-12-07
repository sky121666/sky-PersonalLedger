import type { EntryPath } from './entryPath.ts';

export type GeneratedEntryPath = EntryPath & {
  draft: boolean;
  message: string;
};
