import type { DeleteCategoryResponseData } from './deleteCategoryResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type DeleteCategoryResponse = SuccessEnvelope & {
  data: DeleteCategoryResponseData;
};
