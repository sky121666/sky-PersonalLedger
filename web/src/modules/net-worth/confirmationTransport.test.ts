import { createPinia, setActivePinia } from 'pinia'
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios'
import { afterEach, expect, it, vi } from 'vitest'
import client from '@/platform/http/client'
import { ledgerQueryClient } from '@/platform/query'
import { useAuthStore } from '@/stores/auth'
import { connectTestSession } from '@/test/session'
import { executeNetWorthConfirmation } from './commands'
import { createNetWorthDecisionJournal } from './decisionJournal'
import type { NetWorthDecisionPayload } from './api'

vi.mock('@/router', () => ({ default: { replace: vi.fn() } }))
const originalAdapter = client.defaults.adapter
connectTestSession()
afterEach(() => { client.defaults.adapter = originalAdapter; ledgerQueryClient.clear(); vi.restoreAllMocks() })

it.each([404, 409])('retains the unknown decision when its 401 renewal ends with HTTP %s', async status => {
  setActivePinia(createPinia())
  const auth = useAuthStore()
  auth.accessToken = 'expired-fixture'
  const identity = { origin: 'http://fixture.invalid', apiBase: '/api/v1', userId: 7, sessionGeneration: auth.sessionGeneration }
  const values = new Map<string, string>()
  const journal = createNetWorthDecisionJournal(identity, {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
    removeItem: key => { values.delete(key) },
  })
  const payload: NetWorthDecisionPayload = {
    source_type: 'lending', source_id: 'fixture', source_revision: 'a'.repeat(64), expected_revision: 0, decision: 'include',
  }
  const writes: NetWorthDecisionPayload[] = []
  let renewals = 0
  const reject = (config: InternalAxiosRequestConfig, responseStatus: number) => Promise.reject(
    new AxiosError('fixture response', String(responseStatus), config, undefined, {
      config, status: responseStatus, statusText: 'Fixture', headers: new AxiosHeaders(), data: { code: responseStatus === 401 ? 40102 : responseStatus * 100 },
    }),
  )
  client.defaults.adapter = config => {
    if (config.url === '/auth/refresh') { renewals++; return reject(config, status) }
    expect(config.url).toBe('/net-worth/decisions')
    writes.push(JSON.parse(config.data))
    return writes.length === 1
      ? Promise.reject(new AxiosError('lost response', 'ERR_NETWORK', config))
      : reject(config, 401)
  }
  await expect(executeNetWorthConfirmation(identity, journal, payload)).rejects.toThrow()
  await expect(executeNetWorthConfirmation(identity, journal)).rejects.toThrow('登录续期暂时不可用')
  expect(writes).toEqual([payload, payload])
  expect(renewals).toBe(1)
  expect(journal.read()).toMatchObject({ attempt: 2, payload })
  expect(journal.read()?.rejected).toBeUndefined()
  expect(auth.sessionGeneration).toBe(identity.sessionGeneration)
})
