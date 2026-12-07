import { describe, expect, it } from 'vitest'
import { accountCreateFormSchema, accountEditFormSchema } from './accountFormSchema'

const state = { name: ' 原名 ', type: 'credit', icon: 'credit-card', color: '#007aff',
  initial_balance: '123.45', debt_tracking_mode: 'managed' }

describe('account editor schemas', () => {
  it('validates the existing managed-debt precision rule without changing input or financial values', () => {
    expect(accountCreateFormSchema.parse(state)).toEqual(state)
    for (const initial_balance of ['1.001', '-1', '1e3', '9007199254740992']) {
      const result = accountCreateFormSchema.safeParse({ ...state, initial_balance })
      expect(result.success).toBe(false)
      if (!result.success) expect(result.error.issues[0]?.path).toEqual(['initial_balance'])
    }
  })

  it('accepts native number-model values and retains legacy negative balances', () => {
    expect(accountCreateFormSchema.parse({ ...state, initial_balance: 123.45 }).initial_balance).toBe(123.45)
    expect(accountCreateFormSchema.parse({ ...state, debt_tracking_mode: 'legacy', initial_balance: '-123.45' })
      .initial_balance).toBe('-123.45')
  })

  it('rejects a blank name without trimming a valid historical name', () => {
    expect(accountEditFormSchema.safeParse({ ...state, name: '   ' }).success).toBe(false)
    expect(accountEditFormSchema.parse(state).name).toBe(' 原名 ')
  })
})
