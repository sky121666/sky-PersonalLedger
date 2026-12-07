import { nextTick } from 'vue'

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function fnv1aHex(input: string, seed: number): string {
  let hash = seed >>> 0
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

function sanitizeIdentPart(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
}

export function continuityName(prefix: string, id: string | number | null | undefined): string {
  const kind = id === null ? 'null' : id === undefined ? 'undef' : 'val'
  const rawId = id === null || id === undefined ? '' : String(id)
  const canonical = `${prefix}\0${kind}\0${rawId}`
  const suffix = `${fnv1aHex(canonical, 0x811c9dc5)}${fnv1aHex(canonical, 0x9e3779b1)}`
  const safePrefix = sanitizeIdentPart(prefix) || 'item'
  const safeId = sanitizeIdentPart(id === null ? 'null' : id === undefined ? 'undef' : rawId) || 'id'
  const head = `ledger-${safePrefix}-${safeId}`.slice(0, 120 - suffix.length - 1).replace(/-+$/, '')
  return `${head}-${suffix}`
}

export function setContinuityName(element: HTMLElement, name?: string): void {
  if (name) element.style.setProperty('view-transition-name', name)
  else element.style.removeProperty('view-transition-name')
}

export function continuityStyle(name?: string): { viewTransitionName?: string } | undefined {
  return name ? { viewTransitionName: name } : undefined
}

export function canUseViewTransition(): boolean {
  return typeof document !== 'undefined'
    && typeof (document as Document & { startViewTransition?: unknown }).startViewTransition === 'function'
    && !prefersReducedMotion()
}

type ViewTransitionLike = {
  finished: Promise<void>
  ready?: Promise<void>
  updateCallbackDone?: Promise<void>
}

let activeTransition: Promise<void> | null = null

export function hasActiveContinuity(): boolean {
  return activeTransition !== null
}

/**
 * Run a state change inside the browser's View Transition lifecycle.
 * The root cross-fade is disabled by CSS; only explicitly named elements move.
 */
export async function runContinuity(update: () => void | Promise<void>): Promise<void> {
  if (!canUseViewTransition()) {
    await update()
    return
  }
  // A second action must never wait for a previous visual transition. Apply
  // the new state immediately and let the browser finish the old snapshot.
  if (activeTransition) {
    await update()
    return
  }
  const root = document.documentElement
  let callbackInvoked = false
  let hasUpdateError = false
  let updateError: unknown
  const task = (async () => {
    root.classList.add('ledger-shared-transition')
    try {
      let transition: ViewTransitionLike
      try {
        transition = (document as Document & {
          startViewTransition: (callback: () => Promise<void>) => ViewTransitionLike
        }).startViewTransition(async () => {
          callbackInvoked = true
          try {
            await update()
            await nextTick()
          } catch (error) {
            hasUpdateError = true
            updateError = error
            throw error
          }
        })
      } catch {
        if (!callbackInvoked) {
          await update()
        }
        return
      }
      transition.updateCallbackDone?.catch(() => {})
      transition.ready?.catch(() => {})
      await transition.finished.catch(() => {})
      if (!callbackInvoked) {
        await update()
      }
    } finally {
      root.classList.remove('ledger-shared-transition')
    }
  })()
  activeTransition = task
  try {
    await task
  } finally {
    if (activeTransition === task) activeTransition = null
  }
  if (hasUpdateError) {
    throw updateError
  }
}
