import { describe, it, expect, vi } from 'vitest'
import { createRestoreSession, restoreFileWarnings } from './restoreSession'
import { deferred } from '@/test/componentScript'
import * as restoration from '@/platform/session/restoration'

function fixture() {
  const values = new Map<string, string>()
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v) }, removeItem: (k: string) => { values.delete(k) } } as Storage
  const transport = { send: vi.fn(), check: vi.fn() }
  const file = new File(['{}'], 'synthetic-backup.json')
  let tail = Promise.resolve()
  const lock = <T>(_key: string, action: () => T): Promise<T> => { const run = tail.then(action); tail = run.then(() => undefined, () => undefined); return run }
  return { values, storage, transport, file, lock, session: createRestoreSession(storage, 'api:user-a', transport, lock) }
}

describe('restore operation lifecycle', () => {
  it('does not resend after response loss, closing, reopening or changing selected file', async () => {
    const f = fixture()
    f.transport.send.mockRejectedValue(Error('lost'))
    f.transport.check.mockRejectedValue(Error('offline'))
    await f.session.start(f.file)
    const id = f.session.pending.value!.id
    await f.session.start(new File(['different'], 'different.json'))
    const reopened = createRestoreSession(f.storage, 'api:user-a', f.transport, f.lock)
    await reopened.start(f.file)
    expect(f.transport.send).toHaveBeenCalledTimes(1)
    expect(reopened.pending.value!.id).toBe(id)
    expect(reopened.canStart.value).toBe(false)
    f.transport.check.mockResolvedValue({ operation_id: id, state: 'completed', warnings: ['legacy warning'] })
    await reopened.check()
    expect(reopened.result.value?.state).toBe('completed')
    expect(reopened.result.value?.warnings).toEqual(['legacy warning'])
    expect(await reopened.acknowledge()).toBe(true)
    expect([...f.values.keys()]).toEqual(['personal-ledger:restoration:v1:api%3Auser-a'])
    expect(JSON.parse([...f.values.values()][0]!).result).toEqual({ operation_id: id, state: 'completed' })
  })
  it('never releases the pending fence if persisting the completed ledger identity fails', async () => {
    const f = fixture()
    f.transport.send.mockImplementation(async (_file, id) => ({ operation_id: id, state: 'completed' }))
    await f.session.start(f.file)
    f.storage.setItem = () => { throw Error('quota') }
    expect(await f.session.acknowledge()).toBe(false)
    expect(f.values.has('personal-ledger:restore:v1:api%3Auser-a')).toBe(true)
    expect(f.session.canStart.value).toBe(false)
  })
  it('blocks double submission while the first write is active', async () => {
    const f = fixture(); const response = deferred()
    f.transport.send.mockReturnValue(response.promise)
    const writing = f.session.start(f.file)
    await f.session.start(f.file)
    await vi.waitFor(() => expect(f.transport.send).toHaveBeenCalledTimes(1))
    response.resolve({ operation_id: f.session.pending.value!.id, state: 'completed' }); await writing
    expect(f.session.result.value?.state).toBe('completed')
  })
  it('only allows a fresh operation after confirmed non-commit and acknowledgement', async () => {
    const f = fixture()
    f.transport.send.mockRejectedValue(Error('rejected'))
    f.transport.check.mockImplementation(async id => ({ operation_id: id, state: 'not_committed' }))
    await f.session.start(f.file); const id = f.session.pending.value!.id
    expect(f.session.canStart.value).toBe(false)
    expect(await f.session.acknowledge()).toBe(true)
    await f.session.start(f.file)
    expect(f.session.pending.value!.id).not.toBe(id)
    expect(f.transport.send).toHaveBeenCalledTimes(2)
  })
  it('does not clear unknown or committed-pending operations', async () => {
    const f = fixture()
    f.transport.send.mockImplementation(async (_file, id) => ({ operation_id: id, state: 'committed_pending' }))
    await f.session.start(f.file)
    expect(await f.session.acknowledge()).toBe(false)
    expect(f.session.canStart.value).toBe(false)
  })
  it('never sends if durable local storage is unavailable', async () => {
    const f = fixture(); f.storage.setItem = () => { throw Error('quota') }
    await f.session.start(f.file)
    expect(f.transport.send).not.toHaveBeenCalled()
    expect(f.session.error.value).toContain('尚未发送')
  })
  it('keeps an invalid record and isolates different users', () => {
    const f = fixture(); f.values.set('personal-ledger:restore:v1:api%3Auser-a', 'broken')
    f.session.load()
    expect(f.session.canStart.value).toBe(false)
    expect(f.values.size).toBe(1)
    expect(createRestoreSession(f.storage, 'api:user-b', f.transport, f.lock).canStart.value).toBe(true)
  })
  it('retains a future-version record without checking, sending or acknowledging it', async () => {
    const f = fixture()
    const key = 'personal-ledger:restore:v1:api%3Auser-a'
    const future = JSON.stringify({ version: 2, id: crypto.randomUUID(), filename: 'future.json' })
    f.values.set(key, future)
    f.session.load()
    await f.session.check()
    await f.session.start(f.file)
    expect(await f.session.acknowledge()).toBe(false)
    expect(f.transport.check).not.toHaveBeenCalled()
    expect(f.transport.send).not.toHaveBeenCalled()
    expect(f.values.get(key)).toBe(future)
  })
  it('rejects another operation response without releasing the write lock', async () => {
    const f = fixture()
    f.transport.send.mockResolvedValue({ operation_id: 'wrong', state: 'completed' })
    f.transport.check.mockResolvedValue({ operation_id: 'wrong', state: 'completed' })
    await f.session.start(f.file)
    expect(f.session.canStart.value).toBe(false)
    expect(f.session.result.value?.state).toBe('unknown')
  })
  it('uses a known non-commit error even when the status endpoint has no record', async () => {
    const f = fixture()
    f.transport.send.mockImplementation(async (_file, id) => { throw Object.assign(new Error('文件超过限制'), { restoreResult: { operation_id: id, state: 'not_committed' } }) })
    f.transport.check.mockImplementation(async id => ({ operation_id: id, state: 'unknown' }))
    await f.session.start(f.file)
    expect(f.session.result.value?.state).toBe('not_committed')
    expect(f.transport.check).not.toHaveBeenCalled()
    const reopened = createRestoreSession(f.storage, 'api:user-a', f.transport, f.lock)
    await reopened.check()
    expect(reopened.result.value?.state).toBe('not_committed')
    expect(f.transport.check).not.toHaveBeenCalled()
    expect(await f.session.acknowledge()).toBe(true)
  })
  it('serializes claiming and clearing a restore across two sessions', async () => {
    const f = fixture()
    const second = createRestoreSession(f.storage, 'api:user-a', f.transport, f.lock)
    f.transport.send.mockImplementation(async (_file, id) => ({ operation_id: id, state: 'completed' }))
    await Promise.all([f.session.start(f.file), second.start(f.file)])
    expect(f.transport.send).toHaveBeenCalledTimes(1)
    expect(f.session.pending.value?.id).toBe(second.pending.value?.id)
    f.transport.check.mockImplementation(async id => ({ operation_id: id, state: 'completed' }))
    await second.check()
    expect(await f.session.acknowledge()).toBe(true)
    await f.session.start(f.file)
    const newer = f.session.pending.value?.id
    expect(await second.acknowledge()).toBe(false)
    expect(f.session.pending.value?.id).toBe(newer)
  })
  it('does not clear an old owner journal after acknowledgement waited for a lock', async () => {
    const f = fixture()
    f.transport.send.mockImplementation(async (_file, id) => ({ operation_id: id, state: 'completed' }))
    await f.session.start(f.file)
    const stored = [...f.values]
    const entered = deferred<void>()
    const release = deferred<void>()
    const previous = createRestoreSession(f.storage, 'api:user-a', f.transport, async (_key, action) => {
      entered.resolve()
      await release.promise
      return action()
    })
    f.transport.check.mockImplementation(async id => ({ operation_id: id, state: 'completed' }))
    await previous.check()
    const acknowledging = previous.acknowledge()
    await entered.promise
    previous.invalidate()
    release.resolve()
    expect(await acknowledging).toBe(false)
    expect([...f.values]).toEqual(stored)
    expect(previous.canStart.value).toBe(false)
  })
  it('never sends a restore after its owner changes while waiting to claim the journal', async () => {
    const f = fixture()
    const entered = deferred<void>()
    const release = deferred<void>()
    const previous = createRestoreSession(f.storage, 'api:user-a', f.transport, async (_key, action) => {
      entered.resolve()
      await release.promise
      return action()
    })
    const writing = previous.start(f.file)
    await entered.promise
    previous.invalidate()
    release.resolve()
    await writing
    expect(f.transport.send).not.toHaveBeenCalled()
    expect(f.values.size).toBe(0)
  })
  it.each([false, true])('releases only its own unsent claim after invalidation, replacement=%s', async replacement => {
    const f = fixture()
    const claimed = deferred<void>()
    const release = deferred<void>()
    let claims = 0
    const previous = createRestoreSession(f.storage, 'api:user-a', f.transport, async (_key, action) => {
      const result = action()
      if (++claims === 1) {
        claimed.resolve()
        await release.promise
      }
      return result
    })
    const writing = previous.start(f.file)
    await claimed.promise
    const key = [...f.values.keys()][0]!
    const newer = JSON.stringify({ id: crypto.randomUUID(), filename: 'other-session.json' })
    if (replacement) f.values.set(key, newer)
    previous.invalidate()
    release.resolve()
    await writing
    expect(f.transport.send).not.toHaveBeenCalled()
    expect(f.values.get(key)).toBe(replacement ? newer : undefined)
  })
  it.each([false, true])('releases an unsent claim when its guard transaction aborts, invalidated=%s', async invalidated => {
    const f = fixture()
    let locks = 0
    const previous = createRestoreSession(f.storage, 'api:user-a', f.transport, async (_key, action) => {
      const result = action()
      if (++locks === 1) {
        if (invalidated) previous.invalidate()
        throw Error('transaction aborted after the journal was saved')
      }
      return result
    })
    await previous.start(f.file)
    expect(f.transport.send).not.toHaveBeenCalled()
    expect(f.values.size).toBe(0)
    expect(previous.canStart.value).toBe(!invalidated)
  })
  it('publishes an already sent restore result for its original owner without permitting more actions', async () => {
    const f = fixture()
    const response = deferred()
    const publish = vi.spyOn(restoration, 'publishLedgerRestoration').mockImplementation(() => {})
    try {
      f.transport.send.mockReturnValue(response.promise)
      const writing = f.session.start(f.file)
      await vi.waitFor(() => expect(f.transport.send).toHaveBeenCalledTimes(1))
      const id = f.session.pending.value!.id
      f.session.invalidate()
      response.resolve({ operation_id: id, state: 'completed' })
      await writing
      await f.session.check()
      await f.session.start(f.file)
      expect(await f.session.acknowledge()).toBe(false)
      expect(f.values.size).toBe(1)
      expect(f.transport.send).toHaveBeenCalledTimes(1)
      expect(f.transport.check).not.toHaveBeenCalled()
      expect(publish).toHaveBeenCalledWith('api:user-a', { operation_id: id, state: 'completed' })
    } finally { publish.mockRestore() }
  })
})

