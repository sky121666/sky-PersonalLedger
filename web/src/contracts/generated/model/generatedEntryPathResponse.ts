import type { GeneratedEntryPath } from './generatedEntryPath.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type GeneratedEntryPathResponse = SuccessEnvelope & {
  data: GeneratedEntryPath;
};
