import type { SuccessEnvelope } from './successEnvelope.ts';
import type { UploadListResponseData } from './uploadListResponseData.ts';

export type UploadListResponse = SuccessEnvelope & {
  data: UploadListResponseData;
};
