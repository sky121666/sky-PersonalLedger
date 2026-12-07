import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as vue from 'vue'
import { compileTemplate, parse } from 'vue/compiler-sfc'
import { useBudgetEditor, type BudgetEditorOptions } from './useBudgetEditor'
import { withBudgetQuery } from './__tests__/queryContext'

const { setRevision, toast } = vi.hoisted(() => ({
  setRevision: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
}))
vi.mock('./api', () => ({ budgetApi: { setRevision } }))
vi.mock('@/composables/useToast', () => ({ toast }))

const scopes: ReturnType<typeof vue.effectScope>[] = []
beforeEach(() => vi.resetAllMocks())
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

function editor() {
  const scope = vue.effectScope()
  scopes.push(scope)
  const options = vue.reactive<BudgetEditorOptions>({
    target: { mode: 'total', budget: {
      id: 'total', category_id: null, amount: 100, alert_threshold: 80,
      is_active: true, latest_revision: 6, revision: 2, scope_basis: 'recorded'
    } },
    categories: [], categoryBudgets: [], memberBudgets: [], members: [],
    metadata: {
      contract_version: 1, month: '2026-11', current_month: '2026-11', next_month: '2026-12',
      month_timezone: 'UTC', month_utc_offset_seconds: 0, month_timezone_basis: 'server_local',
      unknown_scope_count: 0
    }
  })
  const saved = vi.fn()
  return { ...withBudgetQuery(scope, () => useBudgetEditor(options, saved)).state, options, saved }
}

// Exercise the actual form field and Vue's input directive without a browser or service.
function enterAmount(e: ReturnType<typeof editor>, value: string) {
  const source = readFileSync(new URL('./BudgetEditorDialog.vue', import.meta.url), 'utf8')
  const nodes = [...parse(source).descriptor.template!.ast!.children]
  let field = ''
  while (nodes.length) {
    const candidate = nodes.shift()!
    if (candidate.type !== 1) continue
    if (candidate.tag === 'input' && candidate.props.some(prop =>
      prop.type === 6 && prop.name === 'name' && prop.value?.content === 'amount')) {
      field = candidate.loc.source
      break
    }
    nodes.push(...candidate.children)
  }
  if (!field) throw Error('预算金额输入框缺失')
  const compiled = compileTemplate({
    source: field, filename: 'budget-amount.vue', id: 'budget-amount',
    compilerOptions: { mode: 'function', prefixIdentifiers: false, cacheHandlers: false }
  })
  if (compiled.errors.length) throw compiled.errors[0]
  let bindings: any[] = []
  const render = new Function('Vue', compiled.code)({
    ...vue,
    withDirectives: (node: vue.VNode, directives: any[]) => {
      bindings = directives
      return node
    }
  })
  const node = render({ form: e.form.value, draftLocked: false, errors: [], errorId: () => 'fixture-error' }, [])
  const listeners = new Map<string, ((event: unknown) => void)[]>()
  const element = {
    value, type: node.props.type,
    addEventListener(name: string, listener: (event: unknown) => void) {
      listeners.set(name, [...listeners.get(name) || [], listener])
    }
  }
  const [directive, boundValue, arg, modifiers = {}] = bindings[0]!
  directive.created(element, { value: boundValue, arg, modifiers }, node)
  for (const listener of listeners.get('input') || []) listener({ target: element })
}

it.each(['1.001', '1.005', '1.00000000000000001', '70368744177664.01'])(
  'preserves and rejects the original lossy decimal input %s before any write',
  async value => {
    const e = editor()
    enterAmount(e, value)
    expect(e.form.value.amount).toBe(value)
    await e.submitForm()
    expect(setRevision).not.toHaveBeenCalled()
    expect(e.saved).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledOnce()
  }
)

it('rejects a decimal changed by JSON serialization even when rounded cents happen to match', async () => {
  const value = '90071992547409.91'
  expect(Math.round(Number(value) * 100)).toBe(9007199254740991)
  expect(JSON.stringify({ amount: Number(value) })).toBe('{"amount":90071992547409.9}')
  const e = editor()
  enterAmount(e, value)
  expect(e.form.value.amount).toBe(value)
  await e.submitForm()
  expect(setRevision).not.toHaveBeenCalled()
  expect(e.saved).not.toHaveBeenCalled()
  expect(toast.warning).toHaveBeenCalledOnce()
})

it.each(['0.29', '250.25', '70368744177664.00'])('sends an exact valid decimal %s', async value => {
  const e = editor()
  enterAmount(e, value)
  expect(e.form.value.amount).toBe(value)
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledExactlyOnceWith({
    amount: Number(value), alert_threshold: 80, effective_month: '2026-11',
    expected_revision: 6, is_active: true
  }, expect.any(Object))
  expect(e.saved).toHaveBeenCalledOnce()
})

it('accepts a leading decimal point without rounding the original input', async () => {
  const e = editor()
  enterAmount(e, '.29')
  expect(e.form.value.amount).toBe('.29')
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledExactlyOnceWith({
    amount: 0.29, alert_threshold: 80, effective_month: '2026-11',
    expected_revision: 6, is_active: true
  }, expect.any(Object))
  expect(e.saved).toHaveBeenCalledOnce()
})

it('retains the validated original request after a failed result and later lossy edits', async () => {
  const e = editor()
  enterAmount(e, '250.25')
  e.form.value.effectiveMonth = '2026-12'
  setRevision.mockRejectedValueOnce(Error('response lost')).mockResolvedValueOnce({})
  await e.submitForm()
  expect(e.draftLocked.value).toBe(true)
  e.form.value.amount = '70368744177664.01'
  e.options.target.budget!.latest_revision = 7
  e.form.value.effectiveMonth = '2026-11'
  await e.submitForm()
  const request = {
    amount: 250.25, alert_threshold: 80, effective_month: '2026-12',
    expected_revision: 6, is_active: true
  }
  expect(setRevision.mock.calls.map(([payload]) => payload)).toEqual([request, request])
  expect(e.saved).toHaveBeenCalledOnce()
})
