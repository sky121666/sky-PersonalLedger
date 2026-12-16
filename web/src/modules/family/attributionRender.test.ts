import { readFileSync } from 'node:fs'
import { compile, createSSRApp, h, ref } from 'vue'
import { parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import { componentScript, flushWork } from '@/test/componentScript'
import { queryHarness } from '@/modules/accounts/__tests__/queryHarness'

function serialize(to: any) {
  return typeof to === 'string' ? to : `${to.path}?${new URLSearchParams(to.query || {}).toString()}`
}
const RouterLink = {
  props: ['to', 'aria-label'],
  setup(props: any, { slots }: any) {
    return () => h('a', { href: serialize(props.to), 'aria-label': props['aria-label'] }, slots.default?.())
  },
}

function familyView(total: number, members: { member_id: string; expense_total: number }[], enabled = 1, loadFailed = false) {
  const query = queryHarness()
  const familyApi = {
    listMembers: loadFailed ? async () => { throw Error('member unavailable') } : async () =>
      Array.from({ length: enabled }, (_, index) => ({ id: `m${index}`, name: `成员${index}`, is_enabled: true })),
    getSummary: async () => ({ month: '2026-11', total_expense: total, members }),
    getStatistics: async () => ({ month: '2026-11', total_expense: total, members }),
  }
  const view = componentScript('modules/family/pages/FamilyPage.vue', [
    'memberCountContext', 'attribution', 'formatMoney', 'transactionDrilldown', 'loadData',
    'uiFinanceMuted', 'uiFinanceCardHeading', 'uiFinanceSubtleButton', 'month', 'summary', 'statistics',
    'displayMembers', 'memberDescription', 'memberShare', 'memberState', 'expandedMember',
    'familyToneStyle', 'categoryShare', 'loading', 'membersLoadFailed', 'membersLoading',
    'memberDataUnavailable', 'addMember', 'editMember',
  ], {
    ...query.mocks,
    './api': { familyApi, budgetApi: { getList: async () => ({ member_budgets: [] }) } },
    '@/composables/useToast': { toast: { error: vi.fn() } },
    '@/composables/useAnalysisMonth': { useAnalysisMonth: () => ref('2026-11') },
  })
  return { ...view, unmount: () => { view.unmount(); query.dispose() } }
}

async function renderSections(total: number, members: { member_id: string; expense_total: number }[], enabled = 1, loadFailed = false) {
  const view = familyView(total, members, enabled, loadFailed)
  try {
    await view.entry.loadData()
    await flushWork()
    const template = parse(readFileSync('src/modules/family/pages/FamilyPage.vue', 'utf8')).descriptor.template!
    const sections = template.ast!.children.flatMap(function walk(node: any): any[] {
      if (node.type === 1 && node.props.some((prop: any) => prop.name === 'class' &&
        String(prop.value?.content ?? '').split(/\s+/).some(name => name === 'family-overview' || name === 'family-member-panel'))) {
        return [node.loc.source]
      }
      return (node.children || []).flatMap(walk)
    })
    expect(sections).toHaveLength(2)
    const rendered: string[] = []
    for (const section of sections) {
      const app = createSSRApp({
        components: { RouterLink },
        setup: () => view.entry,
        // The SFC compiler erases TS non-null assertions; the standalone DOM compiler does not.
        render: compile(section.replace(/memberState\(member\.member_id\)!/g, 'memberState(member.member_id)')),
      })
      rendered.push((await renderToString(app)).replace(/<!--[\s\S]*?-->/g, ''))
    }
    return { html: rendered.join(''), entry: view.entry }
  } finally { view.unmount() }
}

describe('family attribution overview', () => {
  it('merges the member count into the page title context and removes the duplicate count card', async () => {
    const view = familyView(100, [{ member_id: 'm0', expense_total: 60 }], 3)
    try {
      await view.entry.loadData()
      await flushWork()
      expect(view.entry.memberCountContext.value).toBe('3 位成员')
      const source = readFileSync('src/modules/family/pages/FamilyPage.vue', 'utf8')
      expect(source).toContain(':context="memberCountContext"')
      expect(source).not.toContain('family-count')
    } finally { view.unmount() }
  })

  it('shows the month total once with no duplicate attribution bar or repeated footnote', async () => {
    const { html } = await renderSections(100, [{ member_id: 'm0', expense_total: 60 }])
    expect(html.match(/¥100\.00/g)).toHaveLength(1)
    expect(html).not.toContain('family-attribution-track')
    expect(html).not.toContain('支出归属')
    expect(html).not.toContain('成员用于支出归属。未归属的支出仍计入家庭总额。')
  })

  it('keeps the unassigned drilldown clickable, accessible, and the month annotation', async () => {
    const { html, entry } = await renderSections(100, [{ member_id: 'm0', expense_total: 60 }])
    const decoded = html.replace(/&amp;/g, '&')
    expect(decoded).toContain(serialize(entry.transactionDrilldown({ source: 'family', month: '2026-11', memberId: null })))
    expect(decoded).toContain('unassigned_member=true')
    expect(decoded).not.toContain('member_id')
    expect(html).toContain('class="family-member-button is-unassigned"')
    expect(html).toContain('2026-11')
    expect(html).toContain('aria-expanded')
  })

  it('does not misreport a bar or a phantom unassigned row on an empty month', async () => {
    const { html, entry } = await renderSections(0, [{ member_id: 'm0', expense_total: 0 }])
    expect(html).not.toContain('family-attribution-track')
    expect(html).not.toContain('family-member-button is-unassigned')
    expect(entry.attribution.value.unassignedCents).toBe(0)
    expect(entry.attribution.value.consistent).toBe(true)
  })

  it('surfaces a short anomaly and hides misleading ratio bars when members exceed the total', async () => {
    const { html, entry } = await renderSections(100, [{ member_id: 'm0', expense_total: 120 }])
    expect(entry.attribution.value.consistent).toBe(false)
    expect(entry.attribution.value.assigned).toBe(120)
    expect(html).toContain('成员合计超出家庭总额')
    expect(html).toContain('已按原金额展示')
    expect(html).not.toContain('family-member-track')
    expect(html).not.toContain('family-member-share')
    expect(html).toContain('¥120.00')
  })

  it('hides the title count until member data is available', async () => {
    const view = familyView(100, [], 0, true)
    try {
      await view.entry.loadData()
      await flushWork()
      expect(view.entry.memberCountContext.value).toBe('')
    } finally { view.unmount() }
  })
})
