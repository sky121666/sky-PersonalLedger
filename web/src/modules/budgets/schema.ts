import { z } from 'zod'
import type { BudgetMonthMetadata } from './api'

export type BudgetMode = 'total' | 'category' | 'member'

function decimalCents(text: string): bigint | null {
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null
  const [whole, fractional = ''] = text.split('.')
  return BigInt(whole!) * 100n + BigInt(fractional.padEnd(2, '0'))
}

export function exactBudgetAmount(raw: string): number | null {
  const text = raw.trim().replace(/^\./, '0.')
  const cents = decimalCents(text)
  if (cents === null || cents <= 0n || cents > 9007199254740991n) return null
  const amount = Number(text)
  const persisted = Number(cents) / 100
  if (!Number.isFinite(amount) || !Number.isSafeInteger(Math.round(amount * 100)) ||
    BigInt(Math.round(amount * 100)) !== cents || BigInt(Math.round(persisted * 100)) !== cents ||
    decimalCents(JSON.stringify(amount)) !== cents || decimalCents(JSON.stringify(persisted)) !== cents) return null
  return amount
}

export function createBudgetEditorSchema(context: () => {
  mode: BudgetMode
  stopping: boolean
  metadata?: BudgetMonthMetadata
  retrying: boolean
}) {
  return z.object({
    amount: z.string(),
    categoryId: z.string(),
    memberId: z.string(),
    effectiveMonth: z.string(),
    alertThreshold: z.union([z.string(), z.number()]),
  }).superRefine((draft, validation) => {
    const { mode, stopping, metadata, retrying } = context()
    if (retrying) return
    function reject(field: keyof typeof draft, message: string) {
      validation.addIssue({ code: 'custom', path: [field], message })
    }
    if (metadata?.contract_version !== 1) {
      reject('effectiveMonth', '当前服务尚不支持按生效月保存预算，请升级服务后重试')
      return
    }
    if (mode === 'member' && !draft.memberId) reject('memberId', '请选择家庭成员')
    if (mode === 'category' && !draft.categoryId) reject('categoryId', '请选择分类')
    if (!stopping && exactBudgetAmount(draft.amount) === null) {
      reject('amount', '请输入可精确保存的正数金额，最多两位小数')
    }
    if (![metadata.current_month, metadata.next_month].includes(draft.effectiveMonth)) {
      reject('effectiveMonth', '请选择服务端本月或下月生效，不更改过往月份的额度')
    }
    const threshold = Number(draft.alertThreshold)
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100) {
      reject('alertThreshold', '提醒阈值须为 1 到 100 的整数')
    }
  })
}
