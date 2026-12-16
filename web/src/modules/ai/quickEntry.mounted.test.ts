// @vitest-environment happy-dom
import { transactionDraftDatabase as db } from '@/platform/storage/ledgerDatabase'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient } from '@/platform/query'
import { generatedRequest } from '@/platform/http/generatedRequest'
import { transactionCommands } from '@/modules/transactions'
import { toast } from '@/composables/useToast'
import { readImage } from './quickEntry'
import QuickEntryDialog from './QuickEntryDialog.vue'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/platform/http/generatedRequest', () => ({ generatedRequest: vi.fn() }))
vi.mock('@/modules/transactions', () => ({ transactionCommands: { create: vi.fn() } }))
vi.mock('@/modules/accounts', () => ({ useAccounts: () => state({ list: [{ id: 'a', name: '现金', is_archived: false },
  { id: 'b', name: '银行卡', is_archived: false }, { id: 'hidden', name: '旧卡', is_archived: true }] }) }))
vi.mock('@/modules/classification', () => ({ useCategories: () => state([{ id: 'c', type: 'expense', name: '餐饮' }, { id: 'd', type: 'expense', name: '购物' }]) }))
vi.mock('@/composables/useToast', () => ({ toast: { success: vi.fn() } }))
vi.mock('./api', () => ({ aiApi: { listProviders: async () => [
  { id: 'p', name: '测试服务', enabled: true, model: '示例模型', base_url: '', provider_type: 'test' },
  { id: 'off', name: '停用服务', enabled: false, model: '示例模型', base_url: '', provider_type: 'test' },
] } }))
function state(value: unknown) {
  return { data: { value }, isError: { value: false }, isPending: { value: false }, isFetching: { value: false } }
}

const item = { type: 'expense', account_id: 'a', amount: '1.01', transaction_date: '2026-02-01', category_id: 'c',
  currency: 'CNY', confidence: 1, auto_eligible: true, duplicate: false, warnings: [], entry_key: 'key-1', remark: '餐费' }
const post = vi.mocked(generatedRequest)
const create = vi.mocked(transactionCommands.create)
let dispose: () => void
const records = new Map<string, unknown>()
beforeEach(() => {
  records.clear()
  vi.spyOn(db, 'read').mockImplementation(async key => structuredClone(records.get(key)))
  vi.spyOn(db, 'change').mockImplementation(async (key, update) => {
    const next = update(structuredClone(records.get(key)))
    records.set(key, structuredClone(next.value))
    return next.result
  })
})
afterEach(() => { dispose?.(); vi.restoreAllMocks(); vi.resetAllMocks() })

async function openDialog(generation = 7, userId = 1) {
  const session = reactive({ userId, sessionGeneration: generation, accessToken: null, refresh: vi.fn(), onExpired: vi.fn(), clearSession: vi.fn() })
  bindSessionPort(session)
  const wrapper = mount(QuickEntryDialog, {
    props: { open: true },
    global: {
      plugins: [[VueQueryPlugin, { queryClient: createLedgerQueryClient() }]],
      stubs: { AppDialog: { template: '<div><slot/><slot name="footer"/></div>' } },
    },
  })
  dispose = () => wrapper.unmount()
  await flushPromises()
  const click = (label: string) => wrapper.findAll('button').find(b => b.text() === label)!.trigger('click')
  return { wrapper, click, session }
}

async function setup(auto = false) {
  const { wrapper, click, session } = await openDialog()
  expect(wrapper.text()).not.toContain('停用服务')
  const [provider, account] = wrapper.findAll('select')
  expect(provider!.element.value).toBe('')
  await provider!.setValue('p')
  await account!.setValue('a')
  await click('文字')
  await wrapper.get('textarea').setValue('午餐 1.01')
  const checkbox = wrapper.get('input[type=checkbox]')
  expect((checkbox.element as HTMLInputElement).checked).toBe(false)
  if (auto) {
    await checkbox.setValue(true)
    await wrapper.get('input[inputmode=decimal]').setValue('2')
  }
  const submit = () => wrapper.get('form').trigger('submit')
  return { wrapper, submit, session, click }
}

