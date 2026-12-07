import type { HealthCheckStatus } from './healthCheckStatus.ts';

export interface HealthCheck {
  status: HealthCheckStatus;
  message?: string;
}
