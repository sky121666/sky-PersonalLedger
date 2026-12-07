// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { defineComponent, h } from 'vue'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { bindSessionPort } from '@/platform/session/port'
import { ledgerQueryClient } from '@/platform/query'
import { authApi } from '@/modules/identity'
import { debtApi } from '@/modules/liabilities'
import { deferred } from '@/test/componentScript'
import { accountApi, type Account } from './api'
import { accountLogApi } from './logApi'
import AccountsPage from './pages/AccountsPage.vue'

const disposals: (() => void)[] = []
const account = { id: 'unused', name: '未使用卡', type: 'cash', initial_balance: 0,
  current_balance: 0, total_paid: 0, is_archived: false, sort_order: 0, icon: 'wallet', color: '#007aff' } as Account
beforeEach(() => {
  bindSessionPort({ userId: 7, accessToken: 'fixture', sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} })
  sessionStorage.clear()
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [account], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(accountLogApi, 'getByAccountId').mockResolvedValue({ list: [], total: 0, page: 1, page_size: 20 })
  vi.spyOn(debtApi, 'capabilities').mockResolvedValue({} as never)
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as never)
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function accountPage() {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/accounts', component: AccountsPage },
    { path: '/reminders', component: { template: '<div />' } },
    { path: '/account-logs', component: { template: '<div />' } },
  ] })
  await router.push('/accounts')
  const wrapper = mount(defineComponent({
    setup: () => () => h(DesignSystemProvider, null, { default: () => h(AccountsPage) }),
  }), { attachTo: document.body, global: {
    plugins: [router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]], stubs: { NetWorthPanel: true },
  } })
  disposals.push(() => wrapper.unmount())
  await flushPromises()
  return wrapper
}

async function confirmation() {
  const wrapper = await accountPage()
  await wrapper.get('[aria-label="账户操作 未使用卡"]').trigger('click')
  Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    .find(button => button.textContent?.trim() === '删除')!.click()
  await flushPromises()
  return new DOMWrapper(document.querySelector<HTMLElement>('[role="dialog"]')!)
}

describe('F22 account closure busy and dismissal policy', () => {
  it('keeps the confirmation open through duplicate clicks, cancel, close and Escape until the original request finishes', async () => {
    const pending = deferred<void>()
    const remove = vi.spyOn(accountApi, 'delete').mockReturnValue(pending.promise)
    const dialog = await confirmation()
    const confirm = dialog.findAll('button').find(button => button.text() === '销户')!
    await confirm.trigger('click')
    await flushPromises()
    expect(remove).toHaveBeenCalledExactlyOnceWith('unused')
    expect(dialog.attributes('aria-busy')).toBe('true')
    const cancel = dialog.findAll('button').find(button => button.text() === '取消')!
    expect((cancel.element as HTMLButtonElement).disabled).toBe(true)
    expect((confirm.element as HTMLButtonElement).disabled).toBe(true)
    await confirm.trigger('click')
    await cancel.trigger('click')
    await dialog.get('[aria-label="关闭确认销户"]').trigger('click')
    await dialog.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(remove).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    pending.resolve()
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('keeps the original target visible after a rejected deletion and allows a deliberate retry', async () => {
    const remove = vi.spyOn(accountApi, 'delete')
      .mockRejectedValueOnce(Error('referenced history')).mockResolvedValueOnce()
    const dialog = await confirmation()
    await dialog.findAll('button').find(button => button.text() === '销户')!.trigger('click')
    await flushPromises()
    expect(dialog.get('[role="alert"]').text()).toContain('归档')
    expect(dialog.text()).toContain('未使用卡')
    await dialog.findAll('button').find(button => button.text() === '销户')!.trigger('click')
    await flushPromises()
    expect(remove.mock.calls).toEqual([['unused'], ['unused']])
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('preserves the historical custom color and exact value when using the shared account palette', async () => {
    vi.mocked(accountApi.getList).mockResolvedValue({
      list: [{ ...account, color: '#123AbC' }], total_assets: 0, total_liabilities: 0, net_assets: 0,
    })
    const update = vi.spyOn(accountApi, 'update').mockResolvedValue(account)
    const wrapper = await accountPage()
    await wrapper.get('[aria-label="账户操作 未使用卡"]').trigger('click')
    Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find(button => button.textContent?.trim() === '编辑')!.click()
    await flushPromises()
    const form = new DOMWrapper(document.querySelector<HTMLFormElement>('#account-form')!)
    expect(form.get('[aria-label="选择颜色 #123AbC"]').attributes('aria-pressed')).toBe('true')
    await form.get('[aria-label="选择颜色 #EF4444"]').trigger('click')
    expect(form.get('[aria-label="选择颜色 #EF4444"]').attributes('aria-pressed')).toBe('true')
    await form.get('[aria-label="选择颜色 #123AbC"]').trigger('click')
    await form.trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledExactlyOnceWith('unused', { name: '未使用卡', icon: 'wallet', color: '#123AbC' })
  })
})
