import type { QuickEntryProbeKind } from './quickEntryProbeKind.ts';

export interface QuickEntryProbe {
  supported: boolean;
  model: string;
  kind: QuickEntryProbeKind;
}
