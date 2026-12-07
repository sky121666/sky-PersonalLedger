import { afterEach, describe, expect, it, vi } from 'vitest'
import { withStorageWriteLock } from './writeLock'

afterEach(() => vi.unstubAllGlobals())

describe('browser-compatible storage lock lifecycle', () => {
  it('releases a native lock after a synchronous storage error so a later save can proceed', async () => {
    const key = `failed-write-${crypto.randomUUID()}`
    await expect(withStorageWriteLock(key, () => { throw new Error('quota') })).rejects.toThrow('quota')
    await expect(withStorageWriteLock(key, () => 'saved')).resolves.toBe('saved')
  }, 1000)

  it('serializes writes to the same key and keeps independent partitions usable', async () => {
    const key = `same-key-${crypto.randomUUID()}`
    const events: string[] = []
    const first = withStorageWriteLock(key, () => { events.push('first'); return 'one' })
    const second = withStorageWriteLock(key, () => { events.push('second'); return 'two' })
    expect(await Promise.all([first, second])).toEqual(['one', 'two'])
    expect(events).toEqual(['first', 'second'])
    expect(await withStorageWriteLock(`${key}:other`, () => 'independent')).toBe('independent')
  })

  it('resolves the Web Locks callback even when the guarded operation throws', async () => {
    const callbackResults: unknown[] = []
    vi.stubGlobal('navigator', {
      locks: {
        request: async (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
          const result = await callback()
          callbackResults.push(result)
          return result
        },
      },
    })
    const failure = new Error('navigation failed')
    await expect(withStorageWriteLock('nav-key', () => { throw failure })).rejects.toBe(failure)
    expect(callbackResults).toEqual([{ ok: false, error: failure }])
  })

  it('fails closed in a browser without either cross-tab lock mechanism', async () => {
    vi.stubGlobal('window', {})
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('indexedDB', undefined)
    const writing = vi.fn()
    await expect(withStorageWriteLock('unavailable', writing)).rejects.toThrow('跨窗口')
    expect(writing).not.toHaveBeenCalled()
  })
})