describe('quick entry dialog', () => {
  it('probes only on demand without sending the input and waits for confirmation by default', async () => {
    const { wrapper, submit, click } = await setup()
    expect(post).not.toHaveBeenCalled()
    post.mockResolvedValueOnce({ code: 0, data: { supported: false, kind: 'text', model: '示例模型' } })
    await click('测试文字能力')
    await flushPromises()
    expect(post.mock.calls[0]![0].data).toEqual({ provider_id: 'p', kind: 'text' })
    expect(wrapper.text()).toContain('暂不支持')
    post.mockResolvedValueOnce({ code: 0, data: item })
    await submit()
    await flushPromises()
    expect(post.mock.calls[1]![0].data).toEqual({ provider_id: 'p', account_id: 'a', text: '午餐 1.01' })
    expect(create).not.toHaveBeenCalled()
    await wrapper.get('.amount').setValue('1.12')
    create.mockRejectedValueOnce(Object.assign(Error('金额错误'), { status: 422 }))
    await submit()
    await flushPromises()
    expect(wrapper.text()).toContain('金额错误')
    expect((wrapper.get('.amount').element as HTMLInputElement).value).toBe('1.12')
  })
  it('prevents double submission and retries lost writes with the same content and key', async () => {
    const { wrapper, submit, click } = await setup(true)
    post.mockResolvedValueOnce({ code: 0, data: item })
    create.mockRejectedValueOnce(Error('timeout'))
    await Promise.all([submit(), submit()])
    await flushPromises()
    expect(post).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('未能确认')
    expect(wrapper.find('form').exists()).toBe(false)
    create.mockResolvedValueOnce({ ...item, id: 'tx', amount: 1.01 } as unknown as Awaited<ReturnType<typeof create>>)
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(wrapper.text()).toContain('未能确认')
    await click('原样重试')
    await flushPromises()
    expect(create.mock.calls[0]![1].idempotency_key).toBe('key-1')
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })
  it('clears input and automatic consent on close, ignoring the previous recognition', async () => {
    const { wrapper, submit, click } = await setup(true)
    let resolve!: (value: unknown) => void
    post.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await submit()
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    resolve({ code: 0, data: item })
    await flushPromises()
    expect(create).not.toHaveBeenCalled()
    expect((wrapper.get('input[type=checkbox]').element as HTMLInputElement).checked).toBe(false)
    await click('文字')
    expect(wrapper.get('textarea').element.value).toBe('')
  })
  it('blocks duplicates even on explicit submit', async () => {
    const { wrapper, submit } = await setup(true)
    post.mockResolvedValueOnce({ code: 0, data: { ...item, duplicate: true } })
    await submit()
    await flushPromises()
    await submit()
    expect(wrapper.text()).toContain('可能已记过')
    expect(create).not.toHaveBeenCalled()
  })
  it('keeps input on recognition failure and ignores a late result after session change', async () => {
    const { wrapper, submit, session } = await setup(true)
    post.mockRejectedValueOnce(Error('超时'))
    await submit()
    await flushPromises()
    expect(wrapper.text()).toContain('超时')
    expect(wrapper.get('textarea').element.value).toBe('午餐 1.01')
    let resolve!: (value: unknown) => void
    post.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await submit()
    session.sessionGeneration++
    resolve({ code: 0, data: item })
    await flushPromises()
    expect(create).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })
  it('handles pasted screenshots locally until submission and excludes hidden text', async () => {
    const { wrapper, submit } = await setup()
    const image = new File([new Uint8Array([255, 216, 255, 224])], 'fixture.jpg', { type: 'image/jpeg' })
    await wrapper.get('form').trigger('paste', { clipboardData: { files: [image] } })
    await vi.waitFor(() => expect(wrapper.find('img').exists()).toBe(true))
    expect(post).not.toHaveBeenCalled()
    post.mockResolvedValueOnce({ code: 0, data: item })
    await submit()
    expect(post.mock.calls[0]![0].data).toEqual({ provider_id: 'p', account_id: 'a', image_data_url: 'data:image/jpeg;base64,/9j/4A==' })
    await expect(readImage(new File(['fake'], 'test.png', { type: 'image/png' }))).rejects.toThrow('格式')
    await expect(readImage(new File([new ArrayBuffer(4194305)], 'large.jpg', { type: 'image/jpeg' }))).rejects.toThrow('4 MiB')
  })
})

