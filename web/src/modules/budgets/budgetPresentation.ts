import type { BudgetMonthMetadata } from './api'
import type { Budget } from './api'
import { budgetAllowanceKnown } from './coverage'

/**
 * Display-only helpers for the budget pages. All financial state is derived
 * from the authoritative `remaining` amount sent by the server; the percentage
 * is only used to draw progress and to compare against the user's threshold.
 */

export type AllowanceState = 'recorded' | 'trial' | 'unknown' | 'inactive'
export type RemainingState = 'remaining' | 'used-up' | 'overspent' | 'unavailable'
export type ValueTone = 'positive' | 'negative' | 'muted' | 'unknown'

export interface BudgetPresentation {
  allowance: AllowanceState
  remaining: RemainingState
  amountText: string
  remainingText: string
  remainingValue: number | null
  chip: string | null
  hint: string | null
  tone: ValueTone
}

export interface MonthProgress {
  day: number
  daysInMonth: number
  remainingDays: number
  progressPercent: number
}

function twoDigits(value: number): string {
  return value.toString().padStart(2, '0')
}

/** Rounds to exact cents before formatting so a stray cent is never lost. */
export function formatBudgetMoney(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  const cents = Math.round(value * 100)
  return (cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

/** Remaining amount in exact cents; null when the server sent no usable value. */
function remainingCents(remaining: number | null | undefined): number | null {
  if (remaining == null || !Number.isFinite(remaining)) return null
  return Math.round(remaining * 100)
}

export function allowanceState(budget: Pick<Budget, 'amount' | 'scope_basis' | 'is_active'>): AllowanceState {
  if (budget.scope_basis === 'unknown') return 'unknown'
  if (budget.scope_basis === 'inactive' || budget.is_active === false) return 'inactive'
  if (!budgetAllowanceKnown(budget)) return 'unknown'
  if (budget.scope_basis === 'current_settings_trial') return 'trial'
  return 'recorded'
}

/**
 * Converts a budget into the text/colour shown on a card. The status word lives
 * inside `remainingText` (as on the home widget) so a card never repeats it in
 * a separate label. Missing remaining data is reported plainly, not guessed.
 */
export function budgetPresentation(budget: Budget | null | undefined): BudgetPresentation {
  if (!budget) {
    return {
      allowance: 'unknown', remaining: 'unavailable', amountText: '额度未记录',
      remainingText: '剩余额度 —', remainingValue: null, chip: null,
      hint: null, tone: 'unknown',
    }
  }

  const allowance = allowanceState(budget)
  if (allowance === 'inactive') {
    return {
      allowance, remaining: 'unavailable', amountText: '已停用',
      remainingText: '剩余额度 —', remainingValue: null, chip: '已停用',
      hint: '已停用 · 仍展示实际消费', tone: 'unknown',
    }
  }
  if (allowance === 'unknown') {
    return {
      allowance, remaining: 'unavailable', amountText: '额度未记录',
      remainingText: '剩余额度 —', remainingValue: null, chip: '未记录',
      hint: '额度未记录 · 不计算剩余和使用率', tone: 'unknown',
    }
  }

  const chip = allowance === 'trial' ? '试算' : null
  const hint = allowance === 'trial' ? '按当前设置试算 · 不是该月额度记录' : null
  const amountText = `¥${formatBudgetMoney(budget.amount)}`
  const cents = remainingCents(budget.remaining)

  // A known allowance without a usable balance is reported plainly: the card
  // simply has no remaining figure to show, without guessing at a cause.
  if (cents == null) {
    return {
      allowance, remaining: 'unavailable', amountText, remainingText: '剩余暂不可用',
      remainingValue: null, chip, hint, tone: 'unknown',
    }
  }

  if (cents > 0) {
    const value = cents / 100
    return {
      allowance, remaining: 'remaining', amountText,
      remainingText: `剩余 ¥${formatBudgetMoney(value)}`, remainingValue: value,
      chip, hint, tone: 'positive',
    }
  }
  if (cents === 0) {
    return {
      allowance, remaining: 'used-up', amountText, remainingText: '刚好用完',
      remainingValue: 0, chip, hint, tone: 'muted',
    }
  }
  const overspent = -cents / 100
  return {
    allowance, remaining: 'overspent', amountText,
    remainingText: `超支 ¥${formatBudgetMoney(overspent)}`, remainingValue: overspent,
    chip, hint, tone: 'negative',
  }
}

export function hasBudgetProgress(budget: Budget): budget is Budget & { percentage: number } {
  return budgetAllowanceKnown(budget)
    && budget.percentage != null && Number.isFinite(budget.percentage)
}

export function progressValue(percent: number): number {
  return Math.max(0, Math.min(percent, 100))
}

/**
 * Progress colour follows the authoritative balance and the user's own
 * reminder threshold, the same way the home budget widget does. A budget that
 * is exactly used up is neither overspent nor near its limit.
 */
export function getProgressColor(budget: Budget): string {
  if (!hasBudgetProgress(budget)) return 'bg-(--ledger-action)'
  const cents = remainingCents(budget.remaining)
  if (cents != null) {
    if (cents === 0) return 'bg-(--ledger-action)'
    if (cents < 0) return 'bg-(--ledger-error-text)'
  }
  if (thresholdReached(budget)) {
    return 'bg-(--ledger-warning-text)'
  }
  return 'bg-(--ledger-action)'
}

/** True only for a still-usable budget that reached the user's reminder threshold. */
export function thresholdReached(budget: Budget): boolean {
  if (!hasBudgetProgress(budget)) return false
  const cents = remainingCents(budget.remaining)
  return cents != null && cents > 0 && budget.alert_threshold != null
    && budget.alert_threshold > 0 && budget.percentage >= budget.alert_threshold
}

/**
 * Time progress of the ledger's current month, computed in the ledger's own
 * timezone (from metadata already loaded with the budget list). Returns null
 * when the selected month is not the current month or the offset is missing,
 * so no extra request and no browser-timezone assumption is involved.
 */
export function currentMonthProgress(
  month: string,
  metadata: BudgetMonthMetadata | null | undefined,
  now: Date = new Date(),
): MonthProgress | null {
  if (!metadata || month !== metadata.current_month) return null
  if (!Number.isFinite(metadata.month_utc_offset_seconds)) return null

  const shifted = new Date(now.getTime() + metadata.month_utc_offset_seconds * 1000)
  const year = shifted.getUTCFullYear()
  const monthIndex = shifted.getUTCMonth()
  const ledgerMonth = `${year}-${twoDigits(monthIndex + 1)}`
  if (ledgerMonth !== month) return null

  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  const day = shifted.getUTCDate()
  return {
    day,
    daysInMonth,
    remainingDays: daysInMonth - day + 1, // today included
    progressPercent: Math.min(100, Math.max(0, Math.round(day / daysInMonth * 100))),
  }
}

/** Spendable amount per remaining day; null unless there is a positive balance. */
export function dailyAvailable(remaining: number | null | undefined, remainingDays: number | null | undefined): number | null {
  if (remaining == null || !Number.isFinite(remaining) || remaining <= 0) return null
  if (remainingDays == null || !Number.isFinite(remainingDays) || remainingDays <= 0) return null
  return Math.round((remaining / remainingDays) * 100) / 100
}

function presentationRank(budget: Budget): number {
  const allowance = allowanceState(budget)
  if (allowance !== 'recorded' && allowance !== 'trial') return 3
  const cents = remainingCents(budget.remaining)
  if (cents == null || cents < 0) return 0
  if (thresholdReached(budget)) return 1
  if (Number(budget.spent || 0) > 0) return 2
  return 3
}

/** Data-bearing and anomalous category budgets surface before quiet ones. */
export function sortCategoryBudgets(budgets: Budget[]): Budget[] {
  return budgets
    .map((budget, index) => ({ budget, index }))
    .sort((a, b) => presentationRank(a.budget) - presentationRank(b.budget) || a.index - b.index)
    .map(entry => entry.budget)
}
