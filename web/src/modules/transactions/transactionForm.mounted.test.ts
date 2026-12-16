// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import UForm from '@nuxt/ui/components/Form.vue'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity, ledgerQueryClient } from '@/platform/query'
import { transactionQueries } from './queries'
import { useAuthStore } from '@/stores/auth'
import { authApi } from '@/modules/identity'
import { accountApi } from '@/modules/accounts'
import { categoryApi, tagApi } from '@/modules/classification'
import { familyApi } from '@/modules/family'
import { memoryDraftDatabase } from '@/test/draftDatabase'
import { deferred } from '@/test/componentScript'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { toast } from '@/composables/useToast'
import { transactionApi, type TransactionDetail } from './api'
import { fileApi } from './fileApi'
import { createDraftRepository } from './drafts'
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
  bindSessionPort({ userId: 7, accessToken: 'fixture', get sessionGeneration() { return auth.sessionGeneration },
    refresh: async () => false, clearSession() {}, onExpired() {} })
  fixtures.database = memoryDraftDatabase().database
  sessionStorage.clear()
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as any)
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [{ id: 'cash', name: '现金' }], total_assets: 0, total_liabilities: 0, net_assets: 0 } as any)
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([{ id: 'food', name: '餐饮', type: 'expense', icon: '', color: '' }] as any)
  vi.spyOn(tagApi, 'list').mockResolvedValue([])
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue([])
  vi.spyOn(transactionApi, 'create').mockResolvedValue({ id: 'created' } as any)
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function editor(editId: string | null = null) {
  const wrapper = mount(TransactionDialog, {
    props: { visible: true, editId }, attachTo: document.body,
    global: {
      plugins: [ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]],
      stubs: { FileUpload: true, DynamicIcon: true },
    },
  })
  disposals.push(() => wrapper.unmount())
  await flushPromises()
  return wrapper
}

