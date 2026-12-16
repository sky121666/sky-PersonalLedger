// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { AxiosHeaders } from 'axios'
import { reactive } from 'vue'
import client from '@/platform/http/client'
import { createLedgerQueryClient } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import * as restoration from '@/platform/session/restoration'
import { deferred } from '@/test/componentScript'
import RestoreBackupDialog from './RestoreBackupDialog.vue'
import { createRestoreSession, type RestoreResult } from './restoreSession'

vi.mock('./restoreLock', () => ({ withRestoreLock: async <T>(_key: string, action: () => T) => action() }))

const owner = '/api/v1:7'
const key = 'personal-ledger:restore:v1:' + encodeURIComponent(owner)
const originalAdapter = client.defaults.adapter
afterEach(() => {
  client.defaults.adapter = originalAdapter
  vi.restoreAllMocks()
  localStorage.clear()
})

function fixture() {
  const id = crypto.randomUUID()
  localStorage.setItem(key, JSON.stringify({ id, filename: 'synthetic.json' }))
  const transport = {
    send: vi.fn(),
    check: vi.fn().mockResolvedValue({ operation_id: id, state: 'unknown' }),
    cancel: vi.fn(),
  }
  const open = () => createRestoreSession(localStorage, owner, transport)
  const publish = vi.spyOn(restoration, 'publishLedgerRestoration').mockImplementation(() => {})
  return { id, transport, open, session: open(), publish }
}
const current = () => true

it('requires a second confirmation and posts only the operation ID through the bound client', async () => {
  const { id } = fixture()
  const auth = reactive({
    accessToken: 'fixture', userId: 7, sessionGeneration: 1,
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  bindSessionPort(auth)
  const posts: unknown[] = []
  client.defaults.adapter = async config => {
    if (config.method === 'post') posts.push([config.url, config.data, Reflect.get(config, '_sessionGeneration')])
    const data = config.url === '/auth/profile' ? { id: 7 } : {
      operation_id: id, state: config.method === 'post' ? 'not_committed' : 'unknown',
    }
    return { config, data: { code: 0, data }, headers: new AxiosHeaders(), status: 200, statusText: 'OK' }
  }
  const queryClient = createLedgerQueryClient()
  const view = mount(RestoreBackupDialog, { global: {
    plugins: [[VueQueryPlugin, { queryClient }]],
    stubs: { AppDialog: { template: '<div><slot/><slot name="footer"/></div>' } },
  } })
  const click = async (label: string) => {
    await view.findAll('button').find(button => button.text() === label)!.trigger('click')
    await flushPromises()
  }
  try {
    await flushPromises()
    await click('终止未送达的恢复')
    expect(view.text()).toContain('已经恢复的账本不会撤销')
    await click('返回')
    await click('终止未送达的恢复')
    auth.sessionGeneration++
    await flushPromises()
    expect(view.text()).not.toContain('确认终止')
    await click('核对恢复结果')
    await click('终止未送达的恢复')
    expect(posts).toEqual([])
    await click('确认终止')
    expect(posts).toEqual([[`/restore/${id}/cancel`, undefined, 2]])
    expect(view.text()).toContain('重新选择文件')
    expect(localStorage.getItem(key)).toContain(id)
    await click('重新选择文件')
    expect(localStorage.getItem(key)).toBeNull()
    expect(view.text()).toContain('选择 JSON 备份文件')
    expect(posts).toHaveLength(1)
  } finally { view.unmount(); queryClient.clear() }
})

it.each(['completed', 'committed_pending'] as const)('publishes the actual %s result and keeps the journal', async state => {
  const { session, id, transport, publish } = fixture()
  const outcome = { operation_id: id, state, warnings: ['synthetic warning'] }
  transport.cancel.mockResolvedValue(outcome)
  await session.check()
  await session.cancel(id, current)
  expect(session.result.value).toEqual(outcome)
  expect(publish).toHaveBeenCalledWith(owner, outcome)
  expect(session.canCancel.value).toBe(false)
  expect(localStorage.getItem(key)).toContain(id)
  if (state === 'committed_pending') expect(await session.acknowledge()).toBe(false)
  expect(transport.send).not.toHaveBeenCalled()
})

it.each(['404', 'offline', 'unknown', 'wrong-id', 'malformed'])('keeps the restore blocked after %s', async kind => {
  const { session, id, transport, open } = fixture()
  if (kind === '404' || kind === 'offline') transport.cancel.mockRejectedValue(Error(kind))
  else transport.cancel.mockResolvedValue({
    operation_id: kind === 'wrong-id' ? crypto.randomUUID() : id,
    state: kind === 'wrong-id' ? 'not_committed' : kind,
  })
  await session.cancel(id, current)
  expect(transport.cancel).not.toHaveBeenCalled()
  await session.check()
  await session.cancel(id, current)
  await session.cancel(id, current)
  expect(transport.cancel).toHaveBeenCalledTimes(1)
  expect(await session.acknowledge()).toBe(false)
  expect(open().pending.value?.id).toBe(id)
  await session.start(new File([], 'other.json'))
  expect(transport.send).not.toHaveBeenCalled()
})

it.each(['replaced', 'generation', 'closed'])('rejects concurrent cancellation and ignores a late response when %s', async kind => {
  const { session, id, transport, open } = fixture()
  const other = open()
  const response = deferred<RestoreResult>()
  transport.cancel.mockReturnValue(response.promise)
  await Promise.all([session.check(), other.check()])
  let valid = true
  const first = session.cancel(id, () => valid)
  await Promise.all([session.cancel(id, current), other.cancel(id, current), session.check()])
  expect(transport.cancel).toHaveBeenCalledTimes(1)
  if (kind === 'replaced') localStorage.setItem(key, JSON.stringify({ id: crypto.randomUUID(), filename: 'new.json' }))
  if (kind === 'generation') valid = false
  if (kind === 'closed') session.invalidate()
  const saved = localStorage.getItem(key)
  response.resolve({ operation_id: id, state: 'not_committed' })
  await first
  expect(await session.acknowledge()).toBe(false)
  expect(localStorage.getItem(key)).toBe(saved)
  expect(transport.send).not.toHaveBeenCalled()
})

it('checks the journal again after a delayed lock completion before posting', async () => {
  const { id, transport } = fixture()
  const replacement = JSON.stringify({ id: crypto.randomUUID(), filename: 'new.json' })
  const session = createRestoreSession(localStorage, owner, transport, async (_key, action) => {
    const claimed = action()
    localStorage.setItem(key, replacement)
    return claimed
  })
  await session.check()
  await session.cancel(id, current)
  expect(transport.cancel).not.toHaveBeenCalled()
  expect(localStorage.getItem(key)).toBe(replacement)
  expect(session.result.value).toBeNull()
})

it('does not authorize termination from a locally inferred unknown after network loss', async () => {
  const { transport, open } = fixture()
  localStorage.removeItem(key)
  transport.send.mockRejectedValue(Error('lost'))
  transport.check.mockRejectedValue(Error('offline'))
  const session = open()
  await session.start(new File([], 'synthetic.json'))
  expect(session.result.value?.state).toBe('unknown')
  expect(session.canCancel.value).toBe(false)
  await session.cancel(session.pending.value!.id, current)
  expect(transport.cancel).not.toHaveBeenCalled()
  expect(transport.send).toHaveBeenCalledTimes(1)
})
