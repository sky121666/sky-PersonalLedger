import { watch } from 'vue'
import type { Pinia } from 'pinia'
import { accountApi } from '@/modules/accounts'
import { categoryApi } from '@/modules/classification'
import { authApi } from '@/modules/identity'
import { currentQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sameQueryIdentity } from '@/platform/query/keys'
import { useAuthStore } from '@/stores/auth'
import { installOfflineShell, permissionKey, removeOfflineShell, supportsOfflineEntry } from '@/offlineEntry'
import { transactionDraftDatabase as database } from './draftDatabase'
import { ledgerStamp } from './offlineQueue'

interface Grant {
  version: 1
  nonce: string
  userId: number
  origin: string
  apiBase: string
  expires: number
  stamp: string
  notice: string | null
  accounts: { id: string; name: string }[]
  categories: { id: string; name: string; type: string }[]
}

function marker(grant: Pick<Grant, 'nonce' | 'origin' | 'apiBase' | 'userId' | 'stamp' | 'expires'>) {
  return JSON.stringify([grant.nonce, grant.origin, grant.apiBase, grant.userId, grant.stamp, grant.expires])
}

function notice(owner: QueryIdentity) {
  return localStorage.getItem('personal-ledger:restoration:v1:' + encodeURIComponent(owner.apiBase + ':' + owner.userId))
}

export async function offlineAccess(owner: QueryIdentity) {
  const token = localStorage.getItem(permissionKey)
  if (!token) return false
  const grant = await database.read(permissionKey) as Grant | undefined
  return grant?.version === 1 && marker(grant) === token && token === localStorage.getItem(permissionKey) &&
    grant.userId === owner.userId && grant.origin === owner.origin && grant.apiBase === owner.apiBase &&
    grant.expires > Date.now() && notice(owner) === grant.notice && ledgerStamp(owner) === grant.stamp
}

// Revoke synchronously, including when an enable request is awaiting the network.
// Pending queue items have their own owner and lifetime and must survive logout.
export async function disableOfflineEntry(removeShell = false) {
  localStorage.removeItem(permissionKey)
  window.dispatchEvent(new Event(permissionKey))
  await database.change(permissionKey, raw => ({
    value: localStorage.getItem(permissionKey) ? raw : undefined, result: undefined,
  }))
  if (removeShell && !localStorage.getItem(permissionKey)) await removeOfflineShell()
}

export async function enableOfflineEntry(current: () => boolean) {
  const owner = currentQueryIdentity()
  const { origin, userId, apiBase } = owner
  if (!supportsOfflineEntry() || !userId || !Number.isSafeInteger(userId) || userId < 1 ||
    !current() || navigator.onLine === false || origin !== location.origin) throw Error('请联网登录后开启')
  const stamp = ledgerStamp(owner)
  const snapshot = notice(owner)
  const consent = { nonce: crypto.randomUUID(), origin, userId, apiBase, stamp, expires: Date.now() + 7 * 86400000 }
  const token = marker(consent)
  localStorage.setItem(permissionKey, token)
  const valid = () => current() && sameQueryIdentity(owner, currentQueryIdentity()) &&
    localStorage.getItem(permissionKey) === token && notice(owner) === snapshot && ledgerStamp(owner) === stamp
  try {
    const profile = await authApi.getProfile()
    if (!valid() || profile.id !== userId) throw Error('用户已变化')
    const [accounts, categories] = await Promise.all([accountApi.getList(false), categoryApi.getList()])
    const grant: Grant = { version: 1, ...consent, notice: snapshot,
      accounts: accounts.list.filter(row => !row.is_archived).map(({ id, name }) => ({ id, name })),
      categories: categories.map(({ id, name, type }) => ({ id, name, type })),
    }
    if (!valid() || !grant.accounts.length || !grant.categories.length) throw Error('无法准备账户与分类')
    await installOfflineShell()
    await database.change(permissionKey, () => {
      if (!valid()) throw Error('授权已失效')
      return { value: grant, result: undefined }
    })
    if (!valid()) throw Error('授权已失效')
    window.dispatchEvent(new Event(permissionKey))
  } catch (error) {
    if (localStorage.getItem(permissionKey) === token) await disableOfflineEntry()
    throw error
  }
}

// Install immediately after connectApplicationSession, before initial navigation.
export function installOfflineAccess(pinia: Pinia) {
  if (!import.meta.env.PROD) return
  const auth = useAuthStore(pinia)
  function activeMarker() {
    try { return localStorage.getItem(permissionKey) } catch { return null }
  }
  function revoke() {
    if (!activeMarker()) return
    void disableOfflineEntry().catch(() => { /* The local opt-in flag is removed before IDB cleanup. */ })
  }
  const stopGeneration = watch(() => auth.sessionGeneration, revoke, { flush: 'sync' })
  const stopOwner = watch(currentQueryIdentity, (owner, previous) => {
    if (previous.userId && previous.userId !== owner.userId) revoke()
    else if (owner.userId) {
      const token = activeMarker()
      if (token) void offlineAccess(owner).catch(() => false).then(ok => {
        if (!ok && token === activeMarker()) revoke()
      })
    }
  }, { flush: 'sync' })
  window.addEventListener('personal-ledger:restoration', revoke)
  return () => {
    stopGeneration()
    stopOwner()
    window.removeEventListener('personal-ledger:restoration', revoke)
  }
}
