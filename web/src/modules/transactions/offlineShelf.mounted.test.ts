// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity, ledgerQueryClient } from '@/platform/query'
import { useAuthStore } from '@/stores/auth'
import { authApi } from '@/modules/identity'
import { accountApi } from '@/modules/accounts'
import { categoryApi, tagApi } from '@/modules/classification'
import { familyApi } from '@/modules/family'
import { memoryDraftDatabase } from '@/test/draftDatabase'
import { transactionApi } from './api'
import { createDraftRepository } from './drafts'
import TransactionDraftShelf from './TransactionDraftShelf.vue'
import { offlineQueue } from './offlineQueue'
import TransactionDialog from './TransactionDialog.vue'

const fixtures = vi.hoisted(() => ({ database: null as any }))
vi.mock('@/modules/transactions/draftDatabase', () => ({
  transactionDraftDatabase: {
    read: (...args: any[]) => fixtures.database.read(...args),
    scan: (...args: any[]) => fixtures.database.scan(...args),
    change: (...args: any[]) => fixtures.database.change(...args),
    changeMany: (...args: any[]) => fixtures.database.changeMany(...args),
  },
}))
vi.mock('@/design-system/components/AppDialog.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({
    props: ['title', 'busy'], emits: ['close'],
    template: '<section><h2>{{ title }}</h2><button type="button" data-close @click="$emit(\'close\')">关闭</button><slot /><footer><slot name="footer" /></footer></section>',
  }) }
})

const disposals: (() => void)[] = []
beforeEach(() => {
  setActivePinia(createPinia())
  const auth = useAuthStore()
  auth.accessToken = 'fixture'
  bindSessionPort({ userId: 7, accessToken: 'fixture', get sessionGeneration() { return auth.sessionGeneration },
    refresh: async () => false, clearSession() {}, onExpired() {} })
  fixtures.database = memoryDraftDatabase().database
  sessionStorage.clear()
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as any)
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [{ id: 'cash', name: '现金' }], total_assets: 0, total_liabilities: 0, net_assets: 0 } as any)
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([{ id: 'food', name: '餐饮', type: 'expense', icon: '', color: '' }] as any)
  vi.spyOn(tagApi, 'list').mockResolvedValue([])
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue([])
  vi.spyOn(transactionApi, 'create').mockImplementation(async payload => ({ ...payload, id: 'created', edit_version: 'v1' }) as any)
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

it('saves twice offline, remounts the shelf, syncs on reconnect and leaves an unsubmitted draft alone', async () => {
  let connected = true
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => connected)
  const global = {
    plugins: [ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }] as [typeof VueQueryPlugin, { queryClient: typeof ledgerQueryClient }]],
    stubs: { FileUpload: true, DynamicIcon: true },
  }
  const first = mount(TransactionDraftShelf, { global })
  await flushPromises()
  connected = false
  window.dispatchEvent(new Event('offline'))
  const smart = vi.fn()
  const editor = mount(TransactionDialog, { props: { visible: true, onSmart: smart }, global })
  disposals.push(() => editor.unmount())
  await flushPromises()
  for (const amount of ['12.34', '0.29']) {
    await editor.get('#transaction-amount').setValue(amount)
    await editor.get('[aria-label="选择餐饮分类"]').trigger('click')
    await editor.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(editor.emitted('update:visible')).toContainEqual([false])
    expect(editor.emitted('success')).toBeUndefined()
    await editor.setProps({ visible: false })
    await editor.setProps({ visible: true })
    await flushPromises()
  }
  await editor.get('#transaction-amount').setValue('88')
  await flushPromises()
  await editor.get('[aria-label="智能快记"]').trigger('click')
  await flushPromises()
  expect(smart).toHaveBeenCalledOnce()
  expect(first.text()).toContain('2 笔待同步')
  expect(transactionApi.create).not.toHaveBeenCalled()
  first.unmount()
  const shelf = mount(TransactionDraftShelf, { global })
  disposals.push(() => shelf.unmount())
  await flushPromises()
  expect(shelf.text()).toContain('2 笔待同步')
  const queue = offlineQueue(currentQueryIdentity())
  const entries = await queue.list()
  connected = true
  window.dispatchEvent(new Event('online'))
  await flushPromises()
  expect(vi.mocked(transactionApi.create).mock.calls.map(([params]) => params)).toEqual(entries.map(item => item.payload))
  expect(await queue.list()).toEqual([])
  expect((await createDraftRepository(7).read(null))?.form.amount).toBe('88')
})

it('keeps cold-start records for explicit review, then submits only the selected original request', async () => {
  const queue = offlineQueue(currentQueryIdentity())
  const entries = ['早餐', '晚餐'].map(remark => ({ ...queue.prepare({ type: 'expense', amount: 0.29,
    account_id: 'cash', category_id: 'food', transaction_date: new Date().toISOString(), remark }, ''), review: true as const }))
  for (const entry of entries) await fixtures.database.change(queue.prefix + entry.key, () => ({ value: entry }))
  const shelf = mount(TransactionDraftShelf, { global: {
    plugins: [ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]],
  } })
  disposals.push(() => shelf.unmount())
  await flushPromises()
  window.dispatchEvent(new Event('online'))
  await flushPromises()
  expect(shelf.text()).toContain('2 笔待核对')
  expect(transactionApi.create).not.toHaveBeenCalled()
  await shelf.get('button[aria-haspopup="dialog"]').trigger('click')
  expect(shelf.text()).toContain('现金 · 餐饮')
  expect(shelf.text()).toContain('确认补传')
  await shelf.get('section button:not([data-close])').trigger('click')
  await flushPromises()
  expect(transactionApi.create).toHaveBeenCalledOnce()
  expect(vi.mocked(transactionApi.create).mock.calls[0][0]).toEqual(entries[0].payload)
  expect(await queue.list()).toEqual([entries[1]])
})