const suggestion = { source: 'remembered', account_id: 'b', category_id: 'd', count: 1 }
const saved = { ...item, amount: 1.01, id: 'tx', user_id: 1 } as unknown as Awaited<ReturnType<typeof create>>
async function review(changes: object = {}) {
  const context = await setup(true)
  post.mockResolvedValueOnce({ code: 0, data: { ...item, suggestion, ...changes } })
  await context.submit()
  await flushPromises()
  expect(create).not.toHaveBeenCalled()
  return context
}

describe('merchant preferences', () => {
  it('requires a tap to use the suggestion and remembers the original merchant only after confirmation', async () => {
    const { wrapper, submit } = await review()
    expect(wrapper.get('.suggestion').text()).toContain('银行卡 · 购物')
    expect(wrapper.findAll('select').map(s => s.element.value)).toEqual(['expense', 'c', 'a'])
    await wrapper.get('.suggestion button').trigger('click')
    expect(wrapper.findAll('select').map(s => s.element.value)).toEqual(['expense', 'd', 'b'])
    await wrapper.get('input[type=checkbox]').setValue(true)
    await wrapper.get('input:not([type]):not(.amount)').setValue('工作午餐')
    let resolve!: (value: typeof saved) => void
    create.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    post.mockResolvedValueOnce({ code: 0, data: { remembered: true } })
    await submit()
    await flushPromises()
    expect(post).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0]![1]).toMatchObject({ account_id: 'b', category_id: 'd', idempotency_key: item.entry_key })
    resolve({ ...saved, account_id: 'b', category_id: 'd', remark: '工作午餐' })
    await flushPromises()
    expect(post.mock.calls[1]![0]).toMatchObject({ url: '/ai/quick-entry/merchant', method: 'POST' })
    expect(post.mock.calls[1]![0].data).toEqual({ action: 'remember', merchant: '餐费', type: 'expense', account_id: 'b', category_id: 'd' })
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })
  it('accepts independent corrections and keeps a confirmed write final on preference failure', async () => {
    const { wrapper, submit } = await review({ suggestion: { ...suggestion, source: 'history', count: 2 } })
    expect(wrapper.text()).not.toContain('忘记')
    await wrapper.findAll('select')[2]!.setValue('b')
    await wrapper.get('input[type=checkbox]').setValue(true)
    create.mockResolvedValueOnce({ ...saved, account_id: 'b' })
    post.mockResolvedValueOnce({ code: 0, data: { remembered: false } })
    await submit()
    await flushPromises()
    expect(post.mock.calls[1]![0].data).toMatchObject({ account_id: 'b', category_id: 'c' })
    expect(toast.success).toHaveBeenCalledWith('已记账，商户偏好未保存')
    expect(wrapper.text()).not.toContain('原样重试')
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })
  it('only removes an explicit preference after a verified forget response', async () => {
    const { wrapper, click, submit } = await review()
    post.mockResolvedValueOnce({ code: 0, data: { remembered: true } })
    await click('忘记')
    await flushPromises()
    expect(wrapper.text()).toContain('未能确认已忘记')
    expect(post.mock.calls[1]![0].data).toEqual({ action: 'forget', merchant: '餐费', type: 'expense' })
    post.mockResolvedValueOnce({ code: 0, data: { remembered: false } })
    await click('忘记')
    await flushPromises()
    expect(wrapper.find('.suggestion').exists()).toBe(false)
    create.mockResolvedValueOnce(saved)
    await submit()
    await flushPromises()
    expect(post).toHaveBeenCalledTimes(3)
  })
  it.each(['close', 'switch'])('ignores a successful late transaction after %s', async mode => {
    const { wrapper, submit, session } = await review()
    await wrapper.get('input[type=checkbox]').setValue(true)
    let resolve!: (value: typeof saved) => void
    create.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await submit()
    await flushPromises()
    if (mode === 'close') await wrapper.setProps({ open: false })
    else session.sessionGeneration++
    resolve(saved)
    await flushPromises()
    expect(post).toHaveBeenCalledTimes(1)
    expect(toast.success).not.toHaveBeenCalled()
  })
  it.each([{ user_id: 2 }, { idempotency_key: 'unrelated' }])('does not remember on an unverified result %j or its retry', async mismatch => {
    const { wrapper, submit, click } = await review()
    await wrapper.get('input[type=checkbox]').setValue(true)
    create.mockResolvedValueOnce({ ...saved, ...mismatch }).mockResolvedValueOnce(saved)
    await submit()
    await flushPromises()
    await click('原样重试')
    await flushPromises()
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
    expect(post).toHaveBeenCalledTimes(1)
  })
  it('does not let a suggestion bypass the original account check', async () => {
    const { wrapper, submit } = await review({ account_id: 'b' })
    expect(wrapper.text()).toContain('识别账户与所选账户不符')
    await submit()
    expect(create).not.toHaveBeenCalled()
  })
  it('never adopts archived accounts or automatically posts a conflicting recommendation', async () => {
    const { wrapper } = await review({ suggestion: { ...suggestion, account_id: 'hidden' } })
    expect(wrapper.find('.suggestion').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('旧卡')
  })
})

