import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules() })
const css = (prefix: string, names: string[]) => names.map(name => `.icon--${prefix}--${name} { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%23000000' d='M0 0h24v24H0z'/%3E%3C/svg%3E"); }`).join('\n')

it('batches a library and shares cached data across surfaces without injecting remote CSS', async () => {
  const { loadIconImage } = await import('./iconImages')
  const fetch = vi.fn(async (_url: string) => new Response(css('mdi', ['food', 'tag']), { headers: { 'content-type': 'text/css' } }))
  vi.stubGlobal('fetch', fetch)
  const [a, b, duplicate] = await Promise.all([loadIconImage('mdi:food'), loadIconImage('mdi:tag'), loadIconImage('mdi:food')])
  expect(a).toBe(duplicate); expect(b).toMatch(/^data:image\/svg\+xml,/)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(String(fetch.mock.calls[0]?.[0])).toContain('mdi.css?icons=food%2Ctag')
  expect(await loadIconImage('mdi:food')).toBe(a)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('does not cache failures and permits an explicit retry', async () => {
  const { loadIconImage } = await import('./iconImages')
  const fetch = vi.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValue(new Response(css('mdi', ['food'])))
  vi.stubGlobal('fetch', fetch)
  await expect(loadIconImage('mdi:food')).rejects.toThrow('offline')
  await expect(loadIconImage('mdi:food')).resolves.toMatch(/^data:/)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('respects Retry-After instead of flooding an unavailable provider', async () => {
  vi.useFakeTimers()
  const { loadIconImage } = await import('./iconImages')
  const fetch = vi.fn().mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '180' } })).mockImplementation(async () => new Response(css('mdi', ['food'])))
  vi.stubGlobal('fetch', fetch)
  const failed = expect(loadIconImage('mdi:food')).rejects.toThrow('稍后')
  await vi.advanceTimersByTimeAsync(30); await failed
  await expect(loadIconImage('mdi:food')).rejects.toThrow('稍后')
  expect(fetch).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(180_000)
  const retry = expect(loadIconImage('mdi:food')).resolves.toMatch(/^data:/)
  await vi.advanceTimersByTimeAsync(30); await retry
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('rejects invalid IDs, foreign URLs and incomplete responses', async () => {
  const { loadIconImage } = await import('./iconImages')
  const fetch = vi.fn(async () => new Response('.icon--mdi--food { background-image:url("https://other.test/track.svg"); }'))
  vi.stubGlobal('fetch', fetch)
  await expect(loadIconImage('https://other.test/a')).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
  await expect(loadIconImage('mdi:food')).rejects.toThrow()
})

it('keeps the longest active cooldown when concurrent batches are rate limited', async () => {
  vi.useFakeTimers()
  const { loadIconImage } = await import('./iconImages')
  const fetch = vi.fn().mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '180' } }))
    .mockResolvedValue(new Response('', { status: 429, headers: { 'retry-after': '1' } }))
  vi.stubGlobal('fetch', fetch)
  const first = Promise.allSettled(Array.from({ length: 25 }, (_, i) => loadIconImage(`mdi:item-${i}`)))
  await vi.advanceTimersByTimeAsync(30); await first
  expect(fetch).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(2000)
  const early = expect(loadIconImage('mdi:item-0')).rejects.toThrow('稍后')
  await vi.advanceTimersByTimeAsync(30); await early
  expect(fetch).toHaveBeenCalledTimes(2)
})
