import { readFileSync } from 'node:fs'
import { compile, createSSRApp, ref } from 'vue'
import { parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import { ShieldCheck, TrendingUp } from '@lucide/vue'
import { describe, expect, it, vi } from 'vitest'
import { componentScript, flushWork } from '@/test/componentScript'
import { queryHarness } from '@/modules/accounts/__tests__/queryHarness'

function familyBudgetView(budgets: unknown[]) {
  const query = queryHarness()
  const familyApi = {
    listMembers: async () => [],
    getSummary: async () => ({ month: '2026-11', total_expense: 80, members: [] }),
    getStatistics: async () => ({ month: '2026-11', total_expense: 80, members: [] }),
  }
  const budgetApi = { getList: async () => ({ member_budgets: budgets }) }
  const view = componentScript('modules/family/pages/FamilyPage.vue', [
    'memberBudgetStats', 'topMemberBudgets', 'budgetAllowanceKnown',
    'formatMoney', 'budgetStatusClass', 'uiFinanceCard', 'loadData',
  ], {
    ...query.mocks,
    './api': { familyApi, budgetApi },
    '@/composables/useToast': { toast: { error: vi.fn() } },
    '@/composables/useAnalysisMonth': { useAnalysisMonth: () => ref('2026-11') },
  })
  return { ...view, unmount: () => { view.unmount(); query.dispose() } }
}

async function readFamilyBudgets(budgets: unknown[]) {
  const view = familyBudgetView(budgets)
  try {
    await view.entry.loadData()
    await flushWork()
    return view.entry.memberBudgetStats.value
  } finally { view.unmount() }
}

async function renderFamilyBudgets(budgets: unknown[]) {
  const view = familyBudgetView(budgets)
  try {
    await view.entry.loadData()
    await flushWork()
    const template = parse(readFileSync('src/modules/family/pages/FamilyPage.vue', 'utf8')).descriptor.template!
    const sections = template.ast!.children.flatMap(function walk(node: any): any[] {
      if (node.type === 1 && node.tag === 'section' && node.props.some((prop: any) =>
        prop.name === 'if' && prop.exp?.content === 'topMemberBudgets.length')) return [node.loc.source]
      return (node.children || []).flatMap(walk)
    })
    expect(sections).toHaveLength(1)
    const app = createSSRApp({
      components: { ShieldCheck, TrendingUp },
      setup: () => view.entry,
      render: compile(sections[0]),
    })
    return (await renderToString(app)).replace(/<!--[\s\S]*?-->/g, '')
  } finally { view.unmount() }
}

const memberTotal = {
  id: 'total', member_id: 'member', category_id: null, scope_basis: 'recorded',
  amount: 300, spent: 80, is_active: true,
}
const memberCategory = { ...memberTotal, id: 'category', category_id: 'food', amount: 120 }

describe('family monthly budget coverage', () => {
  it('counts a member total once rather than adding its category monitors', async () => {
    expect(await readFamilyBudgets([memberTotal, memberCategory])).toMatchObject({
      amount: 300, spent: 80,
    })
  })

  it('keeps an unrecorded total unknown while preserving known spending', async () => {
    expect(await readFamilyBudgets([
      { ...memberTotal, scope_basis: 'unknown', amount: null, is_active: false },
      memberCategory,
    ])).toMatchObject({ amount: null, percentage: null, remaining: null, spent: 80, unknownCount: 1 })
  })

  it('lets active category monitors apply when the member total is stopped', async () => {
    expect(await readFamilyBudgets([
      { ...memberTotal, scope_basis: 'inactive', amount: null, is_active: false },
      memberCategory,
    ])).toMatchObject({ amount: 120, spent: 80 })
  })

  it.each([
    {
      name: 'all trial totals without double counting covered categories',
      budgets: [
        { ...memberTotal, scope_basis: 'current_settings_trial' },
        { ...memberCategory, scope_basis: 'current_settings_trial' },
      ],
      expected: { amount: 300, spent: 80, remaining: 220, percentage: 27, trialCount: 1 },
    },
    {
      name: 'recorded totals with a covered trial category',
      budgets: [memberTotal, { ...memberCategory, scope_basis: 'current_settings_trial' }],
      expected: { amount: 300, spent: 80, remaining: 220, percentage: 27, trialCount: 0 },
    },
    {
      name: 'mixed recorded and trial members',
      budgets: [
        memberTotal,
        { ...memberTotal, id: 'other', member_id: 'other', amount: 200, spent: 50, scope_basis: 'current_settings_trial' },
      ],
      expected: { amount: 500, spent: 130, remaining: 370, percentage: 26, trialCount: 1 },
    },
    {
      name: 'unknown totals covering trial categories',
      budgets: [
        { ...memberTotal, scope_basis: 'unknown', amount: null, is_active: false },
        { ...memberCategory, scope_basis: 'current_settings_trial' },
      ],
      expected: { amount: null, spent: 80, remaining: null, percentage: null, unknownCount: 1, trialCount: 0 },
    },
    {
      name: 'stopped totals releasing trial categories',
      budgets: [
        { ...memberTotal, scope_basis: 'inactive', amount: null, is_active: false },
        { ...memberCategory, scope_basis: 'current_settings_trial' },
      ],
      expected: { amount: 120, spent: 80, remaining: 40, percentage: 67, trialCount: 1 },
    },
  ])('retains allowance provenance for $name', async ({ budgets, expected }) => {
    expect(await readFamilyBudgets(budgets)).toMatchObject(expected)
  })

  it('explains trial totals and each trial monitor in the rendered family panel', async () => {
    const html = await renderFamilyBudgets([
      { ...memberTotal, scope_basis: 'current_settings_trial', percentage: 27 },
    ])
    expect(html).toContain('汇总不代表该月已记录额度')
    expect(html).toContain('按当前设置试算 · 不是该月额度记录')
    expect(html).toContain('剩余额度 ¥220.00')
  })

  it('keeps mixed monitor labels separate while marking the aggregate as a trial', async () => {
    const html = await renderFamilyBudgets([
      { ...memberTotal, percentage: 27 },
      { ...memberTotal, id: 'other', member_id: 'other', amount: 200, spent: 50, percentage: 25, scope_basis: 'current_settings_trial' },
    ])
    expect(html).toContain('汇总不代表该月已记录额度')
    expect(html.match(/按当前设置试算 · 不是该月额度记录/g)).toHaveLength(1)
    expect(html.match(/按该月已记录额度计算/g)).toHaveLength(1)
    expect(html).toContain('剩余额度 ¥370.00')
  })

  it('does not mark a recorded family panel as a current settings trial', async () => {
    const html = await renderFamilyBudgets([memberTotal])
    expect(html).toContain('按该月已记录额度计算')
    expect(html).not.toContain('当前设置试算')
    expect(html).not.toContain('汇总不代表')
  })

  it('retains aggregate trial provenance beyond the four visible monitors', async () => {
    const html = await renderFamilyBudgets([
      ...Array.from({ length: 4 }, (_, index) => ({
        ...memberTotal, id: `recorded-${index}`, member_id: `recorded-${index}`, percentage: 27,
      })),
      { ...memberTotal, id: 'trial', member_id: 'trial', percentage: 0, spent: 0, scope_basis: 'current_settings_trial' },
    ])
    expect(html).toContain('汇总不代表该月已记录额度')
    expect(html).not.toContain('按当前设置试算 · 不是该月额度记录')
  })
})
