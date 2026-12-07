// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import ui from '@nuxt/ui/vue-plugin'
import { bindSessionPort } from '@/platform/session/port'
import { ledgerQueryClient } from '@/platform/query'
import { authApi } from '@/modules/identity'
import { accountApi } from '@/modules/accounts'
import { categoryApi } from '@/modules/classification'
import { deferred } from '@/test/componentScript'
import TemplatesPage from './TemplatesPage.vue'
import { templateApi, type QuickTemplate } from './templateApi'

const disposals: (() => void)[] = []
// Vitest stubs CSS imports, so read the existing styles without changing test config.
const presets = readFileSync('src/design-system/themes/presets.css', 'utf8')
const controls = readFileSync('src/assets/finance-pages.css', 'utf8')
const longName = '工作日午餐'.repeat(20)
const template: QuickTemplate = {
  id: 'lunch', user_id: 7, name: longName, type: 'expense', amount: 12.34,
  account_id: 'cash', category_id: 'food', remark: '历史备注'.repeat(40), used_count: 23,
  last_used_at: null, created_at: '', updated_at: '',
}
const accounts: Awaited<ReturnType<typeof accountApi.getList>> = {
  list: [{ id: 'cash', name: '日常现金'.repeat(30), type: 'cash', initial_balance: 0,
    current_balance: 1234, is_archived: false, color: '#00ff00', icon: 'legacy-wallet', total_paid: 0, sort_order: 0 }],
  total_assets: 1234, total_liabilities: 0, net_assets: 1234,
}
const categories: Awaited<ReturnType<typeof categoryApi.getList>> = [
  { id: 'food', name: '历史餐饮'.repeat(30), type: 'expense', color: '#22c55e', icon: '🍜', is_system: false, sort_order: 0 },
  { id: 'salary', name: '工资', type: 'income', color: '#123abc', icon: 'legacy-income', is_system: false, sort_order: 1 },
]
const matrix = ['classic', 'pearl-lilac', 'mist-blue', 'smoky-rose'].flatMap(theme =>
  ['light', 'dark'].map(scheme => ({ theme, scheme })))

beforeEach(() => {
  bindSessionPort({ userId: 7, accessToken: 'fixture', sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} })
  sessionStorage.clear()
  const style = document.createElement('style')
  style.textContent = presets + controls
  document.head.append(style)
  disposals.push(() => style.remove())
  document.documentElement.dataset.ledgerTheme = 'classic'
  document.documentElement.dataset.ledgerScheme = 'light'
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as any)
  vi.spyOn(templateApi, 'list').mockResolvedValue([
    structuredClone(template),
    { ...template, id: 'income', name: '工资', type: 'income', amount: 3456.78, category_id: 'salary' },
    { ...template, id: 'variable', name: '临时开销', amount: 0, account_id: 'unavailable', category_id: null },
  ])
  vi.spyOn(accountApi, 'getList').mockResolvedValue(structuredClone(accounts))
  vi.spyOn(categoryApi, 'getList').mockResolvedValue(structuredClone(categories))
  vi.spyOn(templateApi, 'create').mockResolvedValue(template)
  vi.spyOn(templateApi, 'delete').mockResolvedValue(undefined)
  vi.spyOn(templateApi, 'apply').mockResolvedValue({ id: 'transaction' } as any)
})

afterEach(() => {
  disposals.splice(0).reverse().forEach(dispose => dispose())
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  delete document.documentElement.dataset.ledgerTheme
  delete document.documentElement.dataset.ledgerScheme
  document.documentElement.classList.remove('dark')
})

async function page() {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/templates', component: TemplatesPage }] })
  await router.push('/templates')
  const wrapper = mount(TemplatesPage, {
    attachTo: document.body,
    global: { plugins: [router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]] },
  })
  disposals.push(() => wrapper.unmount())
  await flushPromises()
  return wrapper
}

