import { ledgerQueryClient, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { netWorthApi, type NetWorthDecisionPayload, type NetWorthSnapshot } from './api'
import { netWorthKeys } from './queries'
import { createNetWorthDecisionJournal, type PendingNetWorthDecision } from './decisionJournal'
import { netWorthDecisionEvidence } from './reconciliation'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'

export async function reconcileNetWorthConfirmation(
  identity: QueryIdentity,
  journal: ReturnType<typeof createNetWorthDecisionJournal>,
  reviewed: NetWorthSnapshot,
  reviewedRecord: PendingNetWorthDecision,
) {
  if (identity.userId === null) throw Error('尚未确认当前用户')
  const record = journal.read()
  if (!record || record.owner !== reviewedRecord.owner || record.nonce !== reviewedRecord.nonce
    || record.attempt !== reviewedRecord.attempt || JSON.stringify(record.payload) !== JSON.stringify(reviewedRecord.payload)) {
    throw Error('原确认记录已变化，请重新打开后核对')
  }
  const current = await netWorthApi.current(sessionRequestOptions(identity))
  if (JSON.stringify(netWorthDecisionEvidence(record.payload, current)) !== JSON.stringify(netWorthDecisionEvidence(record.payload, reviewed))) {
    throw Error('最新来源再次变化，请重新加载并核对')
  }
  await journal.archiveObsolete(record, current)
  ledgerQueryClient.setQueryData(netWorthKeys.current(identity), current)
  return current
}

export async function confirmNetWorthDecision(identity: QueryIdentity, payload: NetWorthDecisionPayload) {
  if (identity.userId === null) throw new Error('尚未确认当前用户，不能保存净值确认')
  const result = await netWorthApi.decide(payload, sessionRequestOptions(identity))
  ledgerQueryClient.setQueryData(netWorthKeys.current(identity), result)
  return result
}

export async function executeNetWorthConfirmation(
  identity: QueryIdentity,
  journal: ReturnType<typeof createNetWorthDecisionJournal>,
  payload?: NetWorthDecisionPayload,
) {
  const record: PendingNetWorthDecision = await journal.claim(payload)
  let result
  try {
    result = await confirmNetWorthDecision(identity, record.payload)
  } catch (error) {
    if (error instanceof SessionUnavailableError) throw error
    const status = (error as { status?: number })?.status
    if (record.attempt === 1 && typeof status === 'number' && status >= 400 && status < 500 && ![408, 429].includes(status)) {
      await journal.clear(record)
    } else if (status === 404 || status === 409) {
      await journal.rejectObsolete(record, status)
    }
    throw error
  }
  if (!await journal.clear(record)) throw new Error('另一窗口正在核对同一确认，请继续核对原请求。')
  return result
}
