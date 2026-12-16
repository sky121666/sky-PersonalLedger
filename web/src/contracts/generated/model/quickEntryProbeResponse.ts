import type { QuickEntryProbe } from './quickEntryProbe.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type QuickEntryProbeResponse = SuccessEnvelope & {
  data: QuickEntryProbe;
};
