// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import ui from '@nuxt/ui/vue-plugin'
import { bindSessionPort } from '@/platform/session/port'
import { ledgerQueryClient } from '@/platform/query'
import { authApi } from '@/modules/identity'
import { accountApi } from '@/modules/accounts'
import { categoryApi } from '@/modules/classification'
import { deferred } from '@/test/componentScript'
import { createCreationJournal } from '@/utils/creationWriteJournal'
import TemplatesPage from './TemplatesPage.vue'
import { templateApi, type QuickTemplate } from './templateApi'

vi.mock('@/design-system/components/AppDialog.vue', () => ({
  default: { props: ['title', 'busy'], template: '<section><h2>{{ title }}</h2><slot /><footer><slot name="footer" /></footer></section>' },
}))

const disposals: (() => void)[] = []
const savedTemplate: QuickTemplate = {
  id: 'lunch', user_id: 7, name: '午餐', type: 'expense', amount: 12.34,
  account_id: 'cash', category_id: 'food', remark: '', used_count: 0, last_used_at: null,
  created_at: '', updated_at: '',
}
beforeEach(() => {
  bindSessionPort({ userId: 7, accessToken: 'fixture', sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} })
  sessionStorage.clear()
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as any)
  vi.spyOn(templateApi, 'list').mockResolvedValue([])
  vi.spyOn(accountApi, 'getList').mockResolvedValue({
    list: [{ id: 'cash', name: '现金', is_archived: false }], total_assets: 0, total_liabilities: 0, net_assets: 0,
  } as any)
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([
    { id: 'food', name: '餐饮', type: 'expense' }, { id: 'salary', name: '工资', type: 'income' },
  ] as any)
  vi.spyOn(templateApi, 'create').mockResolvedValue(savedTemplate)
  vi.spyOn(templateApi, 'delete').mockResolvedValue(undefined)
  vi.spyOn(templateApi, 'apply').mockResolvedValue({ id: 'transaction' } as any)
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function page() {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/templates', component: TemplatesPage }] })
  await router.push('/templates')
  const wrapper = mount(TemplatesPage, {
    attachTo: document.body,
    global: {
      plugins: [router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]],
      stubs: { FinancePage: { props: ['title'], template: '<main><h1>{{ title }}</h1><slot name="actions" /><slot /></main>' } },
    },
  })
  disposals.push(() => wrapper.unmount())
  await flushPromises()
  return wrapper
}

