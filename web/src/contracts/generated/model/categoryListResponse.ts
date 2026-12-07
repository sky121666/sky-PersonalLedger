import type { CategoryListResponseData } from './categoryListResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type CategoryListResponse = SuccessEnvelope & {
  data: CategoryListResponseData;
};
