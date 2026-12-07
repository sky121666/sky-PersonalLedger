import { computed } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { componentScript } from '@/test/componentScript'
import { createNetWorthDecisionJournal } from './decisionJournal'
import type { NetWorthDecisionPayload, NetWorthSnapshot } from './api'
import * as query from '@/platform/query'

afterEach(() => vi.restoreAllMocks())

it('requires a new reconciliation acknowledgement when another tab replaces the pending confirmation', async () => {
  const identity = { origin: 'http://fixture.invalid', apiBase: '/api/v1', userId: 7, sessionGeneration: 1 }
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
  const journal = createNetWorthDecisionJournal(identity, storage)
  const payload: NetWorthDecisionPayload = {
    source_type: 'lending', source_id: 'original', source_revision: 'a'.repeat(64), expected_revision: 0, decision: 'include',
  }
  const first = await journal.claim(payload)
  const snapshot = { candidates: [], representation_targets: [] } as unknown as NetWorthSnapshot
  const dialog = componentScript('modules/net-worth/NetWorthReviewDialog.vue',
    ['readPending', 'reconciliationAcknowledged', 'pendingRequest'], {
      '@/platform/query': { ...query, useQueryIdentity: () => computed(() => identity) },
    }, { snapshot, loading: false, refreshError: '' }, { localStorage: storage, window: new EventTarget() })
  try {
    expect(dialog.entry.pendingRequest.value.source_id).toBe('original')
    dialog.entry.reconciliationAcknowledged.value = true
    await journal.clear(first)
    await journal.claim({ ...payload, source_id: 'replacement' })
    dialog.entry.readPending()
    expect(dialog.entry.pendingRequest.value.source_id).toBe('replacement')
    expect(dialog.entry.reconciliationAcknowledged.value).toBe(false)
  } finally { dialog.unmount() }
})
