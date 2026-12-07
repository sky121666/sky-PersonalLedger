import type { HealthStatus } from './healthStatus.ts';

export interface HealthErrorResponse {
  code: 50301;
  message: string;
  data: HealthStatus;
}
