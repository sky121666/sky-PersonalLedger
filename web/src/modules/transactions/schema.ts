import { z } from 'zod'
import dayjs from 'dayjs'

export const transactionDraftSchema = z.looseObject({
  type: z.enum(['income', 'expense', 'transfer']),
  amount: z.union([z.string(), z.number()]),
  account_id: z.string(),
  to_account_id: z.string(),
  category_id: z.string(),
  member_id: z.string(),
  paid_by_member_id: z.string(),
  tag_names: z.array(z.string()),
  transaction_date: z.string(),
  remark: z.string(),
  images: z.string(),
})

export const transactionFormSchema = transactionDraftSchema.superRefine((form, context) => {
  const amount = Number.parseFloat(String(form.amount))
  if (!Number.isFinite(amount) || amount <= 0) context.addIssue({ code: 'custom', path: ['amount'], message: '请输入大于 0 的金额' })
  if (!form.account_id) context.addIssue({ code: 'custom', path: ['account_id'], message: '请选择账户' })
  if (form.type === 'transfer') {
    if (!form.to_account_id || form.to_account_id === form.account_id) {
      context.addIssue({ code: 'custom', path: ['to_account_id'], message: '请选择不同的转入账户' })
    }
  } else if (!form.category_id) context.addIssue({ code: 'custom', path: ['category_id'], message: '请选择分类' })
  if (!form.transaction_date || !dayjs(form.transaction_date).isValid()) {
    context.addIssue({ code: 'custom', path: ['transaction_date'], message: '请选择有效日期' })
  }
})