it('warns about old backup and inherited gaps without fabricating evidence', () => {
  expect(restoreFileWarnings({ version: '2.4' })).toHaveLength(1)
  expect(restoreFileWarnings({ version: '2.8', transactions: [{ source: 'import', import_fingerprint: null }] })).toHaveLength(1)
  expect(restoreFileWarnings({ version: '2.8', transactions: [{ source: 'import', import_fingerprint: 'a'.repeat(64) }] })).toEqual([])
  expect(() => restoreFileWarnings({ transactions: [] })).toThrow('完整备份')
})

it('recognizes creation-intent backups as preserving import evidence', () => {
  expect(restoreFileWarnings({ version: '2.9', transactions: [{ source: 'import', import_fingerprint: 'a'.repeat(64) }] })).toEqual([])
})

it.each(['2.10', '2.11'])('recognizes current %s archives and keeps inherited import gaps visible', version => {
  expect(restoreFileWarnings({ version, transactions: [{ source: 'import', import_fingerprint: 'a'.repeat(64) }] })).toEqual([])
  expect(restoreFileWarnings({ version, transactions: [{ source: 'import', import_fingerprint: null }] })).toHaveLength(1)
})

it('rejects an unsupported future archive locally without sending a restore', () => {
  expect(() => restoreFileWarnings({ version: '2.12' })).toThrow('未知版本')
})
