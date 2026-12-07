import type { HealthStatusChecks } from './healthStatusChecks.ts';
import type { HealthStatusStatus } from './healthStatusStatus.ts';

export interface HealthStatus {
  status: HealthStatusStatus;
  current_schema_version: number;
  database_schema_version: number;
  checks: HealthStatusChecks;
}
