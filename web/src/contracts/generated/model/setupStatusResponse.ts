import type { SetupStatusResponseData } from './setupStatusResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type SetupStatusResponse = SuccessEnvelope & {
  data: SetupStatusResponseData;
};