describe('pending merchant requests', () => {
  it('locks a confirmed transaction until the preference settles and ignores late feedback', async () => {
    const { wrapper, submit, session } = await review()
    await wrapper.get('input[type=checkbox]').setValue(true)
    create.mockResolvedValueOnce(saved)
    let resolve!: (value: unknown) => void
    post.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await submit()
    await flushPromises()
    expect(wrapper.text()).toContain('已记账，正在保存偏好')
    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.findAll('button').every(button => button.element.disabled)).toBe(true)
    session.sessionGeneration++
    resolve({ code: 0, data: { remembered: true } })
    await flushPromises()
    expect(toast.success).not.toHaveBeenCalled()
    expect(create).toHaveBeenCalledTimes(1)
  })
  it('ignores a late forget response on close and prevents simultaneous submission', async () => {
    const { wrapper, click, submit } = await review()
    let resolve!: (value: unknown) => void
    post.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await click('忘记')
    await submit()
    expect(create).not.toHaveBeenCalled()
    await wrapper.setProps({ open: false })
    expect(post.mock.calls[1]![1]?.signal?.aborted).toBe(true)
    resolve({ code: 0, data: { remembered: false } })
    await flushPromises()
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('durable quick entry', () => {
  it('restores only the request across a fresh mount and generation, without model or automatic replay', async () => {
    const { submit } = await setup(true)
    post.mockResolvedValueOnce({ code: 0, data: item })
    create.mockRejectedValueOnce(Error('timeout'))
    await submit()
    await flushPromises()
    const stored = [...records.values()][0]
    expect(stored).toMatchObject({ version: 1, payload: create.mock.calls[0]![1] })
    expect(JSON.stringify(stored)).not.toMatch(/午餐|示例模型|provider|image_data|confidence|suggestion/)
    dispose()
    const other = await openDialog(8, 2)
    expect(other.wrapper.find('form').exists()).toBe(true)
    expect(other.wrapper.text()).not.toContain('餐费')
    dispose()
    const { wrapper, click } = await openDialog(9)
    expect(wrapper.text()).toContain('餐费')
    expect(create).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledTimes(1)
    create.mockRejectedValueOnce(Object.assign(Error('拒绝'), { status: 422 }))
    await click('原样重试')
    await flushPromises()
    expect(create.mock.calls[1]![0].sessionGeneration).toBe(9)
    expect(create.mock.calls[1]![1]).toEqual(create.mock.calls[0]![1])
    expect(wrapper.text()).toContain('未能确认')
    await click('已查账，结束')
    await flushPromises()
    expect(JSON.stringify([...records.values()])).not.toContain('餐费')
    expect(post).toHaveBeenCalledTimes(1)
  })

  it.each(['write', 'readback', 'corrupt'])('blocks automatic posting on %s failure', async mode => {
    const { wrapper, submit } = await setup(true)
    post.mockResolvedValueOnce({ code: 0, data: item })
    if (mode === 'write') vi.mocked(db.change).mockRejectedValueOnce(Error('quota'))
    if (mode === 'readback') vi.mocked(db.read).mockResolvedValueOnce(undefined)
    if (mode === 'corrupt') vi.mocked(db.read).mockImplementationOnce(async key => {
      const value = records.get(key) as { payload: { amount: number } }
      value.payload.amount = 100
      return value
    })
    await submit()
    await flushPromises()
    expect(create).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('未发送')
    if (mode === 'corrupt') {
      dispose()
      const reopened = await openDialog()
      expect(reopened.wrapper.text()).toContain('已暂停记账')
      expect(reopened.wrapper.find('form').exists()).toBe(false)
      expect(records.size).toBe(1)
    }
  })

  it('blocks a stale automatic submission even after another tab completed and cleared', async () => {
    const first = await setup(true)
    const second = await setup(true)
    try {
      post.mockResolvedValue({ code: 0, data: item })
      create.mockResolvedValueOnce(saved)
      await first.submit()
      await flushPromises()
      await second.submit()
      await flushPromises()
      expect(create).toHaveBeenCalledTimes(1)
      expect(second.wrapper.text()).toContain('未发送')
    } finally { first.wrapper.unmount() }
  })

  it('does not offer another write when cleanup fails after confirmation', async () => {
    const { wrapper, submit } = await setup(true)
    post.mockResolvedValueOnce({ code: 0, data: item })
    create.mockImplementationOnce(async () => {
      vi.mocked(db.change).mockRejectedValueOnce(Error('quota'))
      return saved
    })
    await submit()
    await flushPromises()
    expect(wrapper.text()).toContain('已记账，本地记录未能清理')
    expect(wrapper.text()).not.toContain('原样重试')
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('does not send when the session changes during readback', async () => {
    const { session, submit } = await setup(true)
    post.mockResolvedValueOnce({ code: 0, data: item })
    vi.mocked(db.read).mockImplementationOnce(async key => {
      session.sessionGeneration++
      return records.get(key)
    })
    await submit()
    await flushPromises()
    expect(create).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('quick entry ownership', () => {
  it('isolates an unresolved write after a ledger restore for the same user', async () => {
    const { submit } = await setup(true)
    post.mockResolvedValueOnce({ code: 0, data: item })
    create.mockRejectedValueOnce(Error('timeout'))
    await submit()
    await flushPromises()
    dispose()
    const owner = '/api/v1:1'
    const key = 'personal-ledger:restoration:v1:' + encodeURIComponent(owner)
    localStorage.setItem(key, JSON.stringify({ owner, result: {
      state: 'completed', operation_id: '12345678-1234-1234-1234-123456789abc',
    } }))
    try {
      const { wrapper } = await openDialog(8)
      expect(wrapper.text()).not.toContain('餐费')
      expect(wrapper.find('form').exists()).toBe(true)
      expect(records.size).toBe(1)
    } finally { localStorage.removeItem(key) }
  })

  it('preserves an interrupted request and waits for manual review after the lease expires', async () => {
    const { submit } = await setup(true)
    post.mockResolvedValueOnce({ code: 0, data: item })
    let resolve!: (value: typeof saved) => void
    create.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    await submit()
    await flushPromises()
    dispose()
    const locked = await openDialog(8)
    expect(locked.wrapper.text()).toContain('仍在处理中')
    expect(locked.wrapper.findAll('button').every(button => button.element.disabled)).toBe(true)
    dispose()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000)
    const { wrapper, click } = await openDialog(9)
    expect(create).toHaveBeenCalledTimes(1)
    create.mockRejectedValueOnce(Error('timeout'))
    await click('原样重试')
    await flushPromises()
    resolve(saved)
    await flushPromises()
    expect(create.mock.calls[1]![1]).toEqual(create.mock.calls[0]![1])
    expect(wrapper.text()).toContain('未能确认')
    expect([...records.values()][0]).toMatchObject({ payload: create.mock.calls[1]![1] })
    expect(post).toHaveBeenCalledTimes(1)
    expect(toast.success).not.toHaveBeenCalled()
  })
})
