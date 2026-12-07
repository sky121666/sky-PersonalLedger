// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import TransactionFiltersDialog from './TransactionFiltersDialog.vue'

vi.mock('@/design-system/components/AppDialog.vue', () => ({
  default: { template: '<section><slot /><footer><slot name="footer" /></footer></section>' },
}))

const disposals: (() => void)[] = []
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  document.body.innerHTML = ''
})

function editor(filters: Record<string, unknown>) {
  const wrapper = mount(TransactionFiltersDialog, {
    props: {
      filters, keyword: '保留关键字', returnFocus: null,
      options: { loading: false, error: '', choices: { account_id: [], category_id: [], member_id: [], tag_name: [] } },
    },
    attachTo: document.body,
    global: { stubs: { SelectionControl: true, OptionPicker: true } },
  })
  disposals.push(() => wrapper.unmount())
  return wrapper
}

async function apply(wrapper: ReturnType<typeof editor>) {
  await wrapper.findAll('button').find(button => button.text() === '应用筛选')!.trigger('click')
  await flushPromises()
}

describe('F23 filter error ownership and focus', () => {
  it.each([
    { min_amount: 20, max_amount: 10 },
    { min_amount: 1.234 },
  ])('expands hidden amount errors without marking dates invalid: %j', async filters => {
    const wrapper = editor(filters)
    await apply(wrapper)
    expect(wrapper.emitted('apply')).toBeUndefined()
    expect(wrapper.findAll('input[type="date"]').every(input => input.attributes('aria-invalid') !== 'true')).toBe(true)
    expect((wrapper.get('details').element as HTMLDetailsElement).open).toBe(true)
    const invalidAmount = wrapper.get('input[type="number"][aria-invalid="true"]')
    expect(document.activeElement).toBe(invalidAmount.element)
    const errorId = invalidAmount.attributes('aria-describedby')
    expect(errorId).toBeTruthy()
    expect(wrapper.get(`#${errorId}`).text()).toMatch(/金额/)
  })

  it('focuses a reversed date range without marking amounts invalid, then applies the corrected draft', async () => {
    const wrapper = editor({ start_date: '2026-11-04', end_date: '2026-11-03', min_amount: 12.34 })
    await apply(wrapper)
    const dates = wrapper.findAll('input[type="date"]')
    expect(dates[0]!.attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(dates[0]!.element)
    expect(wrapper.findAll('input[type="number"]').every(input => input.attributes('aria-invalid') !== 'true')).toBe(true)
    await dates[1]!.setValue('2026-11-05')
    await apply(wrapper)
    expect(wrapper.emitted('apply')).toEqual([[{
      start_date: '2026-11-04', end_date: '2026-11-05', min_amount: 12.34, keyword: '保留关键字',
    }]])
  })

  it('separates an invalid statistics scope from both date and amount errors and reveals its controls', async () => {
    const wrapper = editor({ scope: 'statistics', type: 'transfer', with_summary: true, include_system: true })
    await apply(wrapper)
    expect(wrapper.emitted('apply')).toBeUndefined()
    expect((wrapper.get('details').element as HTMLDetailsElement).open).toBe(true)
    const invalidScope = wrapper.get('[role="group"][aria-label="查询口径条件"]')
    expect(document.activeElement).toBe(invalidScope.element)
    expect(invalidScope.attributes('aria-invalid')).toBe('true')
    expect(wrapper.findAll('input[type="date"], input[type="number"]').every(input => input.attributes('aria-invalid') !== 'true')).toBe(true)
  })
})
