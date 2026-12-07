import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InternalAxiosRequestConfig } from 'axios'

import client from '@/platform/http/client'
import { bindSessionPort } from '@/platform/session/port'
import { tagApi } from '@/modules/classification'
import { templateApi } from '@/modules/transactions'

describe('tag and template API contracts', () => {
  const originalAdapter = client.defaults.adapter
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => { client.defaults.adapter = originalAdapter })

  it('uses the tag CRUD routes', async () => {
    const requests: InternalAxiosRequestConfig[] = []
    const tag = { id: 'tag-1', user_id: 7, name: '餐饮', color: '#007aff', icon: 'tag',
      is_system: false, used_count: 0, created_at: '', updated_at: '' }
    bindSessionPort({ accessToken: null, sessionGeneration: 0, refresh: async () => false,
      clearSession() {}, onExpired() {} })
    client.defaults.adapter = async config => {
      requests.push(config)
      const data = config.method === 'get' ? [] : config.method === 'delete' ? null : tag
      return { data: { code: 0, message: 'ok', data }, status: 200, statusText: 'OK', headers: {}, config }
    }

    await expect(tagApi.list()).resolves.toEqual([])
    await expect(tagApi.create({ name: '餐饮' })).resolves.toEqual(tag)
    await expect(tagApi.update('tag-1', { name: '外食' })).resolves.toEqual(tag)
    await tagApi.delete('tag-1')

    expect(requests.map(request => [request.method, request.url])).toEqual([
      ['get', '/tags'], ['post', '/tags'], ['put', '/tags/tag-1'], ['delete', '/tags/tag-1'],
    ])
    expect(JSON.parse(requests[1]?.data)).toEqual({ name: '餐饮' })
    expect(JSON.parse(requests[2]?.data)).toEqual({ name: '外食' })
  })

  it('unwraps template lists and applies a template through the real route', async () => {
    const requests: InternalAxiosRequestConfig[] = []
    bindSessionPort({ userId: 7, accessToken: null, sessionGeneration: 0, refresh: async () => false,
      clearSession() {}, onExpired() {} })
    client.defaults.adapter = async config => {
      requests.push(config)
      const data = config.method === 'get' ? { list: [] } : { id: 'transaction-1' }
      return { data: { code: 0, message: 'ok', data }, status: 200, statusText: 'OK', headers: {}, config }
    }

    await expect(templateApi.list()).resolves.toEqual([])
    await templateApi.apply('template-1', {
      amount: 25,
      transaction_date: '2026-07-31T12:00:00.000Z',
    })

    expect(requests.map(request => [request.method, request.url])).toEqual([
      ['get', '/templates'], ['post', '/templates/template-1/apply'],
    ])
    expect(JSON.parse(requests[1]!.data)).toEqual({
      amount: 25,
      transaction_date: '2026-07-31T12:00:00.000Z',
    })
  })
})
