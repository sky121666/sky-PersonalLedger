export const offlinePath = '/ledger-offline/entry.html'
export const permissionKey = 'personal-ledger:offline-entry:v1'
const workerPath = '/ledger-offline/worker.js'
const shellCache = 'personal-ledger:offline-shell:3'

export function supportsOfflineEntry() {
  try {
    return import.meta.env.PROD && window.isSecureContext && !!navigator.serviceWorker &&
      !!window.indexedDB && !!window.caches && typeof crypto.randomUUID === 'function'
  } catch { return false }
}

export function hasOfflineEntry() {
  try {
    return supportsOfflineEntry() && JSON.parse(localStorage.getItem(permissionKey) || '[]')[5] > Date.now()
  }
  catch { return false }
}

async function registration() {
  const scope = new URL(offlinePath, location.href).href
  const found = await navigator.serviceWorker.getRegistration(scope)
  if (found?.scope !== scope) return
  const script = new URL(workerPath, location.href).href
  if ([found.active, found.waiting, found.installing].some(worker => worker && worker.scriptURL !== script)) {
    throw Error('该地址已有其他离线应用')
  }
  return found
}

async function cached(script: string) {
  for (const file of ['entry.html', 'entry.css', 'entry.js']) {
    if (!await caches.match(new URL(file, script), { cacheName: shellCache })) return false
  }
  return true
}

export async function offlineShellReady() {
  const found = await registration()
  return !!found?.active && await cached(found.active.scriptURL)
}

export async function installOfflineShell() {
  if (!supportsOfflineEntry()) throw Error('当前浏览器无法使用离线入口')
  const existing = await registration()
  if (existing?.active && !existing.installing && !existing.waiting && !await cached(existing.active.scriptURL)) {
    await existing.unregister()
  }
  const registered = await navigator.serviceWorker.register(workerPath, { scope: offlinePath, updateViaCache: 'none' })
  const worker = registered.installing || registered.waiting || registered.active
  if (!worker) throw Error('离线入口未就绪')
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(false), 20000)
    function finish(ok: boolean) {
      clearTimeout(timer)
      worker!.removeEventListener('statechange', changed)
      if (ok) resolve()
      else reject(Error('离线入口更新失败'))
    }
    function changed() {
      if (worker!.state === 'activated') finish(true)
      else if (worker!.state === 'redundant') finish(false)
    }
    worker.addEventListener('statechange', changed)
    changed()
  })
  if (!await cached(worker.scriptURL)) throw Error('离线文件尚未就绪')
}

export async function removeOfflineShell() {
  const found = await registration()
  if (found) await found.unregister()
  await caches.delete(shellCache)
}
