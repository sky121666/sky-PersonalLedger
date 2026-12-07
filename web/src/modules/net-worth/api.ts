import type { AxiosRequestConfig } from 'axios'
import { decideNetWorth, getNetWorth } from '@/contracts/generated/ledger'
import type {
  NetWorthCandidate,
  NetWorthDecision,
  NetWorthDecisionRequest,
  NetWorthSnapshot,
  NetWorthSourceType,
  NetWorthTarget,
} from '@/contracts/generated/model'

export type { NetWorthCandidate, NetWorthDecision, NetWorthSnapshot, NetWorthSourceType, NetWorthTarget }
export type NetWorthSide = 'asset' | 'liability' | ''
export type NetWorthDecisionPayload = Omit<NetWorthDecisionRequest, 'expected_revision'> & { expected_revision: number }

function checkedSnapshot(value: NetWorthSnapshot): NetWorthSnapshot {
  const finite = (amount: unknown) => typeof amount === 'number' && Number.isFinite(amount)
  const count = (amount: unknown) => Number.isSafeInteger(amount) && Number(amount) >= 0
  const amounts = ['account_assets', 'account_liabilities', 'account_net_assets', 'confirmed_receivable', 'confirmed_payable', 'confirmed_net_worth'] as const
  if (!value || value.contract_version !== 1 || value.scope !== 'current_confirmed_financial' ||
    typeof value.as_of !== 'string' || !amounts.every(key => finite(value[key])) ||
    !count(value.pending_count) || !count(value.account_component_count) ||
    !Array.isArray(value.candidates) || !Array.isArray(value.representation_targets) ||
    !value.candidates.every(item => item && ['lending', 'debt_plan', 'reminder'].includes(item.source_type) &&
      typeof item.source_id === 'string' && typeof item.source_revision === 'string' &&
      count(item.decision_revision) && typeof item.title === 'string' &&
      ['asset', 'liability', ''].includes(item.side) &&
      (item.amount === null || (finite(item.amount) && item.amount >= 0)) &&
      typeof item.can_include === 'boolean' && typeof item.deleted === 'boolean' &&
      ['pending', 'include', 'represented'].includes(item.decision)) ||
    !value.representation_targets.every(item => item &&
      ['account', 'lending', 'debt_plan', 'reminder'].includes(item.source_type) &&
      typeof item.source_id === 'string' && typeof item.title === 'string' &&
      ['asset', 'liability'].includes(item.side) && finite(item.amount) && item.amount >= 0 &&
      /^[a-f0-9]{64}$/.test(item.revision)) ||
    (value.coverage === 'pending'
      ? value.pending_count < 1 || value.extended_net_worth !== null
      : value.coverage !== 'complete' || value.pending_count !== 0 || !finite(value.extended_net_worth))) {
    throw new Error('扩展净值接口尚不支持当前核对契约，请更新服务后重试。')
  }
  return value
}

export const netWorthApi = {
  async current(options?: AxiosRequestConfig): Promise<NetWorthSnapshot> {
    return checkedSnapshot((await getNetWorth(options)).data)
  },
  async decide(payload: NetWorthDecisionPayload, options?: AxiosRequestConfig): Promise<NetWorthSnapshot> {
    return checkedSnapshot((await decideNetWorth(payload, options)).data)
  },
}
