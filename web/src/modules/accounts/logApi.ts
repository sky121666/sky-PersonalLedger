import type { AxiosRequestConfig } from 'axios'
import { z } from 'zod'
import { listAccountLogs, listAccountLogsByAccount } from '@/contracts/generated/ledger'
import type {
  AccountLog as AccountLogDto,
  AccountLogListResponse as AccountLogWireResponse,
  AccountLogListResponseData,
  ListAccountLogsParams,
} from '@/contracts/generated/model'

export type AccountLog = Omit<AccountLogDto, 'account'> & {
  account?: Pick<NonNullable<AccountLogDto['account']>, 'id' | 'name' | 'icon' | 'color'>
}
export type AccountLogListResponse = Omit<AccountLogListResponseData, 'list'> & { list: AccountLog[] }
export type AccountLogParams = ListAccountLogsParams

const logSchema = z.object({
  id: z.string().min(1),
  type: z.string(),
  balance_before: z.number(),
  balance_after: z.number(),
  created_at: z.string(),
  amount: z.number().optional(),
  account_id: z.string().optional(),
  user_id: z.number().int().positive().optional(),
  transaction_id: z.string().optional(),
  reminder_id: z.string().optional(),
  lending_id: z.string().optional(),
  debt_operation_id: z.string().optional(),
  remark: z.string().optional(),
  account: z.object({ id: z.string(), name: z.string(), icon: z.string(), color: z.string() }).optional(),
})
const logPageSchema = z.object({
  code: z.literal(0),
  message: z.string().optional(),
  data: z.object({
    list: z.array(logSchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive().optional(),
    page_size: z.number().int().positive().optional(),
  }),
})

function logResponseData(wire: AccountLogWireResponse): AccountLogListResponse {
  if (!logPageSchema.safeParse(wire).success) throw Error('账户流水响应格式异常，请刷新后重试。')
  return wire.data
}

export const accountLogApi = {
  async getAll(params?: AccountLogParams, config?: AxiosRequestConfig): Promise<AccountLogListResponse> {
    return logResponseData(await listAccountLogs(params, {
      ...config, params: { ...config?.params, ...params },
    }))
  },

  async getByAccountId(accountId: string, params?: AccountLogParams, config?: AxiosRequestConfig): Promise<AccountLogListResponse> {
    return logResponseData(await listAccountLogsByAccount(accountId, params, {
      ...config, params: { ...config?.params, ...params },
    }))
  },
}