describe('F26/F27/F31 template form states', () => {
  it('distinguishes pending confirmation from an unknown result in the apply dialog', async () => {
    const request = deferred<Awaited<ReturnType<typeof templateApi.apply>>>()
    vi.mocked(templateApi.list).mockResolvedValue([savedTemplate])
    vi.mocked(templateApi.apply).mockReturnValueOnce(request.promise)
    const wrapper = await page()
    await wrapper.findAll('button').find(button => button.text() === '使用模板')!.trigger('click')
    await flushPromises()
    const form = wrapper.get('#template-apply-form')
    const amount = form.get<HTMLInputElement>('[name="amount"]')
    expect(document.activeElement).toBe(amount.element)
    expect(amount.attributes('inputmode')).toBe('decimal')
    await form.trigger('submit')
    await flushPromises()
    expect(form.get('[role="status"]').text()).toContain('正在确认记账结果')
    expect(wrapper.get('[form="template-apply-form"]').attributes('aria-busy')).toBe('true')
    request.reject(Error('offline'))
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('确认')
    expect(wrapper.get('[form="template-apply-form"]').text()).toBe('重试确认结果')
    expect(amount.element.value).toBe('12.34')
    expect(form.get('fieldset').attributes('disabled')).toBeDefined()
  })

  it.each(['failure', 'success'])('does not restore retry focus after a pointer move to the heading, even on %s', async outcome => {
    const retry = deferred<QuickTemplate[]>()
    vi.mocked(templateApi.list).mockRejectedValueOnce(Error('offline')).mockReturnValueOnce(retry.promise)
    const wrapper = await page()
    const button = wrapper.findAll('button').find(button => button.text() === '重新加载')!
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('disabled')).toBeDefined()
    await wrapper.get('h1').trigger('pointerdown')
    // happy-dom does not perform the native pointer default action and ignores
    // blur on a disabled button. The E2E verifies the browser's actual BODY focus.
    document.body.setAttribute('tabindex', '-1')
    document.body.focus()
    document.body.removeAttribute('tabindex')
    expect(document.activeElement).toBe(document.body)
    if (outcome === 'failure') retry.reject(Error('still offline'))
    else retry.resolve([savedTemplate])
    await flushPromises()
    expect(wrapper.text()).toContain(outcome === 'failure' ? '模板加载失败' : '午餐')
    expect(document.activeElement).toBe(document.body)
    expect(templateApi.create).not.toHaveBeenCalled()
    expect(templateApi.apply).not.toHaveBeenCalled()
    expect(templateApi.delete).not.toHaveBeenCalled()
  })

  it.each(['templates', 'options'])('keeps the %s retry control mounted and busy until recovery finishes', async source => {
    const retry = deferred<any>()
    if (source === 'templates') vi.mocked(templateApi.list).mockRejectedValueOnce(Error('offline')).mockReturnValueOnce(retry.promise)
    else vi.mocked(accountApi.getList).mockRejectedValueOnce(Error('offline')).mockReturnValueOnce(retry.promise)
    const wrapper = await page()
    const button = wrapper.findAll('button').find(button => button.text() === '重新加载')!
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    expect(button.element.isConnected).toBe(true)
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-busy')).toBe('true')
    expect(wrapper.get('[aria-label="添加模板"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).not.toContain('还没有快捷模板')
    await button.trigger('click')
    expect(source === 'templates' ? templateApi.list : accountApi.getList).toHaveBeenCalledTimes(2)
    retry.reject(Error('still offline'))
    await flushPromises()
    expect(button.element.isConnected).toBe(true)
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.attributes('aria-busy')).not.toBe('true')
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('还没有快捷模板')
    expect(wrapper.text()).not.toContain('模板加载失败')
    expect(document.activeElement).toBe(wrapper.get('[role="region"][aria-label="快捷模板列表"]').element)
  })

  it('keeps unrelated creation errors visible while correcting one field', async () => {
    const wrapper = await page()
    await wrapper.get('[aria-label="添加模板"]').trigger('click')
    const name = wrapper.get<HTMLInputElement>('[name="name"]')
    const amount = wrapper.get<HTMLInputElement>('[name="amount"]')
    await amount.setValue('-1')
    await wrapper.get('#template-create-form').trigger('submit')
    expect(name.attributes('aria-invalid')).toBe('true')
    expect(amount.attributes('aria-invalid')).toBe('true')
    await wrapper.get('[name="remark"]').setValue('保留备注')
    expect(name.attributes('aria-invalid')).toBe('true')
    expect(amount.attributes('aria-invalid')).toBe('true')
    await name.setValue('午餐')
    expect(name.attributes('aria-invalid')).toBeUndefined()
    expect(amount.attributes('aria-invalid')).toBe('true')
    expect(wrapper.get(`#${amount.attributes('aria-describedby')}`).text()).toBe('请输入有效金额')
    expect(templateApi.create).not.toHaveBeenCalled()
  })

  it('keeps an invalid apply date visible when only the amount is corrected', async () => {
    vi.mocked(templateApi.list).mockResolvedValue([savedTemplate])
    const wrapper = await page()
    await wrapper.findAll('button').find(button => button.text() === '使用模板')!.trigger('click')
    await flushPromises()
    const amount = wrapper.get<HTMLInputElement>('[name="amount"]')
    const date = wrapper.get<HTMLInputElement>('[name="transaction_date"]')
    await amount.setValue('0')
    await date.setValue('')
    await wrapper.get('#template-apply-form').trigger('submit')
    expect(date.attributes('aria-invalid')).toBe('true')
    await amount.setValue('18.50')
    expect(amount.attributes('aria-invalid')).toBeUndefined()
    expect(date.attributes('aria-invalid')).toBe('true')
    expect(wrapper.get(`#${date.attributes('aria-describedby')}`).text()).toBe('请选择有效日期')
    expect(templateApi.apply).not.toHaveBeenCalled()
  })

  it('keeps a save failure with the entered draft and locks controls during a single retry', async () => {
    const retry = deferred<QuickTemplate>()
    vi.mocked(templateApi.create).mockRejectedValueOnce(Error('保存服务暂不可用')).mockReturnValueOnce(retry.promise)
    const wrapper = await page()
    await wrapper.get('[aria-label="添加模板"]').trigger('click')
    await wrapper.get('[name="name"]').setValue('工作日午餐')
    await wrapper.get('[name="amount"]').setValue('0')
    await wrapper.get('[name="remark"]').setValue('不变金额语义')
    const form = wrapper.get('#template-create-form')
    await form.trigger('submit')
    await flushPromises()
    expect(form.get('[role="alert"]').text()).toContain('保存服务暂不可用')
    expect(wrapper.get<HTMLInputElement>('[name="name"]').element.value).toBe('工作日午餐')
    await form.trigger('submit')
    await flushPromises()
    expect(wrapper.get('button[form="template-create-form"]').attributes('aria-busy')).toBe('true')
    expect(form.get<HTMLFieldSetElement>('fieldset').element.disabled).toBe(true)
    expect(form.get('[role="group"]').attributes('aria-disabled')).toBe('true')
    await form.trigger('submit')
    expect(templateApi.create).toHaveBeenCalledTimes(2)
    expect(vi.mocked(templateApi.create).mock.calls[1]![0]).toMatchObject({
      name: '工作日午餐', amount: 0, remark: '不变金额语义', type: 'expense', account_id: 'cash', category_id: 'food',
    })
    retry.resolve(savedTemplate)
    await flushPromises()
    expect(wrapper.find('#template-create-form').exists()).toBe(false)
  })

  it('keeps delete failure in its confirmation and retries only the chosen template', async () => {
    const retry = deferred<void>()
    vi.mocked(templateApi.list).mockResolvedValue([savedTemplate])
    vi.mocked(templateApi.delete).mockRejectedValueOnce(Error('删除服务暂不可用')).mockReturnValueOnce(retry.promise)
    const wrapper = await page()
    await wrapper.get('[aria-label="删除模板 午餐"]').trigger('click')
    const confirm = wrapper.findAll('button').find(button => button.text() === '删除')!
    await confirm.trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('删除服务暂不可用')
    expect(wrapper.text()).toContain('已按模板创建的交易不会受影响。')
    await confirm.trigger('click')
    await flushPromises()
    expect(confirm.attributes('aria-busy')).toBe('true')
    expect(confirm.attributes('disabled')).toBeDefined()
    expect(wrapper.findAll('button').find(button => button.text() === '取消')!.attributes('disabled')).toBeDefined()
    await confirm.trigger('click')
    expect(templateApi.delete).toHaveBeenCalledTimes(2)
    expect(templateApi.delete).toHaveBeenLastCalledWith('lunch', expect.anything())
    vi.mocked(templateApi.list).mockResolvedValue([])
    retry.resolve()
    await flushPromises()
    expect(wrapper.text()).not.toContain('已按模板创建的交易不会受影响。')
    expect(templateApi.apply).not.toHaveBeenCalled()
  })

  it('waits for the confirmed user before restoring the original pending request after refresh', async () => {
    const userId = ref<number | null>(null)
    bindSessionPort({
      get userId() { return userId.value },
      accessToken: 'fixture', sessionGeneration: 3,
      refresh: async () => false, clearSession() {}, onExpired() {},
    })
    const journal = createCreationJournal(7, 'template')
    const pending = journal.attempt(journal.stage({
      kind: 'template', templateID: 'lunch', templateName: '原模板',
      payload: { amount: 12.34, transaction_date: '2025-12-31T10:00:00Z' },
    }))
    const wrapper = await page()
    expect(authApi.getProfile).not.toHaveBeenCalled()
    expect(journal.read()).toEqual(pending)
    userId.value = 7
    await flushPromises()
    expect(wrapper.text()).toContain('继续确认模板记账')
    expect(wrapper.text()).not.toContain('当前用户尚未确认，请稍后重试')
    expect(journal.read()).toEqual(pending)
    expect(templateApi.apply).not.toHaveBeenCalled()
  })

  it.each(['templates', 'options'])('does not claim missing prerequisites when %s failed and recovers via retry', async source => {
    if (source === 'templates') vi.mocked(templateApi.list).mockRejectedValueOnce(Error('offline'))
    else vi.mocked(accountApi.getList).mockRejectedValueOnce(Error('offline'))
    const wrapper = await page()
    expect(wrapper.text()).toContain('模板加载失败')
    expect(wrapper.text()).not.toContain('创建模板需要至少')
    await wrapper.findAll('button').find(button => button.text() === '重新加载')!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('模板加载失败')
    expect(wrapper.text()).toContain('还没有快捷模板')
  })

  it('only shows the missing-prerequisite explanation after successful empty option loading', async () => {
    vi.mocked(accountApi.getList).mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
    const wrapper = await page()
    expect(wrapper.text()).toContain('创建模板需要至少')
    expect(wrapper.text()).not.toContain('模板加载失败')
  })

  it('uses a real creation form, named pressed segment, first-error focus, IME protection and one pending submission', async () => {
    const pending = deferred<QuickTemplate>()
    vi.mocked(templateApi.create).mockReturnValue(pending.promise)
    const wrapper = await page()
    await wrapper.get('[aria-label="添加模板"]').trigger('click')
    const name = wrapper.get<HTMLInputElement>('input[name="name"]')
    const form = name.element.form
    expect(form).not.toBeNull()
    const group = wrapper.get('[role="group"][aria-label="模板收支类型"]')
    expect(group.get('[aria-pressed="true"]').text()).toBe('支出')
    await group.findAll('button').find(button => button.text() === '收入')!.trigger('click')
    expect(group.get('[aria-pressed="true"]').text()).toBe('收入')
    await wrapper.get(`#${form!.id}`).trigger('submit')
    await flushPromises()
    expect(document.activeElement).toBe(name.element)
    expect(name.attributes('aria-invalid')).toBe('true')
    await name.setValue('工资模板')
    await name.trigger('compositionstart')
    const composingEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true })
    name.element.dispatchEvent(composingEnter)
    expect(composingEnter.defaultPrevented).toBe(true)
    await wrapper.get(`#${form!.id}`).trigger('submit')
    await flushPromises()
    expect(templateApi.create).not.toHaveBeenCalled()
    await name.trigger('compositionend')
    await wrapper.get(`#${form!.id}`).trigger('submit')
    await flushPromises()
    expect(templateApi.create).toHaveBeenCalledTimes(1)
    expect(vi.mocked(templateApi.create).mock.calls[0]![0]).toMatchObject({
      name: '工资模板', type: 'income', amount: 0, account_id: 'cash', category_id: 'salary',
    })
    await wrapper.get(`#${form!.id}`).trigger('submit')
    await flushPromises()
    expect(templateApi.create).toHaveBeenCalledTimes(1)
    pending.resolve(savedTemplate)
    await flushPromises()
    expect(wrapper.find(`#${form!.id}`).exists()).toBe(false)
  })

  it('uses an apply form while resending the stored original template payload and key untouched', async () => {
    const journal = createCreationJournal(7, 'template')
    const record = journal.stage({
      kind: 'template', templateID: 'lunch', templateName: '原模板',
      payload: { amount: 12.34, transaction_date: '2025-12-31T10:00:00Z' },
    })
    const pending = journal.attempt(record)
    const wrapper = await page()
    await wrapper.findAll('button').find(button => button.text() === '继续确认模板记账')!.trigger('click')
    await flushPromises()
    const amount = wrapper.get<HTMLInputElement>('input[name="amount"]')
    expect(amount.element.form).not.toBeNull()
    expect(amount.element.disabled || amount.element.closest('fieldset')?.disabled).toBe(true)
    await wrapper.get(`#${amount.element.form!.id}`).trigger('submit')
    await flushPromises()
    expect(templateApi.apply).toHaveBeenCalledExactlyOnceWith('lunch', pending.payload, expect.anything())
    expect(journal.read()).toBeNull()
  })

  it('focuses invalid apply fields and ignores IME confirmation before creating a financial request', async () => {
    vi.mocked(templateApi.list).mockResolvedValue([savedTemplate])
    const wrapper = await page()
    await wrapper.findAll('button').find(button => button.text() === '使用模板')!.trigger('click')
    await flushPromises()
    const amount = wrapper.get<HTMLInputElement>('input[name="amount"]')
    const form = wrapper.get('#template-apply-form')
    await amount.setValue('0')
    await form.trigger('submit')
    await flushPromises()
    expect(amount.attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(amount.element)
    expect(templateApi.apply).not.toHaveBeenCalled()
    await amount.setValue('20')
    await amount.trigger('compositionstart')
    await form.trigger('submit')
    await flushPromises()
    expect(templateApi.apply).not.toHaveBeenCalled()
    await amount.trigger('compositionend')
    await form.trigger('submit')
    await flushPromises()
    expect(templateApi.apply).toHaveBeenCalledTimes(1)
    expect(vi.mocked(templateApi.apply).mock.calls[0]![1]).toMatchObject({ amount: 20, idempotency_key: expect.any(String) })
  })
})
