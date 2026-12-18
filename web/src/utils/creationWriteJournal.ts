import type { ApplyTemplateRequest, CreateLendingRequest } from '@/contracts/generated/model'
import { createIdempotencyKey } from '@/utils/formSubmission'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'

type TemplateApplicationPayload = Omit<ApplyTemplateRequest, 'idempotency_key'> & { idempotency_key?: string }
type LendingCreationPayload = Omit<{
  [Property in keyof CreateLendingRequest]: Exclude<CreateLendingRequest[Property], null>
}, 'idempotency_key'> & { idempotency_key?: string }

export type CreationCommand =
  | { kind: 'template'; templateID: string; templateName: string; payload: TemplateApplicationPayload }
  | { kind: 'lending'; payload: LendingCreationPayload }
export type PendingCreationWrite = CreationCommand & { key: string; attempt: number }
type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type CreationRejection = Pick<PendingCreationWrite, 'kind' | 'key' | 'attempt'> & { userId: number; cause: unknown }
const rejectionListeners = new Set<(rejection: CreationRejection) => void>()

/** A response can outlive its component; invalidate only the rejected revision. */
export function onCreationRejection(listener: (rejection: CreationRejection) => void) {
  rejectionListeners.add(listener)
  return () => { rejectionListeners.delete(listener) }
}

/** Captures an initial rejection arriving while an async restore overlaps in-flight submission. */
export function captureCreationRejection(kind: CreationCommand['kind'], expected?: PendingCreationWrite | null) {
  let caught: CreationRejection | null = null
  const stop = onCreationRejection(rejection => {
    if (rejection.kind !== kind) return
    if (expected && (rejection.key !== expected.key || rejection.attempt !== expected.attempt)) return
    caught = rejection
  })
  return {
    take(userId: number) {
      stop()
      return caught && caught.userId === userId ? caught : null
    },
    stop,
  }
}

export function createCreationJournal(userId: number, kind: CreationCommand['kind'], storage: StorageAccess = sessionStorage) {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw Error('尚未确认当前用户，不能发送操作')
  // Same-origin session storage, separately scoped by authenticated owner and operation.
  const storageKey = `personal-ledger:${kind}-creation-write:v1:${userId}`
  function read(): PendingCreationWrite | null {
    try {
      const raw = storage.getItem(storageKey)
      if (raw === null) return null
      const record = JSON.parse(raw), payload = record?.payload
      if (record.version !== 1 || record.userId !== userId || record.kind !== kind ||
        typeof record.key !== 'string' || !/^[0-9a-f-]{36}$/i.test(record.key) ||
        !Number.isSafeInteger(record.attempt) || record.attempt < 0 ||
        !payload || Array.isArray(payload) || payload.idempotency_key !== record.key) throw Error('invalid journal')
      if (kind === 'template') {
        if (typeof record.templateID !== 'string' || !record.templateID || typeof record.templateName !== 'string' ||
          !Number.isFinite(payload.amount) || payload.amount <= 0 ||
          typeof payload.transaction_date !== 'string' || !payload.transaction_date) throw Error('invalid template intent')
      } else if (!['lend_out', 'borrow_in'].includes(payload.type) ||
        typeof payload.contact_name !== 'string' || !payload.contact_name.trim() ||
        !Number.isFinite(payload.principal) || payload.principal <= 0 ||
        typeof payload.lend_date !== 'string' || !payload.lend_date) throw Error('invalid lending intent')
      return record as PendingCreationWrite
    } catch {
      throw Error('无法读取待确认记录，已暂停新操作。请恢复当前浏览器会话存储后重试。')
    }
  }
  function save(record: PendingCreationWrite) {
    try { storage.setItem(storageKey, JSON.stringify({ ...record, version: 1, userId })) }
    catch { throw Error('无法保存操作确认记录，尚未发送本次请求。请恢复会话存储后重试。') }
  }
  function clear(record: PendingCreationWrite) {
    const current = read()
    if (current?.key !== record.key || current.attempt !== record.attempt) return false
    try { storage.removeItem(storageKey) }
    catch { throw Error('结果已返回，但确认记录未能清理。请恢复会话存储后再次确认。') }
    return true
  }
  return {
    read,
    stage(command: CreationCommand): PendingCreationWrite {
      if (command.kind !== kind) throw Error('操作类型不匹配')
      if (read()) throw Error('还有待确认操作，请先确认上次结果')
      const key = createIdempotencyKey()
      // Snapshot once, including property order. Retries never rebuild dates or optional fields.
      const record = { ...JSON.parse(JSON.stringify(command)), key, attempt: 0 } as PendingCreationWrite
      record.payload.idempotency_key = key
      save(record)
      return record
    },
    attempt(record: PendingCreationWrite): PendingCreationWrite {
      const current = read()
      if (current && current.key !== record.key) throw Error('待确认记录已变化，请重新打开')
      // A late success may have removed storage while another dialog retained this intent.
      const previous = current || record
      const next = { ...previous, attempt: previous.attempt + 1 }
      save(next)
      return next
    },
    clear,
    clearInitialRejection(record: PendingCreationWrite, cause: unknown) {
      if (record.attempt !== 1 || !isInitialCreationRejection(cause) || !clear(record)) return false
      const rejection = { userId, kind, key: record.key, attempt: record.attempt, cause }
      for (const listener of rejectionListeners) listener(rejection)
      return true
    },
  }
}

export function isInitialCreationRejection(error: unknown) {
  if (error instanceof SessionUnavailableError) return false
  const item = error as { status?: number } | null
  return item?.status === 400 || item?.status === 422 || item?.status === 404
}

export function creationConflict(error: unknown): 'conflict' | 'deleted' | null {
  const item = error as { status?: number; code?: number } | null
  if (item?.status !== 409) return null
  return item.code === 40903 ? 'conflict' : item.code === 40913 ? 'deleted' : null
}
