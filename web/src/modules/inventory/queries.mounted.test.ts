// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient, currentQueryIdentity, invalidateLedgerChange } from '@/platform/query'
import { deferred } from '@/test/componentScript'
import { inventoryApi } from './api'
import { useInventoryData } from './queries'
import { useInventoryCommands } from './commands'

const session = reactive({ userId: 7 as number | null, sessionGeneration: 2 })
const disposals: (() => void)[] = []
beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 2
  bindSessionPort({
    accessToken: 'fixture', get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  vi.spyOn(inventoryApi, 'list').mockResolvedValue({ categories: [], items: [] })
  vi.spyOn(inventoryApi, 'initialize').mockResolvedValue({ categories: [], items: [] })
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.restoreAllMocks()
})

function host() {
  const client = createLedgerQueryClient()
  let commands!: ReturnType<typeof useInventoryCommands>
  const wrapper = mount(defineComponent({
    setup() {
      const inventory = useInventoryData()
      commands = useInventoryCommands()
      return () => h('div', inventory.data.value.items.map(item => item.name).join(',') || 'empty')
    },
  }), { global: { plugins: [[VueQueryPlugin, { queryClient: client }]] } })
  disposals.push(() => { wrapper.unmount(); client.clear(); client.unmount() })
  return { client, wrapper, get commands() { return commands } }
}

it('blocks anonymous inventory reads and commands until owner resolution', async () => {
  session.userId = null
  const view = host()
  await flushPromises()
  expect(inventoryApi.list).not.toHaveBeenCalled()
  await expect(view.commands.initialize()).rejects.toThrow('当前用户尚未确认')
  expect(inventoryApi.initialize).not.toHaveBeenCalled()
  session.userId = 7
  await flushPromises()
  expect(inventoryApi.list).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ _sessionGeneration: 2, signal: expect.any(AbortSignal) }))
})

it('updates the inventory observer after external invalidation', async () => {
  const view = host()
  await flushPromises()
  vi.mocked(inventoryApi.list).mockResolvedValue({ categories: [], items: [{
    id: 'fixture', name: '外部新增物品', spec: '', category_id: null, appearance: null, archived: false,
    version: 1, batches: [], barcode: '', need_restock: false, created_at: '', updated_at: '',
  }] })
  await invalidateLedgerChange(view.client, currentQueryIdentity(), { kind: 'inventory' })
  await flushPromises()
  expect(view.wrapper.text()).toBe('外部新增物品')
})

it('cancels the old owner read and ignores its eventual response after a generation change', async () => {
  const previous = deferred<{ categories: []; items: [] }>()
  vi.mocked(inventoryApi.list).mockReturnValueOnce(previous.promise)
  const view = host()
  await flushPromises()
  const signal = vi.mocked(inventoryApi.list).mock.calls[0]?.[0]?.signal
  session.userId = 8
  session.sessionGeneration++
  await flushPromises()
  expect(signal?.aborted).toBe(true)
  expect(inventoryApi.list).toHaveBeenCalledTimes(2)
  previous.resolve({ categories: [], items: [] })
  await flushPromises()
  expect(view.wrapper.text()).toBe('empty')
  expect(inventoryApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ _sessionGeneration: 3 }))
})
