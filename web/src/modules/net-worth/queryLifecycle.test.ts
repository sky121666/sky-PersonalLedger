import { afterEach, describe, expect, it, vi } from 'vitest'
import { ledgerQueryClient, type QueryIdentity } from '@/platform/query'
import { netWorthApi, type NetWorthSnapshot } from './api'
import { confirmNetWorthDecision } from './commands'
import { netWorthKeys, netWorthQueries } from './queries'

const owner: QueryIdentity = { origin: 'http://127.0.0.1:30550', apiBase: '/api/v1', userId: 7, sessionGeneration: 3 }
const snapshot: NetWorthSnapshot = {
  contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-11-04',
  account_assets: 700, account_liabilities: 0, account_net_assets: 700,
  confirmed_receivable: 0, confirmed_payable: 0, confirmed_net_worth: 700,
  extended_net_worth: null, coverage: 'pending', pending_count: 1, account_component_count: 0,
  candidates: [], representation_targets: [],
}

afterEach(() => { ledgerQueryClient.clear(); vi.restoreAllMocks() })

describe('net worth query and command ownership', () => {
  it('keeps unknown net worth null and binds cancellation to the originating session', async () => {
    const reading = vi.spyOn(netWorthApi, 'current').mockResolvedValue(snapshot)
    const result = await ledgerQueryClient.fetchQuery(netWorthQueries.current(owner))
    expect(result.extended_net_worth).toBeNull()
    expect(result.confirmed_net_worth).toBe(700)
    expect(reading.mock.calls[0]?.[0]).toMatchObject({ _sessionGeneration: 3, signal: expect.any(AbortSignal) })
    expect(ledgerQueryClient.getQueryData(netWorthKeys.current({ ...owner, userId: 8 }))).toBeUndefined()
  })

  it('updates only the originating owner cache after a versioned confirmation', async () => {
    const payload = { source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), expected_revision: 2, decision: 'include' } as const
    const result = { ...snapshot, confirmed_receivable: 300, confirmed_net_worth: 1000 }
    const deciding = vi.spyOn(netWorthApi, 'decide').mockResolvedValue(result)
    ledgerQueryClient.setQueryData(netWorthKeys.current({ ...owner, sessionGeneration: 4 }), snapshot)
    expect(await confirmNetWorthDecision(owner, payload)).toEqual(result)
    expect(deciding.mock.calls[0]).toEqual([payload, { _sessionGeneration: 3, signal: undefined }])
    expect(ledgerQueryClient.getQueryData(netWorthKeys.current(owner))).toEqual(result)
    expect(ledgerQueryClient.getQueryData(netWorthKeys.current({ ...owner, sessionGeneration: 4 }))).toEqual(snapshot)
  })

  it('keeps the previous snapshot when confirmation has an unknown network outcome', async () => {
    ledgerQueryClient.setQueryData(netWorthKeys.current(owner), snapshot)
    vi.spyOn(netWorthApi, 'decide').mockRejectedValue(new Error('网络连接失败'))
    await expect(confirmNetWorthDecision(owner, {
      source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), expected_revision: 2, decision: 'include',
    })).rejects.toThrow('网络连接失败')
    expect(ledgerQueryClient.getQueryData(netWorthKeys.current(owner))).toEqual(snapshot)
  })

  it('does not send a confirmation before the owner is known', async () => {
    const deciding = vi.spyOn(netWorthApi, 'decide')
    await expect(confirmNetWorthDecision({ ...owner, userId: null }, {
      source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), expected_revision: 2, decision: 'include',
    })).rejects.toThrow('尚未确认当前用户')
    expect(deciding).not.toHaveBeenCalled()
  })
})
