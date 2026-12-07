import type { AIProvider } from './aIProvider.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type AIProviderResponse = SuccessEnvelope & {
  data: AIProvider;
};
