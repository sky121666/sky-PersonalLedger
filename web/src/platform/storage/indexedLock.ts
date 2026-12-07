export function withIndexedStorageLock<Value>(key: string, operation: () => Value): Promise<Value> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('跨窗口保护不可用，尚未写入')); return }
    const opening = indexedDB.open('personal-ledger-storage-guard', 1)
    let unavailable = false
    opening.onupgradeneeded = () => { opening.result.createObjectStore('locks') }
    opening.onerror = () => reject(opening.error ?? new Error('跨窗口保护不可用'))
    opening.onblocked = () => { unavailable = true; reject(new Error('跨窗口保护尚未就绪')) }
    opening.onsuccess = () => {
      const database = opening.result
      if (unavailable) { database.close(); return }
      database.onversionchange = () => database.close()
      try {
        const transaction = database.transaction('locks', 'readwrite')
        let result: Value
        let failure: unknown
        transaction.objectStore('locks').get(key).onsuccess = () => {
          try { result = operation() }
          catch (error) { failure = error; transaction.abort() }
        }
        transaction.oncomplete = () => { database.close(); resolve(result) }
        transaction.onabort = transaction.onerror = () => {
          database.close()
          reject(failure ?? transaction.error ?? new Error('跨窗口保护失败'))
        }
      } catch (error) { database.close(); reject(error) }
    }
  })
}
