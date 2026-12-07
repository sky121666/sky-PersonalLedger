export type RestoreState = 'unknown' | 'not_committed' | 'committed_pending' | 'completed'
export interface RestoreResult { operation_id: string; state: RestoreState; warnings?: string[] }

// Deliberately copy only public outcome fields. Never pass through an Axios
// response, config, credentials, file contents or arbitrary server properties.
export function readRestoreResult(value: unknown, id: unknown): RestoreResult | null {
  if (typeof id !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/.test(id)) return null
  const data = value as Partial<RestoreResult> | null
  if (!data || data.operation_id !== id || !['unknown', 'not_committed', 'committed_pending', 'completed'].includes(data.state || '')) return null
  return {
    operation_id: id, state: data.state as RestoreState,
    ...(Array.isArray(data.warnings) ? { warnings: data.warnings.filter((v): v is string => typeof v === 'string').slice(0, 10).map(v => v.slice(0, 1000)) } : {}),
  }
}
