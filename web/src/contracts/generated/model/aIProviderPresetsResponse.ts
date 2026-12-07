import type { AIProviderPreset } from './aIProviderPreset.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AIProviderPresetsResponse = SuccessEnvelope & {
  data: AIProviderPreset[];
};
