import { describe, expect, it, vi } from 'vitest'
import { createNetWorthDecisionJournal } from './decisionJournal'
import type { NetWorthDecisionPayload } from './api'

const owner = { origin: 'http://127.0.0.1:30550', apiBase: '/api/v1', userId: 7, sessionGeneration: 3 }
const payload: NetWorthDecisionPayload = {
  source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), expected_revision: 2, decision: 'include',
}

function fixture() {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
  return { values, storage, journal: createNetWorthDecisionJournal(owner, storage) }
}

describe('durable versioned net worth confirmations', () => {
  it('retains the exact original payload and attempt across reopening and session renewal', async () => {
    const fixtureValue = fixture()
    const first = await fixtureValue.journal.claim(payload)
    const reopened = createNetWorthDecisionJournal({ ...owner, sessionGeneration: 4 }, fixtureValue.storage)
    expect(reopened.read()).toEqual(first)
    const retry = await reopened.claim()
    expect(retry.payload).toEqual(payload)
    expect(retry.attempt).toBe(2)
    await expect(reopened.claim({ ...payload, decision: 'pending' })).rejects.toThrow('未确认')
    expect(reopened.read()?.payload).toEqual(payload)
  })

  it('serializes competing tabs and only lets the latest confirmation consume the record', async () => {
    const fixtureValue = fixture()
    const second = createNetWorthDecisionJournal(owner, fixtureValue.storage)
    const results = await Promise.allSettled([fixtureValue.journal.claim(payload), second.claim(payload)])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const record = fixtureValue.journal.read()!
    const retry = await second.claim()
    expect(await fixtureValue.journal.clear(record)).toBe(false)
    expect(await second.clear(retry)).toBe(true)
    expect(second.read()).toBeNull()
  })

  it('never authorizes a send when storage failed, and preserves unknown formats', async () => {
    const fixtureValue = fixture()
    vi.spyOn(fixtureValue.storage, 'setItem').mockImplementationOnce(() => { throw new Error('quota') })
    await expect(fixtureValue.journal.claim(payload)).rejects.toThrow('尚未发送')
    await fixtureValue.journal.claim(payload)
    const key = [...fixtureValue.values.keys()][0]!
    fixtureValue.values.set(key, JSON.stringify({ version: 2, payload }))
    expect(() => fixtureValue.journal.read()).toThrow('保留')
    await expect(fixtureValue.journal.claim(payload)).rejects.toThrow('保留')
    expect(JSON.parse(fixtureValue.values.get(key)!).version).toBe(2)
  })

  it('isolates user, origin and API scopes without generating a new HTTP key', async () => {
    const fixtureValue = fixture()
    await fixtureValue.journal.claim(payload)
    for (const identity of [{ ...owner, userId: 8 }, { ...owner, apiBase: '/other/api' }, { ...owner, origin: 'https://other.invalid' }]) {
      expect(createNetWorthDecisionJournal(identity, fixtureValue.storage).read()).toBeNull()
    }
    expect(fixtureValue.journal.read()?.payload).not.toHaveProperty('idempotency_key')
    expect(() => createNetWorthDecisionJournal({ ...owner, userId: null }, fixtureValue.storage)).toThrow('用户')
  })
})
