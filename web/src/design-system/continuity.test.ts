// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { continuityName, hasActiveContinuity, runContinuity } from './continuity'

const CSS_CUSTOM_IDENT = /^ledger-[a-z0-9_-]+$/

function makeRng(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

describe('continuityName invariants', () => {
  it('separates known collision counterexamples and preserves numeric/string equivalence', () => {
    const distinct: Array<[string, string | number | null | undefined]> = [
      ['drilldown', '餐饮'],
      ['drilldown', '交通'],
      ['drilldown', 'a/b'],
      ['drilldown', 'a b'],
      ['a', 'b-c'],
      ['a-b', 'c'],
      ['tx', null],
      ['tx', undefined],
      ['tx', 'unknown'],
      ['tx', ''],
      ['tx', 'x'.repeat(140) + 'a'],
      ['tx', 'x'.repeat(140) + 'b'],
    ]
    const seen = new Map<string, string>()
    for (const [prefix, id] of distinct) {
      const name = continuityName(prefix, id)
      expect(name).toMatch(CSS_CUSTOM_IDENT)
      expect(name.length).toBeLessThanOrEqual(120)
      expect(name).not.toBe('none')
      const key = `${prefix}::${String(typeof id)}::${String(id)}`
      const prev = seen.get(name)
      expect(prev, `collision between ${prev} and ${key}`).toBeUndefined()
      seen.set(name, key)
    }
    expect(continuityName('transaction', 42)).toBe(continuityName('transaction', '42'))
  })

  it('produces valid, injective names across 1,000 generated inputs', () => {
    const alphabet = 'abcXYZ012-_/ 中文🎉餐饮交通'
    const rand = makeRng(20261207)
    const seen = new Map<string, string>()
    for (let i = 0; i < 1000; i += 1) {
      const prefixLen = 1 + Math.floor(rand() * 12)
      const idLen = Math.floor(rand() * 160)
      let prefix = ''
      for (let j = 0; j < prefixLen; j += 1) prefix += alphabet[Math.floor(rand() * alphabet.length)]
      let id = ''
      for (let j = 0; j < idLen; j += 1) id += alphabet[Math.floor(rand() * alphabet.length)]
      const canonical = `${prefix}\0${id}`
      const name = continuityName(prefix, id)
      expect(name).toMatch(CSS_CUSTOM_IDENT)
      expect(name.length).toBeLessThanOrEqual(120)
      const prev = seen.get(name)
      if (prev !== undefined) {
        expect(prev).toBe(canonical)
      } else {
        seen.set(name, canonical)
      }
    }
  })
})

describe('runContinuity transparency and fallback invariants', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'startViewTransition')
  const originalMatchMedia = window.matchMedia

  function setStartViewTransition(value: unknown) {
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value,
    })
  }

  function mockReducedMotion(reduced: boolean) {
    window.matchMedia = vi.fn().mockReturnValue({ matches: reduced }) as unknown as typeof window.matchMedia
  }

  afterEach(() => {
    if (originalDescriptor) {
      Object.defineProperty(document, 'startViewTransition', originalDescriptor)
    } else {
      Reflect.deleteProperty(document, 'startViewTransition')
    }
    window.matchMedia = originalMatchMedia
    document.documentElement.classList.remove('ledger-shared-transition')
  })

  it('propagates update rejections identically with and without startViewTransition', async () => {
    mockReducedMotion(false)
    const boom = new Error('boom')

    setStartViewTransition(undefined)
    await expect(runContinuity(async () => { throw boom })).rejects.toBe(boom)

    setStartViewTransition((cb: () => Promise<void>) => {
      const done = Promise.resolve().then(cb)
      return {
        updateCallbackDone: done,
        ready: done.then(() => undefined),
        finished: done.then(() => undefined),
      }
    })
    await expect(runContinuity(async () => { throw boom })).rejects.toBe(boom)
    expect(document.documentElement.classList.contains('ledger-shared-transition')).toBe(false)
    expect(hasActiveContinuity()).toBe(false)
  })

  it('executes update and cleans up when startViewTransition throws synchronously', async () => {
    mockReducedMotion(false)
    setStartViewTransition(() => {
      throw new Error('unsupported context')
    })
    const update = vi.fn()
    await runContinuity(update)
    expect(update).toHaveBeenCalledTimes(1)
    expect(document.documentElement.classList.contains('ledger-shared-transition')).toBe(false)
    expect(hasActiveContinuity()).toBe(false)
  })

  it('executes update once when startViewTransition resolves without invoking callback', async () => {
    mockReducedMotion(false)
    setStartViewTransition(() => ({
      finished: Promise.resolve(),
    }))
    const update = vi.fn()
    await runContinuity(update)
    expect(update).toHaveBeenCalledTimes(1)
    expect(hasActiveContinuity()).toBe(false)
  })

  it('does not block a second update while a transition is in flight', async () => {
    mockReducedMotion(false)
    let finishFirst!: () => void
    setStartViewTransition((cb: () => Promise<void>) => {
      void cb()
      return { finished: new Promise<void>(resolve => { finishFirst = resolve }) }
    })
    const first = runContinuity(() => {})
    expect(hasActiveContinuity()).toBe(true)
    const secondUpdate = vi.fn()
    await runContinuity(secondUpdate)
    expect(secondUpdate).toHaveBeenCalledTimes(1)
    finishFirst()
    await first
    expect(hasActiveContinuity()).toBe(false)
  })
})
