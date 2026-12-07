import type { SuccessEnvelopeCode } from './successEnvelopeCode.ts';

export interface SuccessEnvelope {
  code: SuccessEnvelopeCode;
  message: string;
}
