import type { SuccessEnvelope } from './successEnvelope.ts';
import type { TemplateListResponseData } from './templateListResponseData.ts';

export type TemplateListResponse = SuccessEnvelope & {
  data: TemplateListResponseData;
};
