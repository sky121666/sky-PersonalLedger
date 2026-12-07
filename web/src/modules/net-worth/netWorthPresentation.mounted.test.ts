// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { ledgerQueryClient, currentQueryIdentity } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { createNetWorthDecisionJournal } from './decisionJournal'
import { netWorthApi, type NetWorthDecisionPayload, type NetWorthSnapshot } from './api'
import NetWorthReviewDialog from './NetWorthReviewDialog.vue'
import NetWorthPanel from './NetWorthPanel.vue'

const disposals: (() => void)[] = []
const snapshot: NetWorthSnapshot = {
  contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-11-04',
  account_assets: 700, account_liabilities: 0, account_net_assets: 700,
  confirmed_receivable: 300, confirmed_payable: 0, confirmed_net_worth: 1000,
  extended_net_worth: 1000, coverage: 'complete', pending_count: 0, account_component_count: 2,
  candidates: [], representation_targets: [],
}

function bindOwner() {
  bindSessionPort({
    accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
}

afterEach(async () => {
  disposals.splice(0).forEach(dispose => dispose())
  await flushPromises()
  document.body.innerHTML = ''
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('recovers local journal reads in place without deleting the original unknown confirmation or sending a new decision', async () => {
  bindOwner()
  const values = new Map<string, string>()
  let readable = true
  const storage = {
    getItem(key: string) {
      if (!readable) throw Error('temporarily unavailable')
      return values.get(key) ?? null
    },
    setItem(key: string, value: string) { values.set(key, value) },
    removeItem(key: string) { values.delete(key) },
  }
  vi.stubGlobal('localStorage', storage)
  const journal = createNetWorthDecisionJournal(currentQueryIdentity(), storage)
  const payload: NetWorthDecisionPayload = {
    source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), expected_revision: 0, decision: 'include',
  }
  const owner = currentQueryIdentity()
  storage.setItem(journal.storageKey, JSON.stringify({
    version: 1, owner: JSON.stringify([owner.origin, owner.apiBase, owner.userId]),
    nonce: 'fixture-pending', attempt: 1, payload,
  }))
  const original = [...values.entries()]
  const deciding = vi.spyOn(netWorthApi, 'decide')
  const reading = vi.spyOn(netWorthApi, 'current')
  readable = false
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] })
  await router.push('/')
  const view = mount(defineComponent({
    setup: () => () => h(DesignSystemProvider, null, {
      default: () => h(NetWorthReviewDialog, { snapshot, loading: false, refreshError: '' }),
    }),
  }), { attachTo: document.body, global: { plugins: [router, ui] } })
  disposals.push(() => view.unmount())
  await flushPromises()
  const retry = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('重新读取确认记录'))
  expect(retry, 'the journal read failure needs its own recovery action').toBeDefined()
  readable = true
  retry!.click()
  await flushPromises()
  expect(document.body.textContent).not.toContain('无法读取净值待确认记录')
  expect(document.body.textContent).toContain('上次确认结果尚未核对')
  const confirm = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('重试同一确认'))
  expect(confirm?.disabled).toBe(false)
  expect([...values.entries()]).toEqual(original)
  expect(journal.read()?.payload).toEqual(payload)
  expect(reading).not.toHaveBeenCalled()
  expect(deciding).not.toHaveBeenCalled()
})

it('shows one primary value when coverage is complete and leaves the detailed scope collapsed', async () => {
  bindOwner()
  vi.spyOn(netWorthApi, 'current').mockResolvedValue(snapshot)
  const view = mount(NetWorthPanel)
  disposals.push(() => view.unmount())
  await flushPromises()
  expect(view.get('[data-testid="extended-net-worth"]').text()).toContain('1,000')
  expect(view.find('[data-testid="confirmed-net-worth"]').exists()).toBe(false)
  expect(view.text()).toContain('支持范围内的来源已核对')
  expect(view.find('details').exists()).toBe(true)
  expect(view.get('details').attributes('open')).toBeUndefined()
})

it('always exposes the pending coverage warning and confirmed subtotal outside the collapsed explanation', async () => {
  bindOwner()
  vi.spyOn(netWorthApi, 'current').mockResolvedValue({
    ...snapshot, extended_net_worth: null, coverage: 'pending', pending_count: 2,
  })
  const view = mount(NetWorthPanel)
  disposals.push(() => view.unmount())
  await flushPromises()
  expect(view.get('[data-testid="extended-net-worth"]').text()).toBe('待核对')
  expect(view.get('[data-testid="confirmed-net-worth"]').text()).toContain('1,000')
  expect(view.get('.net-worth-coverage').text()).toContain('2 项待核对 · 小计不代表完整净值')
  expect(view.get('.net-worth-coverage').element.closest('details')).toBeNull()
  expect(view.get('[data-testid="confirmed-net-worth"]').element.closest('details')).toBeNull()
})
