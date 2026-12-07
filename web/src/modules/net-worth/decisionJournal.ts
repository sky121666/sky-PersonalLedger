import { withStorageWriteLock } from '@/platform/storage/writeLock'
import type { QueryIdentity } from '@/platform/query'
import type { NetWorthDecisionPayload, NetWorthSnapshot } from './api'
import { createIdempotencyKey } from '@/utils/formSubmission'
import { netWorthDecisionEvidence, obsoleteNetWorthDecision } from './reconciliation'

export interface PendingNetWorthDecision {
  version: 1
  owner: string
  nonce: string
  attempt: number
  payload: NetWorthDecisionPayload
  rejected?: { attempt: number; status: 404 | 409 }
}

type JournalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function validPayload(value: NetWorthDecisionPayload) {
  return value && ['lending', 'debt_plan', 'reminder'].includes(value.source_type) &&
    typeof value.source_id === 'string' && value.source_id.length > 0 &&
    /^[a-f0-9]{64}$/.test(value.source_revision) &&
    Number.isSafeInteger(value.expected_revision) && value.expected_revision >= 0 &&
    ['pending', 'include', 'represented'].includes(value.decision) &&
    (value.decision !== 'represented' || (
      ['account', 'lending', 'debt_plan', 'reminder'].includes(value.represented_by_type ?? '') &&
      typeof value.represented_by_id === 'string' && value.represented_by_id.length > 0 &&
      /^[a-f0-9]{64}$/.test(value.represented_by_revision ?? '')))
}

export function createNetWorthDecisionJournal(identity: QueryIdentity, storage: JournalStorage = localStorage) {
  if (!Number.isSafeInteger(identity.userId) || Number(identity.userId) <= 0) throw new Error('尚未确认当前用户')
  const owner = JSON.stringify([identity.origin, identity.apiBase, identity.userId])
  const storageKey = `personal-ledger:net-worth-decision:v1:${encodeURIComponent(owner)}`
  function read(): PendingNetWorthDecision | null {
    try {
      const raw = storage.getItem(storageKey)
      if (raw === null) return null
      const record = JSON.parse(raw) as PendingNetWorthDecision
      if (record.version !== 1 || record.owner !== owner || typeof record.nonce !== 'string' ||
        !record.nonce || !Number.isSafeInteger(record.attempt) || record.attempt < 1 || !validPayload(record.payload) ||
        (record.rejected !== undefined && (record.rejected.attempt !== record.attempt || ![404, 409].includes(record.rejected.status)))) throw new Error('invalid')
      return record
    } catch {
      throw new Error('无法读取净值待确认记录，请保留浏览器数据；当前不能生成新的确认。')
    }
  }
  return {
    storageKey,
    read,
    claim: (payload?: NetWorthDecisionPayload) => withStorageWriteLock(storageKey, () => {
      const current = read()
      if (payload && current) throw new Error('还有未确认操作，请先核对原请求。')
      if (!current && (!payload || !validPayload(payload))) throw new Error('确认内容或来源版本无效，尚未发送。')
      const next: PendingNetWorthDecision = current
        ? { ...current, attempt: current.attempt + 1, rejected: undefined }
        : { version: 1, owner, nonce: createIdempotencyKey(), attempt: 1, payload: JSON.parse(JSON.stringify(payload)) }
      try { storage.setItem(storageKey, JSON.stringify(next)) }
      catch { throw new Error('无法保存净值确认记录，尚未发送。') }
      return next
    }),
    clear: (record: PendingNetWorthDecision) => withStorageWriteLock(storageKey, () => {
      const current = read()
      if (current?.nonce !== record.nonce || current.attempt !== record.attempt) return false
      storage.removeItem(storageKey)
      return true
    }),
    rejectObsolete: (record: PendingNetWorthDecision, status: 404 | 409) => withStorageWriteLock(storageKey, () => {
      const current = read()
      if (current?.nonce !== record.nonce || current.attempt !== record.attempt) return
      storage.setItem(storageKey, JSON.stringify({ ...current, rejected: { attempt: record.attempt, status } }))
    }),
    archiveObsolete: (record: PendingNetWorthDecision, snapshot: NetWorthSnapshot) => withStorageWriteLock(storageKey, () => {
      const current = read()
      if (current?.nonce !== record.nonce || current.attempt !== record.attempt) throw Error('另一窗口已更新原确认，请重新核对')
      if (!current.rejected) throw Error('请先重试同一确认，核验服务端已拒绝原版本；原记录仍保留')
      const reason = obsoleteNetWorthDecision(current.payload, snapshot)
      if (!reason) throw Error('原请求仍可确认，请继续重试同一确认')
      const archiveKey = `personal-ledger:net-worth-reconciled:v1:${encodeURIComponent(owner)}:${current.nonce}:${current.attempt}`
      storage.setItem(archiveKey, JSON.stringify({
        version: 1, owner, record: current, historicalOutcome: 'unknown',
        reason, reviewedAt: snapshot.as_of, evidence: netWorthDecisionEvidence(current.payload, snapshot),
      }))
      storage.removeItem(storageKey)
    }),
  }
}
