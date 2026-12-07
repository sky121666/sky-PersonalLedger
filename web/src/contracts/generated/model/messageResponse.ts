import type { MessageResponseData } from './messageResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type MessageResponse = SuccessEnvelope & {
  data: MessageResponseData;
};
