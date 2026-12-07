import { describe, expect, it, vi } from 'vitest'
import { createDraftRepository, DraftConflictError, type DraftContent } from './drafts'
import { memoryDraftDatabase } from '@/test/draftDatabase'

function content(): DraftContent {
  return {
    form: {
      type: 'expense', amount: '28.5', account_id: 'cash', category_id: 'food', to_account_id: '',
      member_id: '', paid_by_member_id: '', tag_names: ['采购'], transaction_date: '2026-11-03T12:00',
      remark: '保留未提交的内容', images: '["1/transactions/A/new.pdf"]',
    },
    initialForm: 'original', editVersion: 'version-A', originalImages: '["1/transactions/A/original.pdf"]',
    originalCategory: null, editConflict: '', files: [{
      id: 'file', name: 'new.pdf', type: 'application/pdf', lastModified: 123,
      blob: new Blob(['unsubmitted attachment']), path: '1/transactions/A/new.pdf', status: 'uploaded',
    }],
  }
}

describe('durable transaction draft boundaries', () => {
  it('restores the original edit version and file bytes from a fresh repository instance', async () => {
    const { database } = memoryDraftDatabase()
    await createDraftRepository(1, database).save('A', null, content())
    const saved = await createDraftRepository(1, database).read('A')
    expect(saved?.form.remark).toBe('保留未提交的内容')
    expect(saved?.editVersion).toBe('version-A')
    expect(saved?.originalImages).toBe('["1/transactions/A/original.pdf"]')
    expect(await saved?.files[0]?.blob.text()).toBe('unsubmitted attachment')
  })

  it('separates users, API scopes and edit targets', async () => {
    const { database } = memoryDraftDatabase()
    await createDraftRepository(1, database).save('A', null, content())
    expect(await createDraftRepository(2, database).list()).toEqual([])
    expect(await createDraftRepository(1, database, '/other/api').list()).toEqual([])
    expect(await createDraftRepository(1, database).read(null)).toBeNull()
    expect(await createDraftRepository(1, database).read('B')).toBeNull()
  })

  it('prevents stale tabs from replacing or removing newer drafts', async () => {
    const { database } = memoryDraftDatabase()
    const repository = createDraftRepository(1, database)
    const first = await repository.save('A', null, content())
    const newer = content()
    newer.form.remark = '新草稿'
    await repository.save('A', first.revision, newer)
    await expect(repository.save('A', first.revision, content())).rejects.toBeInstanceOf(DraftConflictError)
    await expect(repository.remove('A', first.revision)).rejects.toBeInstanceOf(DraftConflictError)
    expect((await repository.read('A'))?.form.remark).toBe('新草稿')
  })

  it('does not overwrite malformed or future draft records', async () => {
    const { database, records } = memoryDraftDatabase()
    const key = '%2Fapi%2Fv1:1:draft:new'
    records.set(key, { version: 99, form: 'unreadable' })
    const repository = createDraftRepository(1, database)
    await expect(repository.read(null)).rejects.toThrow()
    await expect(repository.save(null, null, content())).rejects.toThrow()
    expect(records.get(key)).toEqual({ version: 99, form: 'unreadable' })
  })

  it('never persists arbitrary fields such as a credential from form state', async () => {
    const { database } = memoryDraftDatabase()
    const value = content()
    Object.assign(value.form, { access_token: 'must-not-persist' })
    await createDraftRepository(1, database).save(null, null, value)
    expect((await createDraftRepository(1, database).read(null))?.form).not.toHaveProperty('access_token')
  })

  it('migrates an uncertain request without changing key, payload or attempt', async () => {
    const { database } = memoryDraftDatabase()
    const record = {
      version: 1, userId: 1, key: '12345678-1234-1234-1234-123456789abc', attempt: 2,
      payload: { type: 'expense', amount: 28.5, account_id: 'cash', transaction_date: '2026-11-03T04:00:00Z',
        idempotency_key: '12345678-1234-1234-1234-123456789abc' },
    }
    const values = new Map([['personal-ledger:transaction-write:v1:1', JSON.stringify(record)]])
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })
    try {
      const repository = createDraftRepository(1, database)
      expect(await repository.journal.read()).toEqual({ key: record.key, payload: record.payload, attempt: 2 })
      expect(values.size).toBe(0)
      const restored = await createDraftRepository(1, database).journal.read()
      expect(restored).toEqual({ key: record.key, payload: record.payload, attempt: 2 })
      const attempt = await repository.journal.attempt(restored!)
      expect(attempt.key).toBe(record.key)
      expect(attempt.attempt).toBe(3)
      expect(await repository.journal.clear(restored!)).toBe(false)
      expect(await repository.journal.clear(attempt)).toBe(true)
    } finally { vi.unstubAllGlobals() }
  })

  it('keeps a legacy pending request if durable migration fails', async () => {
    const { database } = memoryDraftDatabase()
    const legacy = JSON.stringify({
      version: 1, userId: 1, key: '12345678-1234-1234-1234-123456789abc', attempt: 1,
      payload: { type: 'expense', amount: 10, account_id: 'cash', transaction_date: '2026-11-03T04:00:00Z',
        idempotency_key: '12345678-1234-1234-1234-123456789abc' },
    })
    const remove = vi.fn()
    vi.stubGlobal('sessionStorage', { getItem: () => legacy, removeItem: remove })
    try {
      const repository = createDraftRepository(1, { ...database, changeMany: async () => { throw Error('unavailable') } })
      await expect(repository.journal.read()).rejects.toThrow('unavailable')
      expect(remove).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })

  it('only stages one creation intent and retains a newer confirmation attempt', async () => {
    const { database } = memoryDraftDatabase()
    const repository = createDraftRepository(1, database)
    const saved = await repository.save(null, null, content())
    const first = repository.journal
    const second = createDraftRepository(1, database).journal
    const payload = { type: 'expense' as const, amount: 10, account_id: 'cash', transaction_date: '2026-11-03T04:00:00Z' }
    const staged = await first.stage(payload, saved.revision)
    await expect(second.stage({ ...payload, amount: 20 }, saved.revision)).rejects.toThrow('已有待确认')
    const old = await first.attempt(staged)
    const newer = await second.attempt(old)
    expect(await first.clear(old)).toBe(false)
    expect(await second.clear(newer)).toBe(true)
  })

  it('cannot stage a consumed snapshot or resurrect its completed request', async () => {
    const { database } = memoryDraftDatabase()
    const repository = createDraftRepository(1, database)
    const saved = await repository.save(null, null, content())
    const payload = { type: 'expense' as const, amount: 10, account_id: 'cash', transaction_date: '2026-11-03T04:00:00Z' }
    const staged = await repository.journal.stage(payload, saved.revision)
    const attempt = await repository.journal.attempt(staged)
    expect(await repository.journal.complete(attempt)).toBe(true)
    expect(await repository.read(null)).toBeNull()
    await expect(repository.journal.stage(payload, saved.revision)).rejects.toThrow()
    await expect(repository.journal.attempt(attempt)).rejects.toThrow()
    expect(await repository.journal.read()).toBeNull()
  })

  it('keeps a pending snapshot immutable across tabs without erasing the unsent edit', async () => {
    const { database } = memoryDraftDatabase()
    const repository = createDraftRepository(1, database)
    const saved = await repository.save(null, null, content())
    const payload = { type: 'expense' as const, amount: 10, account_id: 'cash', transaction_date: '2026-11-03T04:00:00Z' }
    await repository.journal.stage(payload, saved.revision)
    const newer = content()
    newer.form.remark = '不得静默替换的不同输入'
    await expect(repository.save(null, saved.revision, newer)).rejects.toThrow()
    expect((await repository.read(null))?.form.remark).toBe('保留未提交的内容')
  })

  it('does not reimport a completed legacy request from another tab storage copy', async () => {
    const { database } = memoryDraftDatabase()
    const key = '12345678-1234-1234-1234-123456789abc'
    const raw = JSON.stringify({
      version: 1, userId: 1, key, attempt: 1,
      payload: { type: 'expense', amount: 10, account_id: 'cash', transaction_date: '2026-11-03T04:00:00Z', idempotency_key: key },
    })
    const firstTab = new Map([['personal-ledger:transaction-write:v1:1', raw]])
    const secondTab = new Map(firstTab)
    let tab = firstTab
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => tab.get(key) ?? null,
      removeItem: (key: string) => { tab.delete(key) },
    })
    try {
      const repository = createDraftRepository(1, database)
      const pending = await repository.journal.read()
      expect(await repository.journal.complete(pending!)).toBe(true)
      await repository.save(null, null, content())
      tab = secondTab
      expect(await repository.journal.read()).toBeNull()
      expect((await repository.read(null))?.form.remark).toBe('保留未提交的内容')
      const next = await repository.journal.stage({ type: 'expense', amount: 20, account_id: 'cash',
        transaction_date: '2026-11-03T04:00:00Z' }, (await repository.read(null))!.revision)
      tab.set('personal-ledger:transaction-write:v1:1', raw)
      expect(await repository.journal.read()).toEqual(next)
    } finally { vi.unstubAllGlobals() }
  })

  it('keeps a snapshot binding when the same legacy intent is migrated and source cleanup fails', async () => {
    const { database } = memoryDraftDatabase()
    const repository = createDraftRepository(1, database)
    const saved = await repository.save(null, null, content())
    const pending = await repository.journal.stage({
      type: 'expense', amount: 10, account_id: 'cash', transaction_date: '2026-11-03T04:00:00Z',
    }, saved.revision)
    const raw = JSON.stringify({ version: 1, userId: 1, ...pending })
    vi.stubGlobal('sessionStorage', {
      getItem: () => raw,
      removeItem: () => { throw Error('session storage read-only') },
    })
    try {
      expect(await repository.journal.read()).toEqual(pending)
      expect(await repository.journal.complete(pending)).toBe(true)
      expect(await repository.read(null)).toBeNull()
      expect(await repository.journal.read()).toBeNull()
    } finally { vi.unstubAllGlobals() }
  })
})
