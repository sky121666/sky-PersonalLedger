import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { bindSessionPort } from '@/platform/session/port'
import { ledgerQueryClient } from './client'
import { currentQueryIdentity } from './identity'
import { ledgerQueryKey } from './keys'
import { accountCommands } from '@/modules/accounts/commands'
import { categoryCommands, tagCommands } from '@/modules/classification/commands'
import { accountApi } from '@/modules/accounts/api'
import { categoryApi } from '@/modules/classification/categoryApi'
import { tagApi } from '@/modules/classification/tagApi'
import { deferred } from '@/test/componentScript'

vi.mock('@/modules/accounts/api', () => ({ accountApi: { update: vi.fn() } }))
vi.mock('@/modules/classification/categoryApi', () => ({ categoryApi: { update: vi.fn() } }))
vi.mock('@/modules/classification/tagApi', () => ({ tagApi: { delete: vi.fn() } }))

const session = reactive({ userId: 7, sessionGeneration: 1, accessToken: 'fixture', refresh: async () => false, clearSession() {}, onExpired() {} })
beforeEach(() => { session.userId = 7; session.sessionGeneration = 1; bindSessionPort(session) })
afterEach(() => { ledgerQueryClient.clear(); vi.resetAllMocks() })

describe('command invalidation retains its original owner', () => {
  it.each([
    ['account', 'user'], ['category', 'user'], ['tag', 'user'],
    ['account', 'generation'], ['category', 'generation'], ['tag', 'generation'],
  ] as const)('%s completion cannot invalidate the next %s', async (kind, change) => {
    const pending = deferred<any>()
    vi.mocked(accountApi.update).mockReturnValue(pending.promise)
    vi.mocked(categoryApi.update).mockReturnValue(pending.promise)
    vi.mocked(tagApi.delete).mockReturnValue(pending.promise)
    const old = currentQueryIdentity()
    const oldKey = ledgerQueryKey(old, kind === 'account' ? 'accounts' : 'categories', 'list')
    ledgerQueryClient.setQueryData(oldKey, ['old'])
    const command = kind === 'account' ? accountCommands.update('cash', { name: '改名' })
      : kind === 'category' ? categoryCommands.update('food', { name: '改名' }) : tagCommands.delete('tag')
    if (change === 'user') session.userId = 8
    session.sessionGeneration++
    const nextKey = ledgerQueryKey(currentQueryIdentity(), kind === 'account' ? 'accounts' : 'categories', 'list')
    ledgerQueryClient.setQueryData(nextKey, ['next'])
    pending.resolve({ id: 'saved' })
    await command
    expect(ledgerQueryClient.getQueryState(nextKey)?.isInvalidated).toBe(false)
    expect(ledgerQueryClient.getQueryData(nextKey)).toEqual(['next'])
  })

  it('still invalidates the matching current owner after successful completion', async () => {
    const key = ledgerQueryKey(currentQueryIdentity(), 'accounts', 'list')
    ledgerQueryClient.setQueryData(key, ['cash'])
    vi.mocked(accountApi.update).mockResolvedValue({ id: 'cash' } as any)
    await accountCommands.update('cash', { name: '日常现金' })
    expect(ledgerQueryClient.getQueryState(key)?.isInvalidated).toBe(true)
  })
})
