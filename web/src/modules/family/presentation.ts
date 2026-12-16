import { classificationToneStyle } from '@/modules/classification'

/** Reuse the existing palette allocator, with a namespace for member identities.
 * Categories keep the same slot as classification pages. Raw colors stay intact;
 * CSS selects classic raw vs themed series without changing the stored record. */
export function familyToneStyle(kind: 'member' | 'category', id: string, rawColor?: string) {
  const tone = classificationToneStyle('category', kind === 'member' ? `family-member:${id}` : id, rawColor)
  return {
    '--family-raw': tone['--classification-raw'],
    '--family-series': tone['--classification-series'],
  }
}

export interface FamilyAttribution {
  total: number
  assigned: number
  unassigned: number
  totalCents: number
  assignedCents: number
  unassignedCents: number
  assignedRatio: number
  unassignedRatio: number
  hasSpending: boolean
  /** False when member totals exceed the month total or any figure is not a valid non-negative amount. */
  consistent: boolean
  /** Short exception shown instead of a misleading proportion bar; empty when consistent. */
  anomaly: string
}

/** Split a month's expense into assigned/unassigned using integer cents, so
 * float residue can never produce a negative share or a phantom "未归属" row.
 * Over-attribution and illegal figures are surfaced instead of silently being
 * clamped to a fake 100% assigned share. */
export function familyAttribution(totalExpense: number, memberTotals: number[]): FamilyAttribution {
  const cents = (value: number) => Number.isFinite(value) ? Math.round(value * 100) : 0
  const totalValid = Number.isFinite(totalExpense) && totalExpense >= 0
  const totalCents = totalValid ? cents(totalExpense) : 0
  const membersValid = memberTotals.every(value => Number.isFinite(value) && value >= 0)
  const memberCents = memberTotals.reduce((sum, value) => sum + cents(value), 0)
  const consistent = totalValid && membersValid && memberCents <= totalCents

  let anomaly = ''
  if (!totalValid) anomaly = '家庭支出总额异常'
  else if (!membersValid) anomaly = '成员金额异常'
  else if (memberCents > totalCents) anomaly = '成员合计超出家庭总额'

  // Keep the real figures. No silent clamp to 100% when members overshoot.
  const assignedCents = Math.max(0, memberCents)
  const unassignedCents = consistent ? Math.max(0, totalCents - memberCents) : 0
  const ratio = (value: number) => consistent && totalCents > 0 ? value / totalCents : 0
  return {
    total: totalCents / 100,
    assigned: assignedCents / 100,
    unassigned: unassignedCents / 100,
    totalCents,
    assignedCents,
    unassignedCents,
    assignedRatio: ratio(assignedCents),
    unassignedRatio: ratio(unassignedCents),
    hasSpending: totalCents > 0,
    consistent,
    anomaly,
  }
}
