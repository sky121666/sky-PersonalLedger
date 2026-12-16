import type { QueryIdentity } from '@/platform/query'
import { readRestoreResult } from '@/platform/http/restoreResult'

// Same durable notice as platform/session/restoration. A generation alone
// cannot distinguish two ledgers after a browser restart.
export function ledgerStamp(identity: QueryIdentity) {
  const owner = identity.apiBase + ':' + identity.userId
  const scope = encodeURIComponent(owner)
  const pending = localStorage.getItem('personal-ledger:restore:v1:' + scope)
  const raw = localStorage.getItem('personal-ledger:restoration:v1:' + scope)
  const notice = raw === null ? null : JSON.parse(raw)
  const result = readRestoreResult(notice?.result, notice?.result?.operation_id)
  if (raw !== null && (notice?.owner !== owner || result?.state !== 'completed')) {
    throw Error('账本恢复状态未确认，已暂停同步')
  }
  if (pending !== null) {
    const record = JSON.parse(pending)
    const rejected = readRestoreResult(record?.notCommitted, record?.id)
    if (typeof record?.filename !== 'string' || ![undefined, 1].includes(record?.version) ||
        (rejected?.state !== 'not_committed' && (!result || result.operation_id !== record.id))) {
      throw Error('请先在数据管理中核对账本恢复结果')
    }
  }
  return result?.operation_id ?? ''
}

export interface DraftDatabase {
  read(key: string): Promise<unknown>
  scan(prefix: string): Promise<unknown[]>
  change<T>(key: string, update: (current: unknown) => { value: unknown; result: T }): Promise<T>
  changeMany<T>(keys: string[], update: (current: unknown[]) => { values: unknown[]; result: T }): Promise<T>
}

// One readwrite transaction owns each compare-and-write, across tabs as well
// as components. Attachment bytes use ArrayBuffer for WebKit compatibility.
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(Error('此浏览器无法使用本地草稿存储'))
    const request = indexedDB.open('personal-ledger-transaction-drafts', 1)
    let blocked = false
    request.onupgradeneeded = () => { request.result.createObjectStore('records') }
    request.onerror = () => reject(Error('本地草稿存储不可用，请检查浏览器存储权限后重试'))
    request.onblocked = () => {
      blocked = true
      reject(Error('草稿存储等待其他标签关闭，请稍后重试'))
    }
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return }
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
  })
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore, done: (value: T) => void, fail: (error: unknown) => void) => void): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    let result: T
    let failure: unknown
    try {
      const tx = db.transaction('records', mode)
      tx.oncomplete = () => { db.close(); resolve(result) }
      tx.onabort = tx.onerror = () => {
        db.close()
        reject(failure || Error('草稿未能保存到此浏览器，请检查剩余空间和存储权限后重试'))
      }
      try { action(tx.objectStore('records'), value => { result = value }, error => { failure = error; tx.abort() }) }
      catch (error) { failure = error; tx.abort() }
    } catch (error) { db.close(); reject(error) }
  })
}

export const transactionDraftDatabase: DraftDatabase = {
  read: key => transaction('readonly', (store, done) => {
    store.get(key).onsuccess = event => done((event.target as IDBRequest).result)
  }),
  scan: prefix => transaction('readonly', (store, done) => {
    store.getAll(IDBKeyRange.bound(prefix, prefix + '\uffff')).onsuccess =
      event => done((event.target as IDBRequest).result)
  }),
  change: (key, update) => transaction('readwrite', (store, done, fail) => {
    const request = store.get(key)
    request.onsuccess = () => {
      try {
        const next = update(request.result)
        if (next.value === undefined) store.delete(key)
        else store.put(next.value, key)
        done(next.result)
      } catch (error) {
        // Throwing out of an IDB callback would lose the original error.
        fail(error)
      }
    }
  }),
  changeMany: (keys, update) => transaction('readwrite', (store, done, fail) => {
    const values: unknown[] = new Array(keys.length)
    let remaining = keys.length
    keys.forEach((key, index) => {
      const request = store.get(key)
      request.onsuccess = () => {
        values[index] = request.result
        if (--remaining) return
        try {
          const next = update(values)
          keys.forEach((target, i) => {
            if (next.values[i] === undefined) store.delete(target)
            else store.put(next.values[i], target)
          })
          done(next.result)
        } catch (error) { fail(error) }
      }
    })
  }),
}
