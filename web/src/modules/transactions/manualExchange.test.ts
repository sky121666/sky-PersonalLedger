// @vitest-environment happy-dom
import { createApp, h, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import { componentScript, flushWork } from '@/test/transactionComponent'
import { transactionDialogEnvironment } from '@/test/transactionDialog'
import { manualExchange } from './manualExchange'
import ManualExchangeDialog from './ManualExchangeDialog.vue'

vi.mock('@/design-system/components/AppDialog.vue', () => ({
  default: { setup(_: unknown, { slots }: { slots: Record<string, () => unknown> }) {
    return () => [slots.default(), slots.footer()]
  } },
}))

it('rounds once in integer cents and replaces only the conversion stamp', () => {
  const first = manualExchange('USD', '1.00', '1.005', '咖啡 ☕')
  expect(first).toEqual({ amount: '1.01', remark: '咖啡 ☕ 【折算 USD 1.00 × 1.005 CNY】' })
  expect(manualExchange('JPY', '100', '0.04994999', first.remark + ' 收据')).toEqual({
    amount: '4.99', remark: '咖啡 ☕ 【折算 JPY 100 × 0.04994999 CNY】 收据',
  })
  expect(manualExchange('HKD', '0.01', '0.5', '').amount).toBe('0.01')
})

it('rejects invalid, sub-cent and excessive values without truncating notes', () => {
  expect(manualExchange('EUR', '35184372088832.13', '1', '').error).toBeTruthy()
  for (const input of ['NaN', 'Infinity', '1e5', '-1', '0', '0.00', '1.', '1.000000001', '90071992547409.92']) {
    expect(manualExchange('USD', input, '1', '').error).toBeTruthy()
    expect(manualExchange('USD', '1', input, '').error).toBeTruthy()
  }
  expect(manualExchange('EUR', '1.001', '1', '').error).toBeTruthy()
  expect(manualExchange('JPY', '0.01', '0.49', '').error).toBeTruthy()
  expect(manualExchange('EUR', '1', '1', '旅'.repeat(500)).error).toContain('500')
})

it('keeps edits local until confirmed and emits only close on cancel', async () => {
  const apply = vi.fn(), close = vi.fn()
  const root = document.createElement('div')
  const app = createApp({ render: () => h(ManualExchangeDialog, { remark: '餐', onApply: apply, onClose: close }) })
  app.mount(root)
  try {
    const [cancel, confirm] = root.querySelectorAll('button')
    expect(confirm.disabled).toBe(true)
    root.querySelectorAll('input').forEach((field, index) => {
      field.value = index ? '7.125' : '3'
      field.dispatchEvent(new Event('input'))
    })
    await nextTick()
    cancel.click()
    expect(close).toHaveBeenCalledOnce()
    expect(apply).not.toHaveBeenCalled()
    confirm.click()
    expect(apply).toHaveBeenCalledWith({ amount: '21.38', remark: '餐 【折算 USD 3 × 7.125 CNY】' })
  } finally { app.unmount() }
})

it('fills a new transaction once and blocks transfers and stale sessions', async () => {
  const env = transactionDialogEnvironment()
  const dialog = componentScript('modules/transactions/TransactionDialog.vue',
    ['form', 'exchangeOpen', 'canExchange', 'applyExchange'], {
      ...env.mocks,
      '@/modules/identity': { authApi: { getProfile: async () => ({ id: 1 }) } },
      '@/modules/transactions/api': { transactionApi: {} },
      '@/modules/classification': {
        categoryApi: { getList: async () => [] }, tagApi: { list: async () => [] },
      },
      '@/modules/accounts': { accountApi: { getList: async () => ({ list: [] }) } },
      '@/modules/family': { familyApi: { listMembers: async () => [] } },
      '@/composables/useToast': { toast: { error: vi.fn() } },
      './attachmentCleanup': { deleteRemovedAttachments: vi.fn() },
    }, { visible: true, editId: null }, env.globals)
  try {
    await flushWork(64)
    const { form, exchangeOpen, canExchange, applyExchange } = dialog.entry
    expect(canExchange.value).toBe(true)
    form.value.type = 'transfer'
    expect(canExchange.value).toBe(false)
    form.value.type = 'income'
    exchangeOpen.value = true
    const value = manualExchange('EUR', '2', '8', '餐')
    applyExchange(value)
    expect(form.value).toMatchObject(value)
    expect(exchangeOpen.value).toBe(false)
    exchangeOpen.value = true
    env.auth.sessionGeneration++
    applyExchange(manualExchange('USD', '10', '7', ''))
    expect(exchangeOpen.value).toBe(false)
    expect(form.value).toMatchObject({ amount: '', remark: '' })
    expect(canExchange.value).toBe(false)
    await flushWork(64)
  } finally { dialog.unmount() }
})

it('advances to the rate and ignores composition and held Enter before applying', async () => {
  const apply = vi.fn()
  const root = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(ManualExchangeDialog, { remark: '', onApply: apply }) })
  app.mount(root)
  try {
    const foreign = root.querySelector<HTMLInputElement>('#exchange-foreign')!
    const rate = root.querySelector<HTMLInputElement>('[enterkeyhint="done"]')!
    const enter = (field: HTMLInputElement, init: KeyboardEventInit = {}) =>
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, ...init }))
    foreign.focus()
    foreign.value = '2'
    foreign.dispatchEvent(new Event('input'))
    expect(enter(foreign, { isComposing: true })).toBe(true)
    expect(document.activeElement).toBe(foreign)
    expect(enter(foreign)).toBe(false)
    expect(document.activeElement).toBe(rate)
    rate.value = '7.01'
    rate.dispatchEvent(new Event('input'))
    await nextTick()
    expect(enter(rate, { isComposing: true })).toBe(true)
    expect(enter(rate, { repeat: true })).toBe(false)
    expect(apply).not.toHaveBeenCalled()
    enter(rate)
    expect(apply).toHaveBeenCalledOnce()
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ amount: '14.02' }))
  } finally { app.unmount(); root.remove() }
})
