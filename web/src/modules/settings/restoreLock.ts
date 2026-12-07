export type RestoreLock = <T>(key: string, action: () => T) => Promise<T>

// IndexedDB serializes overlapping readwrite transactions across same-origin
// tabs, including LAN HTTP where Web Locks is unavailable. The callback is
// synchronous: only the local operation claim/clear is locked, never HTTP work.
// This empty store is a mutex; the existing journal stays in localStorage.
export const withRestoreLock: RestoreLock = (key, action) => new Promise((resolve, reject) => {
  if (typeof indexedDB === 'undefined') { reject(new Error('跨窗口保护不可用')); return }
  const opening = indexedDB.open('personal-ledger-restore-guard', 1)
  opening.onupgradeneeded = () => { opening.result.createObjectStore('guard') }
  let unavailable = false
  opening.onerror = () => reject(opening.error)
  opening.onblocked = () => { unavailable = true; reject(new Error('跨窗口保护尚未就绪')) }
  opening.onsuccess = () => {
    const db = opening.result
    if (unavailable) { db.close(); return }
    try {
      const tx = db.transaction('guard', 'readwrite')
      let result: ReturnType<typeof action>
      let actionError: unknown
      tx.objectStore('guard').get(key).onsuccess = () => {
        try { result = action() }
        catch (error) { actionError = error; tx.abort() }
      }
      tx.oncomplete = () => { db.close(); resolve(result) }
      tx.onabort = tx.onerror = () => { db.close(); reject(actionError || tx.error || new Error('跨窗口保护失败')) }
    } catch (error) { db.close(); reject(error) }
  }
})
