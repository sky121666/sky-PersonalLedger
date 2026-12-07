// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { currentQueryIdentity, ledgerQueryClient } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { createNetWorthDecisionJournal } from './decisionJournal'
import { netWorthApi, type NetWorthSnapshot } from './api'
import NetWorthPanel from './NetWorthPanel.vue'
import NetWorthReviewDialog from './NetWorthReviewDialog.vue'

const views: VueWrapper[] = []
const snapshot: NetWorthSnapshot = {
  contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-11-06',
  account_assets: 700, account_liabilities: 0, account_net_assets: 700,
  confirmed_receivable: 0, confirmed_payable: 0, confirmed_net_worth: 700,
  extended_net_worth: null, coverage: 'pending', pending_count: 1, account_component_count: 0,
  candidates: [{ source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64),
    decision_revision: 0, title: '待核对应收', side: 'asset', amount: 300,
    deleted: false, can_include: true, decision: 'pending', pending_reason: 'unconfirmed' }],
  representation_targets: [],
}

beforeEach(() => {
  localStorage.clear()
  bindSessionPort({ accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} })
})
afterEach(async () => {
  views.splice(0).forEach(view => view.unmount())
  await flushPromises()
  ledgerQueryClient.clear()
  document.body.innerHTML = ''
  localStorage.clear()
  vi.restoreAllMocks()
})

async function review(loading: boolean, refreshError: string) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push('/')
  const view = mount(defineComponent({ setup: () => () => h(DesignSystemProvider, null, {
    default: () => h(NetWorthReviewDialog, { snapshot, loading, refreshError }),
  }) }), { attachTo: document.body, global: { plugins: [router, ui] } })
  views.push(view)
  await flushPromises()
  return view
}

it('returns keyboard retry focus to the net worth region after its error action disappears', async () => {
  vi.spyOn(netWorthApi, 'current').mockRejectedValueOnce(Error('offline')).mockResolvedValue(snapshot)
  const view = mount(NetWorthPanel, { attachTo: document.body })
  views.push(view)
  await flushPromises()
  const retry = view.get('button').element as HTMLButtonElement
  retry.focus()
  retry.click()
  await flushPromises()
  expect(view.find('[data-testid="extended-net-worth"]').text()).toBe('待核对')
  expect(document.activeElement).toBe(view.get('[aria-label="当前扩展金融净值"]').element)
})

it.each([false, true])('shows refresh failure before selecting a source, pending=%s, without changing the original confirmation', async pending => {
  const owner = currentQueryIdentity()
  const journal = createNetWorthDecisionJournal(owner)
  if (pending) localStorage.setItem(journal.storageKey, JSON.stringify({
    version: 1, owner: JSON.stringify([owner.origin, owner.apiBase, owner.userId]), nonce: 'original', attempt: 2,
    payload: { source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), expected_revision: 0, decision: 'include' },
  }))
  const original = localStorage.getItem(journal.storageKey)
  const decide = vi.spyOn(netWorthApi, 'decide')
  await review(false, '本次来源读取失败')
  expect([...document.querySelectorAll('[role="alert"]')].some(node => node.textContent?.includes('本次来源读取失败'))).toBe(true)
  expect(localStorage.getItem(journal.storageKey)).toBe(original)
  expect(decide).not.toHaveBeenCalled()
})

it('locks source selection during refresh and announces reading without changing financial confirmation rules', async () => {
  await review(true, '')
  const source = document.querySelector<HTMLButtonElement>('[aria-label="核对 待核对应收"]')!
  expect(source.disabled).toBe(true)
  expect(document.querySelector('[role="dialog"] [role="status"]')?.textContent).toMatch(/核对|加载/)
})
