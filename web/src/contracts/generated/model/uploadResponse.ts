import type { SuccessEnvelope } from './successEnvelope.ts';
import type { UploadResult } from './uploadResult.ts';

export type UploadResponse = SuccessEnvelope & {
  data: UploadResult;
};
