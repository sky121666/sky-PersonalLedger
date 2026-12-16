import type { QuickEntryProbeRequestKind } from './quickEntryProbeRequestKind.ts';

export interface QuickEntryProbeRequest {
  /**
     * @minLength 1
     * @maxLength 36
     */
  provider_id: string;
  kind: QuickEntryProbeRequestKind;
}
