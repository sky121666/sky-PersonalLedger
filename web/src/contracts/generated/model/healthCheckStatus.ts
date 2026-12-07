
export type HealthCheckStatus = typeof HealthCheckStatus[keyof typeof HealthCheckStatus];


export const HealthCheckStatus = {
  ok: 'ok',
  fail: 'fail',
} as const;
