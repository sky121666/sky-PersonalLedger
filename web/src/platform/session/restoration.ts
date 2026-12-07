import type { RestoreResult } from '@/platform/http/restoreResult'
import { readRestoreResult } from '@/platform/http/restoreResult'

export interface LedgerRestoration {
  owner: string
  result: RestoreResult
}

const eventName = 'personal-ledger:restoration'
const storagePrefix = 'personal-ledger:restoration:v1:'

function checkedNotice(value: unknown): LedgerRestoration | null {
  const notice = value as Partial<LedgerRestoration> | null
  if (!notice || typeof notice.owner !== 'string' || !/^\/api\/v1:[1-9]\d*$/.test(notice.owner)) return null
  const result = readRestoreResult(notice.result, notice.result?.operation_id)
  if (!result || !['committed_pending', 'completed'].includes(result.state)) return null
  return { owner: notice.owner, result }
}

export function publishLedgerRestoration(owner: string, result: RestoreResult) {
  const notice = checkedNotice({ owner, result })
  if (!notice || typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(eventName, { detail: notice }))
  try { localStorage.setItem(`${storagePrefix}${encodeURIComponent(owner)}`, JSON.stringify(notice)) } catch {}
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(eventName)
    channel.postMessage(notice)
    channel.close()
  }
}

export function listenLedgerRestorations(invalidate: (notice: LedgerRestoration) => void) {
  const seen = new Set<string>()
  const accept = (value: unknown) => {
    const notice = checkedNotice(value)
    if (!notice) return
    const key = `${notice.owner}:${notice.result.operation_id}:${notice.result.state}`
    if (seen.has(key)) return
    seen.add(key)
    invalidate(notice)
  }
  const onLocal = (event: Event) => accept((event as CustomEvent).detail)
  const onStorage = (event: StorageEvent) => {
    if (!event.key?.startsWith(storagePrefix) || !event.newValue) return
    try { accept(JSON.parse(event.newValue)) } catch {}
  }
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(eventName)
  if (channel) channel.onmessage = event => accept(event.data)
  window.addEventListener(eventName, onLocal)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(eventName, onLocal)
    window.removeEventListener('storage', onStorage)
    channel?.close()
  }
}
