import type { SuccessEnvelope } from './successEnvelope.ts';
import type { Tag } from './tag.ts';

export type TagListResponse = SuccessEnvelope & {
  data: Tag[];
};
