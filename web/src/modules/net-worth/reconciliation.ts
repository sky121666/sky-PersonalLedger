import type { NetWorthDecisionPayload, NetWorthSnapshot } from './api'

export function netWorthDecisionEvidence(payload: NetWorthDecisionPayload, snapshot: NetWorthSnapshot) {
  return {
    source: snapshot.candidates.find(candidate => candidate.source_type === payload.source_type && candidate.source_id === payload.source_id) ?? null,
    target: payload.decision === 'represented'
      ? snapshot.representation_targets.find(target => target.source_type === payload.represented_by_type && target.source_id === payload.represented_by_id) ?? null
      : null,
  }
}

export function obsoleteNetWorthDecision(payload: NetWorthDecisionPayload, snapshot: NetWorthSnapshot) {
  const { source, target } = netWorthDecisionEvidence(payload, snapshot)
  if (!source || source.pending_reason === 'source_unavailable') return '原来源已不可用'
  if (source.source_revision !== payload.source_revision) return '原来源的余额或状态已经变化'
  if (payload.decision === 'represented' && target?.revision !== payload.represented_by_revision) return '原代表记录已经变化或不可用'
  if (source.decision_revision !== payload.expected_revision && source.decision_revision !== payload.expected_revision + 1) {
    return '当前确认版本已超出原请求'
  }
  if (source.decision_revision === payload.expected_revision + 1 &&
    (source.decision !== payload.decision || (source.represented_by_type ?? '') !== (payload.represented_by_type ?? '') ||
      (source.represented_by_id ?? '') !== (payload.represented_by_id ?? ''))) return '当前确认内容与原请求不同'
  return ''
}