// Resolve a role through the real stylesheet, without copying palette values into tests.
function roleColor(role: string) {
  const probe = document.createElement('span')
  probe.style.color = `var(${role})`
  document.body.append(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  expect(color, `Resolved color for ${role}`).not.toBe('')
  return color
}

describe('T6 template theme compatibility (DOM/CSS, not browser layout)', () => {
  it.each(matrix)('$theme/$scheme preserves draft, pressed type, focus, historical metadata and error state', async ({ theme, scheme }) => {
    const wrapper = await page()
    const cards = wrapper.findAll('article')
    expect(cards[0]!.get('h2').text()).toBe(longName)
    expect(cards[0]!.text()).toContain('¥12.34')
    expect(cards[1]!.text()).toContain('¥3456.78')
    expect(cards[2]!.text()).toContain('可变金额')
    expect(cards[2]!.text()).toContain('账户不可用 · 未分类')
    const cachedBefore = JSON.stringify(ledgerQueryClient.getQueryCache().getAll().map(query => query.state.data))
    const storageBefore = JSON.stringify({ ...sessionStorage })
    await wrapper.get('[aria-label="添加模板"]').trigger('click')
    await flushPromises()
    const body = new DOMWrapper(document.body)
    const form = body.get('#template-create-form')
    const name = form.get<HTMLInputElement>('[name="name"]')
    const amount = form.get<HTMLInputElement>('[name="amount"]')
    const group = form.get('[role="group"][aria-label="模板收支类型"]')
    await group.findAll('button')[0]!.trigger('keydown', { key: 'ArrowRight' })
    expect(group.get('[aria-pressed="true"]').text()).toBe('收入')
    expect(form.get<HTMLSelectElement>('[name="category_id"]').element.value).toBe('salary')
    await name.setValue('未保存的工资模板')
    await amount.setValue('-1')
    await form.trigger('submit')
    await flushPromises()
    expect(document.activeElement).toBe(amount.element)
    const formElement = form.element

    document.documentElement.dataset.ledgerTheme = theme
    document.documentElement.dataset.ledgerScheme = scheme
    document.documentElement.classList.toggle('dark', scheme === 'dark')
    await flushPromises()

    expect(body.get('#template-create-form').element).toBe(formElement)
    expect(name.element.value).toBe('未保存的工资模板')
    expect(amount.element.value).toBe('-1')
    expect(amount.attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(amount.element)
    expect(group.get('[aria-pressed="true"]').text()).toBe('收入')
    expect(getComputedStyle(cards[0]!.element).backgroundColor).toBe(roleColor('--ledger-surface'))
    expect(getComputedStyle(body.get('.finance-dialog-panel').element).backgroundColor).toBe(roleColor('--ledger-surface-overlay'))
    expect(getComputedStyle(group.get('[aria-pressed="true"]').element).color).toBe(roleColor('--ledger-text-on-action'))
    expect(getComputedStyle(body.get('#template-create-amount-error').element).color).toBe(roleColor('--ledger-error-text'))
    expect(JSON.stringify(ledgerQueryClient.getQueryCache().getAll().map(query => query.state.data))).toBe(cachedBefore)
    expect(JSON.stringify({ ...sessionStorage })).toBe(storageBefore)
    expect(templateApi.list).toHaveBeenCalledTimes(1)
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
    expect(categoryApi.getList).toHaveBeenCalledTimes(1)
    expect(templateApi.create).not.toHaveBeenCalled()
    expect(templateApi.delete).not.toHaveBeenCalled()
    expect(templateApi.apply).not.toHaveBeenCalled()

    const save = deferred<QuickTemplate>()
    vi.mocked(templateApi.create).mockReturnValueOnce(save.promise)
    await amount.setValue('0')
    await form.trigger('submit')
    await flushPromises()
    expect(group.attributes('aria-disabled')).toBe('true')
    expect(getComputedStyle(group.get('[aria-pressed="true"]').element).color).toBe(roleColor('--ledger-text-disabled'))
    expect(body.get('button[form="template-create-form"]').attributes('aria-busy')).toBe('true')
    expect(templateApi.create).toHaveBeenCalledExactlyOnceWith({
      name: '未保存的工资模板', type: 'income', amount: 0, account_id: 'cash', category_id: 'salary', remark: '',
    }, expect.anything())
    save.resolve(template)
    await flushPromises()
    expect(body.find('#template-create-form').exists()).toBe(false)
  })
})
