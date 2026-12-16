export type DebtBalanceKey = 'principal' | 'interest' | 'unplanned'

export interface DebtBalanceSegment {
  key: DebtBalanceKey
  label: string
  amount: number
  ratio: number
}

export interface DebtBalanceBreakdown {
  /** Original account balance, never recomputed or inflated by cumulative paid. */
  balance: number
  principal: number
  interest: number
  unplanned: number
  unapplied: number
  /** Positive parts: principal + unpaid interest + unplanned-plan debt. */
  gross: number
  /** What the parts imply after deducting unapplied payments. */
  net: number
  /** balance - net; non-zero means the parts do not fully reconcile. */
  difference: number
  /** Computed from the raw parts; render/announce only when `segmentable` is true. */
  segments: DebtBalanceSegment[]
  anomalies: string[]
  reconciled: boolean
  /** Only true when the balance fully reconciles, every part is non-negative and
   * there is no unapplied payment. Segments may be drawn (and announced) only then. */
  segmentable: boolean
}

/** Decompose a managed account's current balance. Cumulative paid is
 * intentionally absent: it is historical and must never enter the balance.
 * Inputs are normalised to cents; negative parts and a mismatched total are
 * surfaced as anomalies while the original balance is kept intact. */
export function debtBalanceBreakdown(input: {
  balance: number
  principal: number
  interest: number
  unplanned: number
  unapplied: number
}): DebtBalanceBreakdown {
  const round = (value: number) => Number.isFinite(value) ? Math.round(value * 100) / 100 : 0
  const balance = round(input.balance)
  const raw = {
    principal: round(input.principal),
    interest: round(input.interest),
    unplanned: round(input.unplanned),
    unapplied: round(input.unapplied),
  }
  const anomalies: string[] = []
  if (raw.principal < 0) anomalies.push('待还本金为负')
  if (raw.interest < 0) anomalies.push('未付利息为负')
  if (raw.unplanned < 0) anomalies.push('未归计划欠款为负')
  if (raw.unapplied < 0) anomalies.push('未分配付款为负')

  const { principal, interest, unplanned, unapplied } = raw
  const gross = round(principal + interest + unplanned)
  const net = round(gross - unapplied)
  const difference = round(balance - net)
  if (difference !== 0) anomalies.push('构成合计与账户欠款不一致')

  const ratio = (amount: number) => !anomalies.length && gross > 0 ? amount / gross : 0
  const segments: DebtBalanceSegment[] = [
    { key: 'principal', label: '待还本金', amount: principal, ratio: ratio(principal) },
    { key: 'interest', label: '已入账未付利息', amount: interest, ratio: ratio(interest) },
    { key: 'unplanned', label: '未归计划欠款', amount: unplanned, ratio: ratio(unplanned) },
  ]
  return {
    balance,
    principal,
    interest,
    unplanned,
    unapplied,
    gross,
    net,
    difference,
    segments,
    anomalies,
    reconciled: anomalies.length === 0,
    segmentable: anomalies.length === 0 && unapplied === 0,
  }
}
