import { describe, expect, it } from 'vitest'
import { createLedgerQueryClient } from './client'
import { ledgerQueryKey } from './keys'
import { invalidateLedgerChange } from './mutationImpact'

const owner = { origin: 'http://127.0.0.1:30550', apiBase: '/api/v1', userId: 7, sessionGeneration: 2 }

describe('ledger query isolation and invalidation', () => {
  it('keeps users, origins, generations and filter parameters in separate cache entries', () => {
    const client = createLedgerQueryClient()
    const original = ledgerQueryKey(owner, 'transactions', 'list', { month: '2026-10', accountId: 'bank' })
    client.setQueryData(original, ['october'])
    for (const identity of [
      { ...owner, origin: 'https://other.invalid' },
      { ...owner, apiBase: '/other-api/v1' },
      { ...owner, userId: 8 },
      { ...owner, sessionGeneration: 3 },
    ]) {
      expect(client.getQueryData(ledgerQueryKey(identity, 'transactions', 'list', { month: '2026-10', accountId: 'bank' }))).toBeUndefined()
    }
    expect(client.getQueryData(ledgerQueryKey(owner, 'transactions', 'list', { month: '2026-11', accountId: 'bank' }))).toBeUndefined()
    expect(client.getQueryData(original)).toEqual(['october'])
    client.clear()
  })

  it('invalidates both transaction months and their dependent read models without crossing owners', async () => {
    const client = createLedgerQueryClient()
    const oldMonth = ledgerQueryKey(owner, 'budgets', 'month', { month: '2026-10' })
    const newMonth = ledgerQueryKey(owner, 'statistics', 'overview', { month: '2026-11' })
    const nextOverview = ledgerQueryKey(owner, 'statistics', 'overview', { month: '2026-12' })
    const farOverview = ledgerQueryKey(owner, 'statistics', 'overview', { month: '2027-01' })
    const unrelatedMonth = ledgerQueryKey(owner, 'budgets', 'month', { month: '2026-12' })
    const accounts = ledgerQueryKey(owner, 'accounts', 'list')
    const tags = ledgerQueryKey(owner, 'tags', 'list')
    const otherUser = ledgerQueryKey({ ...owner, userId: 8 }, 'accounts', 'list')
    const inventory = ledgerQueryKey(owner, 'inventory', 'list')
    const family = ledgerQueryKey(owner, 'family', 'summary', { month: '2026-10' })
    const bankLogs = ledgerQueryKey(owner, 'accountLogs', 'list', { accountId: 'bank' })
    const otherLogs = ledgerQueryKey(owner, 'accountLogs', 'list', { accountId: 'unrelated' })
    for (const key of [oldMonth, newMonth, nextOverview, farOverview, unrelatedMonth, accounts, tags, otherUser, inventory, family, bankLogs, otherLogs]) client.setQueryData(key, { valid: true })
    await invalidateLedgerChange(client, owner, { kind: 'transaction', months: ['2026-10', '2026-11'], accountIds: ['bank'] })
    expect(client.getQueryState(oldMonth)?.isInvalidated).toBe(true)
    expect(client.getQueryState(newMonth)?.isInvalidated).toBe(true)
    expect(client.getQueryState(nextOverview)?.isInvalidated).toBe(true)
    expect(client.getQueryState(accounts)?.isInvalidated).toBe(true)
    expect(client.getQueryState(tags)?.isInvalidated).toBe(true)
    expect(client.getQueryState(family)?.isInvalidated).toBe(true)
    expect(client.getQueryState(bankLogs)?.isInvalidated).toBe(true)
    for (const key of [farOverview, unrelatedMonth, otherUser, inventory, otherLogs]) expect(client.getQueryState(key)?.isInvalidated).toBe(false)

    // Year rollover: December writes must invalidate January's comparison overview.
    client.setQueryData(farOverview, { valid: true })
    await invalidateLedgerChange(client, owner, { kind: 'transaction', months: ['2026-12'] })
    expect(client.getQueryState(farOverview)?.isInvalidated).toBe(true)
    client.clear()
  })

  it('surfaces a failed financial mutation after one attempt without pausing or offline replay', async () => {
    const client = createLedgerQueryClient()
    let attempts = 0
    const mutation = client.getMutationCache().build(client, {
      mutationFn: async () => { attempts++; throw new Error('响应结果未知') },
    })
    await expect(mutation.execute(undefined)).rejects.toThrow('响应结果未知')
    expect(attempts).toBe(1)
    expect(mutation.state.isPaused).toBe(false)
    expect(client.getDefaultOptions().mutations?.networkMode).toBe('always')
    client.clear()
  })

  it('cancels a query through its AbortSignal and discards the unresolved cached result', async () => {
    const client = createLedgerQueryClient()
    const key = ledgerQueryKey(owner, 'accounts', 'list')
    let aborted = false
    const reading = client.fetchQuery({
      queryKey: key,
      queryFn: ({ signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => { aborted = true; reject(new Error('取消')) })
      }),
    }).catch(() => undefined)
    await client.cancelQueries({ queryKey: key })
    await reading
    expect(aborted).toBe(true)
    expect(client.getQueryData(key)).toBeUndefined()
    client.clear()
  })
})
