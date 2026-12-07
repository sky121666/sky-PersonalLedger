import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDraftRepository } from './drafts'
import { memoryDraftDatabase } from '@/test/draftDatabase'
import { compatibilityAttachmentBytes, createTransactionDraftSamples, pendingCompatibilitySamples } from '@/test/fixtures/compatibility'
import { getCategoryEmoji } from '@/modules/classification'
import { getAccountTypeName } from '@/modules/accounts'

afterEach(() => vi.unstubAllGlobals())

describe('core T5 compatibility without storage format migration', () => {
  it.each(['legacyBlob', 'persistedBytes'] as const)('reads %s drafts with their original revision, appearance and attachment bytes without writing', async format => {
    const { database, records } = memoryDraftDatabase()
    const sample = createTransactionDraftSamples()[format]
    const key = '%2Fapi%2Fv1:928:draft:edit:transaction'
    records.set(key, sample)
    const change = vi.spyOn(database, 'change')
    const changeMany = vi.spyOn(database, 'changeMany')
    const draft = await createDraftRepository(928, database).read('transaction')
    expect(draft?.revision).toBe('t0-draft-revision')
    expect(draft?.editVersion).toBe('fixture-transaction-version-1')
    expect(draft?.originalCategory?.color).toBe('#34c759')
    expect(getCategoryEmoji('餐饮', draft?.originalCategory?.icon)).toBe('utensils')
    expect([...new Uint8Array(await draft!.files[0]!.blob.arrayBuffer())]).toEqual([...compatibilityAttachmentBytes])
    expect(records.get(key)).toBe(sample)
    expect(change).not.toHaveBeenCalled()
    expect(changeMany).not.toHaveBeenCalled()
  })

  it.each(['future', 'ownerless', 'wrong-owner', 'broken'] as const)('preserves and blocks an unreadable %s financial intent', async variant => {
    const { database, records } = memoryDraftDatabase()
    vi.stubGlobal('sessionStorage', { getItem: () => null })
    const sample: Record<string, unknown> = structuredClone(pendingCompatibilitySamples.transaction)
    if (variant === 'future') sample.version = 99
    if (variant === 'ownerless') delete sample.userId
    if (variant === 'wrong-owner') sample.userId = 929
    if (variant === 'broken') sample.payload = null
    const key = '%2Fapi%2Fv1:928:write'
    records.set(key, sample)
    await expect(createDraftRepository(928, database).journal.read()).rejects.toThrow()
    expect(records.get(key)).toBe(sample)
  })

  it('restores the exact existing intent and only advances its attempt on explicit retry', async () => {
    const { database, records } = memoryDraftDatabase()
    vi.stubGlobal('sessionStorage', { getItem: () => null })
    records.set('%2Fapi%2Fv1:928:write', structuredClone(pendingCompatibilitySamples.transaction))
    const journal = createDraftRepository(928, database).journal
    const original = await journal.read()
    expect(original?.attempt).toBe(2)
    expect(original?.key).toBe('12345678-1234-4234-9234-123456789abc')
    const retried = await journal.attempt(original!)
    expect(retried.payload).toEqual(original?.payload)
    expect(retried.key).toBe(original?.key)
    expect(retried.attempt).toBe(3)
    expect(await journal.clear(original!)).toBe(false)
    expect((await journal.read())?.attempt).toBe(3)
  })

  it('returns historical icons verbatim and only falls back for missing values', () => {
    for (const icon of ['🍽️', 'utensils', 'mdi:food', '★']) expect(getCategoryEmoji('餐饮', icon)).toBe(icon)
    expect(getCategoryEmoji('餐饮')).toBe('🍽️')
    expect(getCategoryEmoji('自定义分类')).toBe('💳')
    expect(getAccountTypeName('unavailable-historical-type')).toBe('未知账户')
  })
})
