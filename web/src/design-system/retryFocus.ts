import { nextTick } from 'vue'

/** Keep keyboard users in the task when its retry button is replaced by results. */
export async function retryWithFocus(event: Event, retry: () => Promise<unknown>, fallback: () => HTMLElement | null) {
  const trigger = event.currentTarget
  if (!(trigger instanceof HTMLElement)) return retry()
  const document = trigger.ownerDocument
  const ownedFocus = document.activeElement === trigger
  let movedAway = false
  const onFocus = (event: FocusEvent) => {
    if (event.target !== trigger && event.target !== document.body) movedAway = true
  }
  const onPointer = (event: PointerEvent) => {
    if (!(event.target instanceof Node) || !trigger.contains(event.target)) movedAway = true
  }
  const onKey = (event: KeyboardEvent) => { if (event.key === 'Tab') movedAway = true }
  document.addEventListener('focusin', onFocus, true)
  document.addEventListener('pointerdown', onPointer, true)
  document.addEventListener('keydown', onKey, true)
  try {
    return await retry()
  } finally {
    await nextTick()
    document.removeEventListener('focusin', onFocus, true)
    document.removeEventListener('pointerdown', onPointer, true)
    document.removeEventListener('keydown', onKey, true)
    const active = document.activeElement
    // A route change or a user choosing another control must not steal focus back.
    const destination = fallback()
    if (ownedFocus && !movedAway && destination?.isConnected &&
      (!active || active === document.body || active === trigger || !active.isConnected)) {
      if (trigger.isConnected && !trigger.matches(':disabled, [aria-disabled="true"]')) trigger.focus({ preventScroll: true })
      else destination.focus({ preventScroll: true })
    }
  }
}
