import type { EntryPath } from './entryPath.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type EntryPathResponse = SuccessEnvelope & {
  data: EntryPath;
};
