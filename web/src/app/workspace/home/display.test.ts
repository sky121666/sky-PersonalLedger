import { describe, expect, it } from 'vitest'
import { addHomeDisplayWidget, moveHomeDisplayWidget, retainDisplayWidgets, restoreDisplayWidget } from './display'
import { createDefaultHomeLayout } from './model'
import { createAccountWidget } from './preferences'

describe('simple home card management', () => {
  it('uses one reading order on both viewports without changing saved card presentations', () => {
    const initial = createDefaultHomeLayout()
    initial.widgets.find(widget => widget.id === 'budget')!.sizes.desktop = 'large'
    initial.orders.mobile = ['transactions', 'net-assets', 'accounts', 'monthly-flow', 'budget', 'spending', 'reminders']
    const moved = moveHomeDisplayWidget(initial, 'mobile', 'budget', -20)
    expect(moved.orders.desktop).toEqual(['budget', 'transactions', 'net-assets', 'accounts', 'monthly-flow', 'spending', 'reminders'])
    expect(moved.orders.mobile).toEqual(moved.orders.desktop)
    expect(moved.widgets).toEqual(initial.widgets)
    expect(initial.orders.desktop).toEqual(['monthly-flow', 'budget', 'spending', 'transactions', 'net-assets', 'accounts', 'reminders'])
    expect(initial.orders.mobile[0]).toBe('transactions')
    expect(() => moveHomeDisplayWidget(initial, 'desktop', 'missing', 1)).toThrow()
  })

  it('appends a restored card while retaining its previous sizes and avoiding duplicate content', () => {
    const remembered = createDefaultHomeLayout()
    remembered.widgets.find(widget => widget.id === 'budget')!.sizes.desktop = 'large'
    const current = structuredClone(remembered)
    current.widgets = current.widgets.filter(widget => widget.id !== 'budget')
    for (const viewport of ['desktop', 'mobile'] as const) current.orders[viewport] = current.orders[viewport].filter(id => id !== 'budget')
    const added = addHomeDisplayWidget(current, remembered, 'desktop', 'budget')
    expect(added.orders.desktop).toEqual(['monthly-flow', 'spending', 'transactions', 'net-assets', 'accounts', 'reminders', 'budget'])
    expect(added.orders.mobile).toEqual(added.orders.desktop)
    expect(added.widgets[added.widgets.length - 1]?.sizes).toEqual({ desktop: 'large', mobile: 'small' })
    expect(current.widgets).toHaveLength(6)
    expect(() => addHomeDisplayWidget(added, remembered, 'desktop', 'budget')).toThrow()
  })

  it('requires an account, allows different account cards and rejects repeating the same account', () => {
    const initial = createDefaultHomeLayout()
    expect(() => addHomeDisplayWidget(initial, null, 'desktop', 'account')).toThrow()
    const bank = addHomeDisplayWidget(initial, null, 'desktop', 'account', ' bank ')
    const credit = addHomeDisplayWidget(bank, null, 'mobile', 'account', 'credit')
    expect(credit.widgets.filter(widget => widget.kind === 'account').map(widget => widget.config.accountId)).toEqual(['bank', 'credit'])
    expect(credit.widgets[credit.widgets.length - 1]?.sizes).toEqual({ desktop: 'small', mobile: 'medium' })
    expect(() => addHomeDisplayWidget(credit, null, 'desktop', 'account', 'bank')).toThrow()
    expect(initial.widgets).toHaveLength(7)
  })
})

describe('hidden home display restoration', () => {
  it('restores both sizes, account configuration and independent order without mutating inputs', () => {
    const remembered = createDefaultHomeLayout()
    const account = createAccountWidget('bank')
    account.sizes.desktop = 'medium'
    remembered.widgets.push(account)
    remembered.orders.desktop.splice(2, 0, account.id)
    remembered.orders.mobile.unshift(account.id)
    const current = structuredClone(remembered)
    current.widgets = current.widgets.filter(widget => widget.id !== account.id)
    current.orders.desktop = ['transactions', 'budget', 'net-assets', 'accounts', 'monthly-flow', 'spending', 'reminders']
    current.orders.mobile.shift()
    const restored = restoreDisplayWidget(current, remembered, account.id)
    expect(restored.widgets.find(widget => widget.id === account.id)).toEqual({ id: 'account-bank', kind: 'account', config: { accountId: 'bank' }, sizes: { desktop: 'medium', mobile: 'medium' } })
    expect(restored.orders.desktop.filter(id => id !== account.id)).toEqual(current.orders.desktop)
    expect(restored.orders.mobile).toEqual(['account-bank', 'monthly-flow', 'budget', 'spending', 'transactions', 'net-assets', 'accounts', 'reminders'])
    expect(current.widgets).toHaveLength(7)
  })

  it('retains multiple hidden rows and restores their original positions in either order', () => {
    const original = createDefaultHomeLayout()
    const current = structuredClone(original)
    current.widgets = current.widgets.filter(widget => !['budget', 'reminders'].includes(widget.id))
    for (const viewport of ['desktop', 'mobile'] as const) current.orders[viewport] = current.orders[viewport].filter(id => !['budget', 'reminders'].includes(id))
    const retained = retainDisplayWidgets(current, original)
    const restored = restoreDisplayWidget(restoreDisplayWidget(current, retained, 'reminders'), retained, 'budget')
    expect(restored.orders.desktop).toEqual(['monthly-flow', 'budget', 'spending', 'transactions', 'net-assets', 'accounts', 'reminders'])
    expect(restored.orders.mobile).toEqual(['monthly-flow', 'budget', 'spending', 'transactions', 'net-assets', 'accounts', 'reminders'])
  })
})
