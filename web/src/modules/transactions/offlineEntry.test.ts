// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { memoryDraftDatabase } from '@/test/draftDatabase'
import { accountApi } from '@/modules/accounts'
import { categoryApi } from '@/modules/classification'
import { authApi } from '@/modules/identity'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity } from '@/platform/query'
import { useAuthStore } from '@/stores/auth'
import { installOfflineShell, permissionKey } from '@/offlineEntry'
import { offlineQueue } from './offlineQueue'
import { enableOfflineEntry, disableOfflineEntry, offlineAccess, installOfflineAccess } from './offlineAccess'

const test = vi.hoisted(() => ({ store: null as any }))
vi.mock('./draftDatabase', () => ({ get transactionDraftDatabase() { return test.store.database } }))
vi.mock('@/offlineEntry', async importOriginal => ({
  ...await importOriginal<typeof import('@/offlineEntry')>(),
  supportsOfflineEntry: () => true, installOfflineShell: vi.fn(), removeOfflineShell: vi.fn(),
}))
const source = (file: string) => readFileSync('public/ledger-offline/' + file, 'utf8')
let owner = 7
let stop: (() => void) | undefined
beforeEach(() => {
  vi.stubEnv('PROD', true)
  owner = 7
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.accessToken = 'fixture'
  bindSessionPort({ get userId() { return owner }, get sessionGeneration() { return auth.sessionGeneration },
    accessToken: 'fixture', refresh: async () => false, clearSession() {}, onExpired() {} })
  test.store = memoryDraftDatabase()
  stop = installOfflineAccess(pinia)
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as any)
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [{ id: 'cash', name: '现金', balance: 9876 }] } as any)
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([{ type: 'expense', name: '餐饮', id: 'food' },
    { type: 'income', name: '工资', id: 'salary' }] as any)
})
afterEach(() => {
  stop?.()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

// The public page runs unchanged with a deliberately write-only queue adapter.
async function coldStart(fail = false) {
  const events: Record<string, () => void> = {}
  const submit = vi.fn()
  const element = () => ({ value: '', replaceChildren: vi.fn(), focus: vi.fn(), reset: vi.fn(),
    addEventListener: (name: string, callback: any) => { if (name === 'submit') submit.mockImplementation(callback) },
    querySelector: () => ({ disabled: false }), hidden: true, textContent: '' })
  const fields = Object.fromEntries(['form', '#kind', '#account', '#category', '#remark', '#amount', '#status'].map(key => [key, element()]))
  const reads: string[] = []
  const indexedDB = { open: () => {
    const request: any = { result: { close() {}, transaction() {
      const tx: any = { abort() { tx.aborted = true; tx.onabort() }, objectStore: () => ({
        get(key: string) {
          reads.push(key)
          const read: any = { result: structuredClone(test.store.records.get(key)) }
          queueMicrotask(() => { read.onsuccess(); if (!tx.aborted) tx.oncomplete() })
          return read
        },
        add(value: any, key: string) {
          if (fail || test.store.records.has(key)) tx.abort()
          else test.store.records.set(key, structuredClone(value))
        },
      }) }
      return tx
    } } }
    queueMicrotask(() => request.onsuccess())
    return request
  } }
  runInNewContext(source('entry.js'), { indexedDB, location, localStorage, crypto, Option: function () {},
    window: { addEventListener: (name: string, fn: () => void) => { events[name] = fn } },
    document: { querySelector: (key: string) => fields[key] }, setTimeout: vi.fn(), clearTimeout: vi.fn() })
  await flushPromises()
  function save(amount: string, type = 'expense') {
    fields['#kind'].value = type
    fields['#category'].value = type === 'expense' ? 'food' : 'salary'
    fields['#account'].value = 'cash'
    fields['#amount'].value = amount
    return submit({ preventDefault() {} })
  }
  return { save, fields, events, reads }
}

it('requires consent, stores minimal options, appends multiple records, and requires manual confirmation with original keys', async () => {
  expect((await coldStart()).fields.form.hidden).toBe(true)
  await enableOfflineEntry(() => true)
  expect(test.store.records.get(permissionKey).accounts).toEqual([{ id: 'cash', name: '现金' }])
  const { save, reads, fields } = await coldStart()
  expect(fields.form.hidden).toBe(false)
  for (const bad of ['0', '-1', '1e3', '1.234', '90071992547409.92']) await save(bad)
  await Promise.all([save('0.29'), save('0.29')])
  await save('12.34', 'income')
  expect(new Set(reads)).toEqual(new Set([permissionKey]))
  const queue = offlineQueue(currentQueryIdentity())
  const items = await queue.list()
  expect(items.map(row => row.payload.amount)).toEqual([0.29, 12.34])
  expect(new Set(items.map(row => row.key)).size).toBe(2)
  const send = vi.fn(async p => ({ ...p, id: 'saved', edit_version: 'v1' }))
  for (const row of items) await queue.send(row, () => true, send)
  expect(send).not.toHaveBeenCalled()
  for (const row of items) await queue.send(row, () => true, send, true)
  expect(send.mock.calls.map(([p]) => p.idempotency_key)).toEqual(items.map(row => row.key))
  expect(await queue.list()).toEqual([])
})

it('fails closed on storage failure, restored ledger, owner switch, expiry and logout without deleting drafts', async () => {
  await enableOfflineEntry(() => true)
  const failed = await coldStart(true)
  await failed.save('1')
  expect(failed.fields['#status'].textContent).toContain('失败')
  expect(failed.fields['#amount'].value).toBe('1')
  const page = await coldStart()
  await page.save('3')
  owner = 8
  expect(await offlineAccess(currentQueryIdentity())).toBe(false)
  owner = 7
  const grant = test.store.records.get(permissionKey)
  const key = 'personal-ledger:restoration:v1:' + encodeURIComponent(grant.apiBase + ':7')
  localStorage.setItem(key, 'changed')
  await page.save('2')
  expect(page.fields.form.hidden).toBe(true)
  localStorage.removeItem(key)
  grant.userId = 8
  expect((await coldStart()).fields.form.hidden).toBe(true)
  grant.userId = 7
  vi.spyOn(Date, 'now').mockReturnValueOnce(grant.expires + 1)
  expect(await offlineAccess(currentQueryIdentity())).toBe(false)
  grant.expires = Date.now() - 1
  expect((await coldStart()).fields.form.hidden).toBe(true)
  await enableOfflineEntry(() => true)
  const open = await coldStart()
  useAuthStore().clearSession()
  open.events.storage()
  expect(open.fields.form.hidden).toBe(true)
  expect(localStorage.getItem(permissionKey)).toBeNull()
  expect(await offlineQueue(currentQueryIdentity()).list()).toHaveLength(1)
})

it('rejects a mismatched profile, failed installation and delayed consent after disable or owner change', async () => {
  vi.mocked(authApi.getProfile).mockResolvedValueOnce({ id: 8 } as any)
  await expect(enableOfflineEntry(() => true)).rejects.toThrow()
  vi.mocked(installOfflineShell).mockRejectedValueOnce(Error('install'))
  await expect(enableOfflineEntry(() => true)).rejects.toThrow()
  const pending = enableOfflineEntry(() => true)
  await disableOfflineEntry(true)
  await expect(pending).rejects.toThrow()
  const changed = enableOfflineEntry(() => true)
  owner = 8
  await expect(changed).rejects.toThrow()
  expect(test.store.records.size).toBe(0)
  expect(localStorage.getItem(permissionKey)).toBeNull()
})

it('pins all three assets, rejects SPA fallback and ignores unrelated requests and foreign caches', async () => {
  const base = 'https://ledger.invalid/ledger-offline/'
  const listeners: Record<string, (event: any) => void> = {}
  const put = vi.fn(), remove = vi.fn(), respondWith = vi.fn()
  const fetch = vi.fn(async (url: string) => ({ url, status: 200, arrayBuffer: async () => Buffer.from(source(url.slice(base.length))) }))
  runInNewContext(source('worker.js'), { URL, Response, crypto: webcrypto, fetch,
    caches: { open: async () => ({ put }), match: async () => true, delete: remove,
      keys: async () => ['other', 'personal-ledger:offline-shell:0', 'personal-ledger:offline-shell:3'] },
    self: { location: { href: base + 'worker.js' }, skipWaiting() {},
      addEventListener(name: string, handler: any) { listeners[name] = handler } } })
  const lifecycle = (name: string) => new Promise<void>(resolve => listeners[name]({ waitUntil: resolve }))
  await lifecycle('install')
  expect(put).toHaveBeenCalledTimes(3)
  expect(fetch).toHaveBeenCalledWith(base + 'entry.html', expect.objectContaining({ credentials: 'same-origin', mode: 'same-origin', redirect: 'error' }))
  await lifecycle('activate')
  expect(remove.mock.calls).toEqual([['personal-ledger:offline-shell:0']])
  fetch.mockResolvedValueOnce({ url: base + 'entry.html', status: 200, arrayBuffer: async () => Buffer.from('<html>app</html>') })
  await expect(lifecycle('install')).rejects.toThrow()
  expect(put).toHaveBeenCalledTimes(3)
  const request = (url: string, method = 'GET') => listeners.fetch({ request: { url, method, headers: new Headers() }, respondWith })
  for (const url of ['https://other.invalid/ledger-offline/entry.js', base + 'entry.html?q=1', base + 'api', base + '@vite/client']) request(url)
  request(base + 'entry.html', 'POST')
  expect(respondWith).not.toHaveBeenCalled()
  request(base + 'entry.html')
  expect(respondWith).toHaveBeenCalledOnce()
})

it('does not register in development or replace a foreign worker, and repairs an evicted static shell', async () => {
  const shell = await vi.importActual<typeof import('@/offlineEntry')>('@/offlineEntry')
  const scope = new URL(shell.offlinePath, location.href).href
  const active = { state: 'activated', scriptURL: new URL('/ledger-offline/worker.js', location.href).href,
    addEventListener: vi.fn(), removeEventListener: vi.fn() }
  const registration = { scope, active, unregister: vi.fn() }
  const getRegistration = vi.fn(async () => registration)
  const register = vi.fn(async () => registration)
  const match = vi.fn(async () => true)
  try {
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('navigator', { serviceWorker: { register, getRegistration } })
    vi.stubGlobal('indexedDB', {})
    vi.stubGlobal('caches', { match, delete: vi.fn() })
    vi.stubEnv('PROD', false)
    await expect(shell.installOfflineShell()).rejects.toThrow()
    expect(register).not.toHaveBeenCalled()
    vi.stubEnv('PROD', true)
    getRegistration.mockResolvedValueOnce({ ...registration, active: { ...active, scriptURL: location.origin + '/other.js' } })
    await expect(shell.installOfflineShell()).rejects.toThrow('其他离线应用')
    expect(register).not.toHaveBeenCalled()
    expect(registration.unregister).not.toHaveBeenCalled()
    match.mockResolvedValueOnce(false)
    await shell.installOfflineShell()
    expect(registration.unregister).toHaveBeenCalledOnce()
    expect(register).toHaveBeenCalledWith('/ledger-offline/worker.js', { scope: shell.offlinePath, updateViaCache: 'none' })
    expect(await shell.offlineShellReady()).toBe(true)
    await shell.removeOfflineShell()
    expect(registration.unregister).toHaveBeenCalledTimes(2)
  } finally { vi.unstubAllGlobals() }
})