describe('real transaction editor UForm and module schema', () => {
  it('moves from amount to the frequent or selected category without submitting', async () => {
    vi.mocked(categoryApi.getList).mockResolvedValue([
      { id: 'food', name: '餐饮', type: 'expense' }, { id: 'taxi', name: '交通', type: 'expense' },
    ] as any)
    ledgerQueryClient.setQueryData(transactionQueries.list(currentQueryIdentity(), { page_size: 20 }).queryKey, {
      list: [{ category_id: 'food', source: 'system' }, { category_id: 'food', source: 'lending' }, { category_id: 'taxi', type: 'expense' }],
    })
    const wrapper = await editor()
    const amount = wrapper.get<HTMLInputElement>('#transaction-amount')
    expect(amount.attributes('inputmode')).toBe('decimal')
    await amount.setValue('20.55')
    await amount.trigger('keydown.enter')
    expect(document.activeElement).toBe(wrapper.get('[aria-label="选择交通分类"]').element)
    const food = wrapper.get('[aria-label="选择餐饮分类"]')
    await food.trigger('click')
    amount.element.focus()
    await amount.trigger('keydown.enter')
    expect(document.activeElement).toBe(food.element)
    expect(amount.element.value).toBe('20.55')
    expect(transactionApi.create).not.toHaveBeenCalled()
  })

  it('keeps the decimal text intact and prevents a held Enter from selecting a category', async () => {
    const wrapper = await editor()
    const amount = wrapper.get<HTMLInputElement>('#transaction-amount')
    await amount.setValue('27.50')
    amount.element.focus()
    await amount.trigger('keydown.enter', { isComposing: true })
    expect(document.activeElement).toBe(amount.element)
    await amount.trigger('keydown.enter')
    const category = wrapper.get('[aria-label="选择餐饮分类"]').element
    expect(document.activeElement).toBe(category)
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true, bubbles: true })
    category.dispatchEvent(held)
    expect(held.defaultPrevented).toBe(true)
    expect(amount.element.value).toBe('27.50')
    expect(transactionApi.create).not.toHaveBeenCalled()
  })

  it('returns focus to a malformed pasted amount without saving a numeric prefix', async () => {
    const wrapper = await editor()
    const amount = wrapper.get<HTMLInputElement>('#transaction-amount')
    await amount.setValue('12.345')
    await wrapper.get('[aria-label="选择餐饮分类"]').trigger('click')
    wrapper.get<HTMLButtonElement>('button[type="submit"]').element.focus()
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(document.activeElement).toBe(amount.element)
    expect(amount.attributes('aria-invalid')).toBe('true')
    expect(amount.element.value).toBe('12.345')
    expect(transactionApi.create).not.toHaveBeenCalled()
  })

  it('does not reclaim focus when initial loading finishes after a user action', async () => {
    const profile = deferred<any>()
    vi.mocked(authApi.getProfile).mockReturnValueOnce(profile.promise)
    const wrapper = await editor()
    const close = wrapper.get<HTMLButtonElement>('[data-close]').element
    close.focus()
    profile.resolve({ id: 7 })
    await flushPromises()
    expect(wrapper.get('fieldset').attributes('disabled')).toBeUndefined()
    expect(document.activeElement).toBe(close)
  })

  it('shows schema errors without changing input and submits the existing decimal payload after correction', async () => {
    const wrapper = await editor()
    expect(wrapper.findComponent(UForm).exists()).toBe(true)
    await wrapper.get('#transaction-amount').setValue('12.34')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('请选择分类')
    expect((wrapper.get('#transaction-amount').element as HTMLInputElement).value).toBe('12.34')
    expect(transactionApi.create).not.toHaveBeenCalled()
    await wrapper.findAll('button').find(button => button.text() === '餐饮')!.trigger('click')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(transactionApi.create).toHaveBeenCalledTimes(1)
    expect(vi.mocked(transactionApi.create).mock.calls[0]![0]).toEqual(expect.objectContaining({
      amount: 12.34, account_id: 'cash', category_id: 'food', idempotency_key: expect.any(String),
    }))
    expect(wrapper.emitted('success')).toHaveLength(1)
  })

  it('keeps dirty input through explicit draft close and reopen', async () => {
    const wrapper = await editor()
    await wrapper.get('#transaction-amount').setValue('27.50')
    await wrapper.get('[data-close]').trigger('click')
    expect(wrapper.text()).toContain('放弃未保存的修改')
    const keepDraft = wrapper.findAll('button').find(button => button.text() === '保留草稿并关闭')!
    await vi.waitFor(() => expect((keepDraft.element as HTMLButtonElement).disabled).toBe(false))
    const discard = wrapper.findAll('button').find(button => button.text() === '放弃修改')!
    keepDraft.element.click()
    discard.element.click()
    await flushPromises()
    expect(wrapper.emitted('update:visible')).toContainEqual([false])
    expect(wrapper.emitted('update:visible')).toHaveLength(1)
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ visible: true })
    await flushPromises()
    expect(Number((wrapper.get('#transaction-amount').element as HTMLInputElement).value)).toBe(27.5)
    expect(wrapper.get<HTMLInputElement>('#transaction-amount').element.value).toBe('27.50')
    expect(transactionApi.create).not.toHaveBeenCalled()
  })

  it('disables duplicate submission and reuses the exact unknown request after reopening', async () => {
    const unknown = deferred<any>()
    vi.mocked(transactionApi.create).mockReturnValueOnce(unknown.promise).mockResolvedValueOnce({ id: 'created-once' } as any)
    const wrapper = await editor()
    await wrapper.get('#transaction-amount').setValue('9.99')
    await wrapper.findAll('button').find(button => button.text() === '餐饮')!.trigger('click')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined()
    expect(wrapper.get('footer [role="status"]').text()).toBe('保存中…')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(transactionApi.create).toHaveBeenCalledTimes(1)
    unknown.reject(Error('response lost after commit'))
    await flushPromises()
    expect(wrapper.get('footer [role="alert"]').text()).toContain('response lost after commit')
    await wrapper.get('[data-close]').trigger('click')
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ visible: true })
    await flushPromises()
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(transactionApi.create).toHaveBeenCalledTimes(2)
    expect(vi.mocked(transactionApi.create).mock.calls[1]![0]).toEqual(vi.mocked(transactionApi.create).mock.calls[0]![0])
    expect(wrapper.emitted('success')).toHaveLength(1)
  })

  it.each([404, 409])('retains the original create payload and draft after session renewal HTTP %s', async status => {
    const error = new SessionUnavailableError(status)
    const reportError = vi.spyOn(toast, 'error').mockReturnValue(0)
    vi.mocked(transactionApi.create).mockRejectedValueOnce(error).mockResolvedValue({ id: 'confirmed-once' } as TransactionDetail)
    const wrapper = await editor()
    await wrapper.get('#transaction-amount').setValue('12.34')
    await wrapper.get('#transaction-remark').setValue('original intent')
    await wrapper.findAll('button').find(button => button.text() === '餐饮')!.trigger('click')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    const originalPayload = structuredClone(vi.mocked(transactionApi.create).mock.calls[0]![0])
    expect(originalPayload).toMatchObject({
      amount: 12.34, category_id: 'food', account_id: 'cash', remark: 'original intent',
      idempotency_key: expect.any(String),
    })
    const repository = createDraftRepository(7, fixtures.database)
    const pending = await repository.journal.read()
    expect(pending).toMatchObject({ key: originalPayload.idempotency_key, attempt: 1, payload: originalPayload })
    expect(await repository.read(null)).toMatchObject({
      form: { amount: '12.34', category_id: 'food', remark: 'original intent' },
    })
    expect(reportError).toHaveBeenCalledWith(error.message)
    expect(wrapper.emitted('success')).toBeUndefined()
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-close]').trigger('click')
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ visible: true })
    await flushPromises()
    expect((wrapper.get('#transaction-amount').element as HTMLInputElement).value).toBe('12.34')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(transactionApi.create).toHaveBeenCalledTimes(2)
    expect(vi.mocked(transactionApi.create).mock.calls[1]![0]).toEqual(originalPayload)
    expect(await repository.journal.read()).toBeNull()
    expect(wrapper.emitted('success')).toHaveLength(1)
  })

  it.each([404, 409])('preserves the edit draft and original version after session renewal HTTP %s', async status => {
    const detail: TransactionDetail = {
      id: 'fixture-transaction', user_id: 7, type: 'expense', amount: 10,
      account_id: 'cash', category_id: 'food', to_account_id: null,
      transaction_date: '2026-11-04T10:00:00+08:00',
      remark: 'original', images: '["kept.png"]', tags: '[]', source: 'manual',
      created_at: '2026-11-04T10:00:00+08:00', updated_at: '2026-11-04T10:00:00+08:00',
      edit_version: 'fixture-version-A',
    }
    const error = new SessionUnavailableError(status)
    const reportError = vi.spyOn(toast, 'error').mockReturnValue(0)
    const cleanup = vi.spyOn(fileApi, 'delete').mockResolvedValue({ message: 'fixture deleted' })
    const getById = vi.spyOn(transactionApi, 'getById').mockResolvedValue(detail)
    const update = vi.spyOn(transactionApi, 'update').mockRejectedValueOnce(error).mockResolvedValue(detail)
    const wrapper = await editor(detail.id)
    await wrapper.get('#transaction-amount').setValue('12.34')
    await wrapper.get('#transaction-remark').setValue('unsaved note')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]![1]).toMatchObject({ amount: 12.34, remark: 'unsaved note', expected_revision: 'fixture-version-A' })
    expect(reportError).toHaveBeenCalledWith(error.message)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect((wrapper.get('#transaction-remark').element as HTMLInputElement).value).toBe('unsaved note')
    const repository = createDraftRepository(7, fixtures.database)
    expect(await repository.read(detail.id)).toMatchObject({
      form: { amount: '12.34', remark: 'unsaved note', images: '["kept.png"]' },
      editVersion: 'fixture-version-A', editConflict: '', originalImages: '["kept.png"]',
    })
    expect(wrapper.emitted('success')).toBeUndefined()
    expect(cleanup).not.toHaveBeenCalled()
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledTimes(2)
    expect(update.mock.calls[1]![1]).toEqual(update.mock.calls[0]![1])
    expect(getById).toHaveBeenCalledTimes(1)
    expect(await repository.read(detail.id)).toBeNull()
    expect(wrapper.emitted('success')).toHaveLength(1)
    expect(cleanup).not.toHaveBeenCalled()
  })
})
