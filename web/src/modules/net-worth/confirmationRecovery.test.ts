import { afterEach, describe, expect, it, vi } from 'vitest'
import { ledgerQueryClient, type QueryIdentity } from '@/platform/query'
import { executeNetWorthConfirmation, reconcileNetWorthConfirmation } from './commands'
import { createNetWorthDecisionJournal } from './decisionJournal'
import { netWorthApi, type NetWorthDecisionPayload, type NetWorthSnapshot } from './api'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'

const owner: QueryIdentity = { origin: 'http://127.0.0.1:30550', apiBase: '/api/v1', userId: 7, sessionGeneration: 3 }
const payload: NetWorthDecisionPayload = {
  source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), expected_revision: 0, decision: 'include',
}
const snapshot: NetWorthSnapshot = {
  contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-11-04',
  account_assets: 700, account_liabilities: 0, account_net_assets: 700,
  confirmed_receivable: 300, confirmed_payable: 0, confirmed_net_worth: 1000,
  extended_net_worth: 1000, coverage: 'complete', pending_count: 0, account_component_count: 0,
  candidates: [], representation_targets: [],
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

afterEach(() => { vi.restoreAllMocks(); ledgerQueryClient.clear() })

describe('net worth unknown result recovery', () => {
  it('cannot archive a replacement journal using the acknowledgement of an earlier record', async () => {
    const testFixture = fixture()
    const first = await testFixture.journal.claim(payload)
    await testFixture.journal.rejectObsolete(first, 409)
    const reviewed = testFixture.journal.read()!
    await testFixture.journal.clear(reviewed)
    const replacement = await testFixture.journal.claim({ ...payload, source_id: 'replacement' })
    await testFixture.journal.rejectObsolete(replacement, 409)
    vi.spyOn(netWorthApi, 'current').mockResolvedValue(snapshot)
    await expect(reconcileNetWorthConfirmation(owner, testFixture.journal, snapshot, reviewed)).rejects.toThrow('原确认记录已变化')
    expect(testFixture.journal.read()?.nonce).toBe(replacement.nonce)
    expect([...testFixture.values.keys()].some(key => key.startsWith('personal-ledger:net-worth-reconciled:'))).toBe(false)
  })
  it.each([404, 409])('does not treat renewal HTTP %s as a definitive rejection of a financial decision', async status => {
    const testFixture = fixture()
    vi.spyOn(netWorthApi, 'decide').mockRejectedValue(new SessionUnavailableError(status))
    await expect(executeNetWorthConfirmation(owner, testFixture.journal, payload)).rejects.toThrow('登录续期暂时不可用')
    expect(testFixture.journal.read()?.payload).toEqual(payload)
    await expect(executeNetWorthConfirmation(owner, testFixture.journal)).rejects.toThrow('登录续期暂时不可用')
    expect(testFixture.journal.read()?.rejected).toBeUndefined()
    expect(testFixture.journal.read()?.attempt).toBe(2)
  })
  it('retains an unknown confirmation despite a later conflict and retries only the original version', async () => {
    const testFixture = fixture()
    const sending = vi.spyOn(netWorthApi, 'decide')
      .mockRejectedValueOnce(new Error('response lost'))
      .mockRejectedValueOnce(Object.assign(new Error('source changed'), { status: 409 }))
      .mockResolvedValueOnce(snapshot)
    await expect(executeNetWorthConfirmation(owner, testFixture.journal, payload)).rejects.toThrow('response lost')
    const reopened = createNetWorthDecisionJournal({ ...owner, sessionGeneration: 4 }, testFixture.storage)
    await expect(executeNetWorthConfirmation(owner, reopened)).rejects.toThrow('source changed')
    expect(reopened.read()?.payload).toEqual(payload)
    expect(await executeNetWorthConfirmation(owner, reopened)).toEqual(snapshot)
    expect(reopened.read()).toBeNull()
    expect(sending.mock.calls.map(call => call[0])).toEqual([payload, payload, payload])
  })

  it('releases a definitively rejected first confirmation but never sends without durable storage', async () => {
    const testFixture = fixture()
    const sending = vi.spyOn(netWorthApi, 'decide').mockRejectedValue(Object.assign(new Error('conflict'), { status: 409 }))
    await expect(executeNetWorthConfirmation(owner, testFixture.journal, payload)).rejects.toThrow('conflict')
    expect(testFixture.journal.read()).toBeNull()
    testFixture.storage.setItem = () => { throw new Error('quota') }
    await expect(executeNetWorthConfirmation(owner, testFixture.journal, payload)).rejects.toThrow('尚未发送')
    expect(sending).toHaveBeenCalledTimes(1)
  })

  it('keeps a successful request until local acknowledgement storage is repaired', async () => {
    const testFixture = fixture()
    const sending = vi.spyOn(netWorthApi, 'decide').mockResolvedValue(snapshot)
    vi.spyOn(testFixture.storage, 'removeItem').mockImplementationOnce(() => { throw new Error('quota') })
    await expect(executeNetWorthConfirmation(owner, testFixture.journal, payload)).rejects.toThrow('quota')
    expect(testFixture.journal.read()?.payload).toEqual(payload)
    expect(await executeNetWorthConfirmation(owner, testFixture.journal)).toEqual(snapshot)
    expect(sending.mock.calls.map(call => call[0])).toEqual([payload, payload])
    expect(testFixture.journal.read()).toBeNull()
  })

  it('archives the immutable unknown record after explicit review of a superseded source, without sending another decision', async () => {
    const testFixture = fixture()
    const decide = vi.spyOn(netWorthApi, 'decide')
      .mockRejectedValueOnce(new Error('lost response'))
      .mockRejectedValueOnce(Object.assign(new Error('source changed'), { status: 409 }))
    await expect(executeNetWorthConfirmation(owner, testFixture.journal, payload)).rejects.toThrow('lost response')
    await expect(executeNetWorthConfirmation(owner, testFixture.journal)).rejects.toThrow('source changed')
    const original = testFixture.journal.read()!
    const current = { ...snapshot, as_of: '2026-11-04T12:00:00Z' }
    vi.spyOn(netWorthApi, 'current').mockResolvedValue(current)
    expect(await reconcileNetWorthConfirmation(owner, testFixture.journal, current, original)).toEqual(current)
    expect(testFixture.journal.read()).toBeNull()
    const archive = [...testFixture.values.entries()].find(([key]) => key.startsWith('personal-ledger:net-worth-reconciled:'))
    expect(JSON.parse(archive![1])).toMatchObject({ record: original, historicalOutcome: 'unknown', reviewedAt: current.as_of })
    expect(decide).toHaveBeenCalledTimes(2)
    expect((await testFixture.journal.claim({ ...payload, source_id: 'another-source' })).payload.source_id).toBe('another-source')
  })

  it('keeps the original record when no terminal retry or no changed version proves obsolescence', async () => {
    const testFixture = fixture()
    vi.spyOn(netWorthApi, 'decide').mockRejectedValue(new Error('lost response'))
    await expect(executeNetWorthConfirmation(owner, testFixture.journal, payload)).rejects.toThrow()
    vi.spyOn(netWorthApi, 'current').mockResolvedValue(snapshot)
    await expect(reconcileNetWorthConfirmation(owner, testFixture.journal, snapshot, testFixture.journal.read()!)).rejects.toThrow('先重试同一确认')
    expect(testFixture.journal.read()?.payload).toEqual(payload)
    expect(testFixture.values.size).toBe(1)
  })

  it('requires another review when the latest source changes again and retains pending on archive storage failure', async () => {
    const testFixture = fixture()
    vi.spyOn(netWorthApi, 'decide')
      .mockRejectedValueOnce(new Error('lost response'))
      .mockRejectedValue(Object.assign(new Error('source changed'), { status: 409 }))
    await expect(executeNetWorthConfirmation(owner, testFixture.journal, payload)).rejects.toThrow()
    await expect(executeNetWorthConfirmation(owner, testFixture.journal)).rejects.toThrow()
    const current: NetWorthSnapshot = {
      ...snapshot,
      candidates: [{
        ...payload, source_revision: 'b'.repeat(64), decision_revision: 1, title: '当前来源',
        side: 'asset', amount: 300, can_include: true, deleted: false,
      }],
    }
    const reading = vi.spyOn(netWorthApi, 'current').mockResolvedValue(current)
    await expect(reconcileNetWorthConfirmation(owner, testFixture.journal, snapshot, testFixture.journal.read()!)).rejects.toThrow('再次变化')
    expect(testFixture.journal.read()).not.toBeNull()
    testFixture.storage.setItem = () => { throw Error('quota') }
    await expect(reconcileNetWorthConfirmation(owner, testFixture.journal, current, testFixture.journal.read()!)).rejects.toThrow('quota')
    expect(testFixture.journal.read()).not.toBeNull()
    expect(reading).toHaveBeenCalledTimes(2)
  })
})
