import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import type { InternalAxiosRequestConfig } from 'axios'
import { transactionApi } from './api'
import client from '@/platform/http/client'
import { bindSessionPort } from '@/platform/session/port'

const originalAdapter = client.defaults.adapter
let requests: InternalAxiosRequestConfig[] = []
beforeEach(() => {
  requests = []
  bindSessionPort({ userId: 7, sessionGeneration: 2, accessToken: null, refresh: async () => false, clearSession() {}, onExpired() {} })
  client.defaults.adapter = async config => {
    requests.push(config)
    return { data: { code: 0, data: null }, status: 200, statusText: 'OK', headers: {}, config }
  }
})
afterEach(() => { client.defaults.adapter = originalAdapter })

describe('transaction delete confirmation transport', () => {
  it('sends the confirmed revision in the DELETE body', async () => {
    await transactionApi.delete('tx-1', 'confirmed-10')
    expect(requests).toHaveLength(1)
    expect(requests[0]!.method).toBe('delete')
    expect(requests[0]!.url).toBe('/transactions/tx-1')
    expect(JSON.parse(requests[0]!.data)).toEqual({ expected_revision: 'confirmed-10' })
  })

  it('binds every batch ID to its own confirmed revision', async () => {
    await transactionApi.batchDelete(['a', 'b'], { a: 'confirmed-a', b: 'confirmed-b' })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.method).toBe('post')
    expect(requests[0]!.url).toBe('/transactions/batch-delete')
    expect(JSON.parse(requests[0]!.data)).toEqual({
      ids: ['a', 'b'], expected_revisions: { a: 'confirmed-a', b: 'confirmed-b' },
    })
  })
})
