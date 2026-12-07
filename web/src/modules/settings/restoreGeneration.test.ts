// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { computed, nextTick, reactive } from 'vue'
import { AxiosHeaders } from 'axios'
import client from '@/platform/http/client'
import * as generated from '@/contracts/generated/ledger'
import { identityQueries } from '@/modules/identity'
import * as queries from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { componentScript, deferred } from '@/test/componentScript'

afterEach(() => { vi.restoreAllMocks(); queries.ledgerQueryClient.clear() })

function ownerFixture() {
  const identity = reactive<queries.QueryIdentity>({ origin: 'http://127.0.0.1:30550', apiBase: '/api/v1', userId: 7, sessionGeneration: 1 })
  bindSessionPort({
    accessToken: 'fixture', get userId() { return identity.userId ?? undefined }, get sessionGeneration() { return identity.sessionGeneration },
    refresh: async () => true, clearSession() {}, onExpired() {},
  })
  const operationId = crypto.randomUUID()
  const key = `personal-ledger:restore:v1:${encodeURIComponent('/api/v1:7')}`
  const values = new Map([[key, JSON.stringify({ id: operationId, filename: 'synthetic.json' })]])
  const storage = {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value) },
    removeItem: (name: string) => { values.delete(name) },
  }
  client.defaults.adapter = async config => ({
    config, data: { code: 0, data: config.url === '/auth/profile' ? { id: identity.userId } : { operation_id: operationId, state: 'completed' } },
    headers: new AxiosHeaders(), status: 200, statusText: 'OK',
  })
  const dialog = componentScript('modules/settings/RestoreBackupDialog.vue', ['initialize', 'session', 'busy', 'loading'], {
    '@/platform/query': { ...queries, useQueryIdentity: () => computed(() => ({ ...identity })) },
    '@/modules/identity': { identityQueries },
    '@/contracts/generated/ledger': generated,
    '@/platform/session/restoration': { publishLedgerRestoration() {} },
  }, {}, { localStorage: storage })
  return { identity, key, values, dialog }
}

it('allows closing after the owner becomes unavailable and keeps the old completed journal', async () => {
  const f = ownerFixture()
  try {
    await f.dialog.entry.initialize()
    const previous = f.dialog.entry.session.value
    const stored = f.values.get(f.key)
    f.identity.userId = null
    await nextTick()
    expect(f.dialog.entry.busy.value).toBe(false)
    expect(f.dialog.entry.session.value).toBeNull()
    expect(await previous.acknowledge()).toBe(false)
    expect(f.values.get(f.key)).toBe(stored)
    f.identity.userId = 7
    f.identity.sessionGeneration = 2
    await vi.waitFor(() => expect(f.dialog.entry.session.value?.result.value?.state).toBe('completed'))
    expect(f.dialog.entry.session.value.pending.value.id).toBe(JSON.parse(stored!).id)
  } finally { f.dialog.unmount() }
})

it('starts a new owner initialization without waiting for a stale profile to finish', async () => {
  const f = ownerFixture()
  const profile = deferred()
  let profileReads = 0
  client.defaults.adapter = async config => {
    if (config.url === '/auth/profile' && ++profileReads === 1) await profile.promise
    return {
      config, data: { code: 0, data: { id: 8 } },
      headers: new AxiosHeaders(), status: 200, statusText: 'OK',
    }
  }
  try {
    const initializing = f.dialog.entry.initialize()
    await vi.waitFor(() => expect(profileReads).toBe(1))
    f.identity.userId = 8
    f.identity.sessionGeneration = 2
    await vi.waitFor(() => expect(f.dialog.entry.session.value).not.toBeNull())
    const current = f.dialog.entry.session.value
    expect(current.pending.value).toBeNull()
    expect(f.dialog.entry.loading.value).toBe(false)
    profile.resolve(undefined)
    await initializing
    expect(f.dialog.entry.session.value).toBe(current)
    expect(f.values.has(f.key)).toBe(true)
  } finally { profile.resolve(undefined); f.dialog.unmount() }
})

it('an already open restore dialog uses the new generation to check the same operation without resending it', async () => {
  const identity = reactive({ origin: 'http://127.0.0.1:30550', apiBase: '/api/v1', userId: 7, sessionGeneration: 1 })
  bindSessionPort({
    accessToken: 'fixture', userId: 7, get sessionGeneration() { return identity.sessionGeneration },
    refresh: async () => true, clearSession() {}, onExpired() {},
  })
  const operationId = crypto.randomUUID()
  const values = new Map([[`personal-ledger:restore:v1:${encodeURIComponent('/api/v1:7')}`, JSON.stringify({ id: operationId, filename: 'synthetic.json' })]])
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
  const generations: number[] = []
  let writes = 0
  client.defaults.adapter = async config => {
    if (config.method !== 'get') writes++
    if (config.url?.startsWith('/restore/')) generations.push((config as unknown as { _sessionGeneration: number })._sessionGeneration)
    const data = config.url === '/auth/profile' ? { id: 7 } : {
      operation_id: operationId, state: identity.sessionGeneration === 1 ? 'committed_pending' : 'completed',
    }
    return { config, data: { code: 0, data }, headers: new AxiosHeaders(), status: 200, statusText: 'OK' }
  }
  const dialog = componentScript('modules/settings/RestoreBackupDialog.vue', ['initialize', 'session'], {
    '@/platform/query': { ...queries, useQueryIdentity: () => computed(() => ({ ...identity })) },
    '@/modules/identity': { identityQueries },
    '@/contracts/generated/ledger': generated,
    '@/platform/session/restoration': { publishLedgerRestoration() {} },
  }, {}, { localStorage: storage })
  try {
    await dialog.entry.initialize()
    expect(dialog.entry.session.value.result.value.state).toBe('committed_pending')
    const sameSession = dialog.entry.session.value
    identity.sessionGeneration = 2
    await sameSession.check()
    expect(dialog.entry.session.value).toBe(sameSession)
    expect(sameSession.result.value.state).toBe('completed')
    expect(sameSession.pending.value.id).toBe(operationId)
    expect(generations).toEqual([1, 2])
    expect(writes).toBe(0)
  } finally { dialog.unmount() }
})
