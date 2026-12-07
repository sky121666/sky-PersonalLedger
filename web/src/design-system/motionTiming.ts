/** Read the owning theme at the time of interaction (including local overrides). */
export function motionTiming(element: HTMLElement, token: string, easing = '--ledger-ease-emphasized') {
  const style = getComputedStyle(element)
  const value = style.getPropertyValue(token).trim()
  const duration = Number.parseFloat(value) * (value.endsWith('ms') ? 1 : 1000)
  return {
    duration: Number.isFinite(duration) ? Math.max(0, duration) : 0,
    easing: style.getPropertyValue(easing).trim() || 'ease-out',
  }
}
