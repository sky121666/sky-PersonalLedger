import { ref } from 'vue'

export interface ToastOptions {
  type: 'success' | 'error' | 'warning' | 'info'
  message: string
  duration?: number
}

interface ToastItem extends ToastOptions {
  id: number
}

const toasts = ref<ToastItem[]>([])
let toastId = 0
type PauseReason = 'pointer' | 'focus' | 'hidden'
const clocks = new Map<number, { remaining: number; started: number; timer?: ReturnType<typeof setTimeout>; reasons: Set<PauseReason> }>()

export function useToast() {
  function show(options: ToastOptions) {
    const id = ++toastId
    const duration = options.duration ?? 3000
    toasts.value.push({ ...options, id })
    
    if (duration > 0) {
      clocks.set(id, { remaining: duration, started: 0, reasons: new Set() })
      if (typeof document !== 'undefined' && document.hidden) pause(id, 'hidden')
      else resume(id, 'hidden')
    }
    return id
  }

  function success(message: string, duration?: number) {
    return show({ type: 'success', message, duration })
  }

  function error(message: string, duration?: number) {
    return show({ type: 'error', message, duration })
  }

  function warning(message: string, duration?: number) {
    return show({ type: 'warning', message, duration })
  }

  function info(message: string, duration?: number) {
    return show({ type: 'info', message, duration })
  }

  function remove(id: number) {
    clearTimeout(clocks.get(id)?.timer)
    clocks.delete(id)
    const index = toasts.value.findIndex(t => t.id === id)
    if (index > -1) {
      toasts.value.splice(index, 1)
    }
  }

  function clear() {
    clocks.forEach(clock => clearTimeout(clock.timer))
    clocks.clear()
    toasts.value = []
  }

  function pause(id: number, reason: PauseReason) {
    const clock = clocks.get(id)
    if (!clock || clock.reasons.has(reason)) return
    if (clock.timer !== undefined) {
      clearTimeout(clock.timer)
      clock.timer = undefined
      clock.remaining = Math.max(0, clock.remaining - (Date.now() - clock.started))
    }
    clock.reasons.add(reason)
  }

  function resume(id: number, reason: PauseReason) {
    const clock = clocks.get(id)
    if (!clock) return
    clock.reasons.delete(reason)
    if (clock.reasons.size || clock.timer !== undefined) return
    clock.started = Date.now()
    clock.timer = setTimeout(() => remove(id), clock.remaining)
  }

  return {
    toasts,
    show,
    success,
    error,
    warning,
    info,
    remove,
    clear,
    pause,
    resume,
  }
}

export const toast = useToast()
