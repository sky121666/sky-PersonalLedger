import type { QuickTemplate } from './quickTemplate.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type TemplateResponse = SuccessEnvelope & {
  data: QuickTemplate;
};
