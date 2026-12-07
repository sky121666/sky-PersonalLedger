import { z } from 'zod'
import { AccountType, DebtTrackingMode } from '@/contracts/generated/model'
import { isDebtAccount } from '@/utils/accountTypeRules'
import { debtCents } from '@/utils/debtAmounts'

export const accountEditFormSchema = z.object({
  name: z.string().refine(value => value.trim().length > 0, '请输入卡片名称'),
  icon: z.string(),
  color: z.string(),
})

export const accountCreateFormSchema = accountEditFormSchema.extend({
  type: z.enum(AccountType),
  initial_balance: z.union([z.string(), z.number()]),
  debt_tracking_mode: z.enum(DebtTrackingMode),
}).superRefine((state, context) => {
  if (state.debt_tracking_mode !== 'managed' || !isDebtAccount(state.type)) return
  try {
    debtCents(String(state.initial_balance))
  } catch (cause) {
    context.addIssue({ code: 'custom', path: ['initial_balance'],
      message: cause instanceof Error ? cause.message : '请输入有效的初始余额' })
  }
})

export type AccountFormState = z.input<typeof accountCreateFormSchema>
