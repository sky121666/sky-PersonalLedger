import type { Category } from './category.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type CategoryResponse = SuccessEnvelope & {
  data: Category;
};
