import type { AxiosRequestConfig } from 'axios'

export function sessionRequestOptions(identity: { sessionGeneration: number }, signal?: AbortSignal) {
  return { signal, _sessionGeneration: identity.sessionGeneration } as AxiosRequestConfig & { _sessionGeneration: number }
}
