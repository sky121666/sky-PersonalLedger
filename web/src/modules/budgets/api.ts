import type { AxiosRequestConfig } from 'axios'
import {
  deleteBudget, getBudgetSummary, listBudgets, setBudgetRevision, setCategoryBudget, setTotalBudget,
} from '@/contracts/generated/ledger'
import type {
  BudgetItem, BudgetMonthMetadata, BudgetRecord, BudgetRevision, BudgetSummary as WireBudgetSummary,
  SetBudgetRevisionRequest,
} from '@/contracts/generated/model'

export type { BudgetMonthMetadata, BudgetRevision, BudgetScopeBasis } from '@/contracts/generated/model'
export type BudgetRevisionRequest = SetBudgetRevisionRequest
export type Budget = Pick<BudgetItem, 'id' | 'category_id' | 'amount' | 'alert_threshold' | 'is_active'>
  & Partial<Omit<BudgetItem, 'member_id'>>
  & { member_id?: string | null; period?: BudgetRecord['period'] }
export interface BudgetListResponse {
  total_budget: Budget | null
  category_budgets: Budget[]
  member_budgets: Budget[]
  metadata?: BudgetMonthMetadata
}

export type OverLimit = WireBudgetSummary['over_budget_categories'][number]
export type BudgetSummary = Omit<WireBudgetSummary, 'metadata' | 'scope_basis'>
  & Partial<Pick<WireBudgetSummary, 'metadata' | 'scope_basis'>>

export const budgetApi = {
  async getList(month?: string, config?: AxiosRequestConfig): Promise<BudgetListResponse> {
    const params = { ...config?.params, ...(month ? { month } : {}) }
    const response = await listBudgets(params, config?.params ? { ...config, params } : config)
    return response.data
  },
  async getSummary(config?: AxiosRequestConfig): Promise<BudgetSummary> {
    return (await getBudgetSummary(config)).data
  },
  async setRevision(request: BudgetRevisionRequest, config?: AxiosRequestConfig): Promise<BudgetRevision> {
    return (await setBudgetRevision(request, config)).data
  },
  async setTotal(amount: number, alertThreshold?: number, memberId?: string): Promise<Budget> {
    return (await setTotalBudget({ amount, alert_threshold: alertThreshold || 80, member_id: memberId || undefined })).data
  },
  async setCategory(categoryId: string, amount: number, alertThreshold?: number, memberId?: string): Promise<Budget> {
    return (await setCategoryBudget({ category_id: categoryId, amount, alert_threshold: alertThreshold || 80, member_id: memberId || undefined })).data
  },
  async delete(id: string): Promise<void> {
    await deleteBudget(id)
  },
}
