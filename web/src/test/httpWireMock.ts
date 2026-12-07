import type { AxiosRequestConfig } from 'axios'
import { vi } from 'vitest'

export const get = vi.fn()
export const post = vi.fn()
export const patch = vi.fn()
export const del = vi.fn()

export async function generatedRequest(config: AxiosRequestConfig) {
  const path = config.url!
  const verb = config.method?.toUpperCase()
  const data = verb === 'GET'
    ? await (config.params === undefined ? get(path) : get(path, { params: config.params }))
    : verb === 'POST' ? await post(path, config.data)
      : verb === 'PATCH' ? await patch(path, config.data)
        : verb === 'DELETE' ? await del(path) : undefined
  return { code: 0, data }
}
