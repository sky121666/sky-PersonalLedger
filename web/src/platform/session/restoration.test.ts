// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listenLedgerRestorations, publishLedgerRestoration } from './restoration'

afterEach(() => vi.unstubAllGlobals())

describe('cooperating ledger restoration notices', () => {
  it('invalidates local and remote editors for committed states, once for each state', () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const invalidate = vi.fn()
    const stop = listenLedgerRestorations(invalidate)
    const operation_id = crypto.randomUUID()
    publishLedgerRestoration('/api/v1:7', { operation_id, state: 'unknown' })
    publishLedgerRestoration('/api/v1:7', { operation_id, state: 'not_committed' })
    expect(invalidate).not.toHaveBeenCalled()
    publishLedgerRestoration('/api/v1:7', { operation_id, state: 'committed_pending' })
    publishLedgerRestoration('/api/v1:7', { operation_id, state: 'committed_pending' })
    expect(invalidate).toHaveBeenCalledTimes(1)
    const notice = { owner: '/api/v1:7', result: { operation_id, state: 'completed' } }
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'personal-ledger:restoration:v1:%2Fapi%2Fv1%3A7', newValue: JSON.stringify(notice),
    }))
    expect(invalidate).toHaveBeenCalledTimes(2)
    expect(invalidate.mock.calls[1]?.[0]).toEqual(notice)
    stop()
    publishLedgerRestoration('/api/v1:7', { operation_id: crypto.randomUUID(), state: 'completed' })
    expect(invalidate).toHaveBeenCalledTimes(2)
  })
})
