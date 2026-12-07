import type { HealthStatus } from './healthStatus.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type HealthResponse = SuccessEnvelope & {
  data: HealthStatus;
};
