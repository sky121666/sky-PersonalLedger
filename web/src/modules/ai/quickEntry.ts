import { z } from 'zod'
import { generatedRequest } from '@/platform/http/generatedRequest'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import type { QueryIdentity } from '@/platform/query'
import type { Category } from '@/modules/classification'
import type { CreateTransactionParams } from '@/modules/transactions'

export type InputKind = 'image' | 'text'
export type Source = { text: string } | { image_data_url: string }

const suggestionId = z.string().min(1).refine(id => id.trim() === id)
const suggestion = z.object({
  source: z.enum(['remembered', 'history']),
  account_id: suggestionId, category_id: suggestionId,
  count: z.number().int().positive(),
}).refine(value => value.source !== 'history' || value.count >= 2)

const recognition = z.object({
  type: z.enum(['income', 'expense']),
  amount: z.string(), transaction_date: z.string(),
  account_id: z.string().min(1), category_id: z.string().optional(), category_name: z.string().optional(),
  remark: z.string(), confidence: z.number().min(0).max(1), currency: z.string(),
  auto_eligible: z.boolean(), warnings: z.array(z.string()),
  suggestion: suggestion.optional(),
  entry_key: z.string(), duplicate: z.boolean(),
})
export type Candidate = z.infer<typeof recognition>
type Choice = Pick<Category, 'id' | 'type'>

export function cents(value: string) {
  const match = /^(0|[1-9]\d{0,13})(?:\.(\d{1,2}))?$/.exec(value)
  if (!match) return 0
  const fraction = (match[2] || '').padEnd(2, '0')
  const amount = Number(match[1] + fraction)
  // The transaction API accepts a JSON number. Reject amounts that lose cents on the wire.
  return Number.isSafeInteger(amount) && Math.round(amount / 100 * 100) === amount && (amount / 100).toFixed(2) === match[1] + '.' + fraction ? amount : 0
}

export function validLimit(value: string) {
  const amount = cents(value)
  return amount > 0 && amount <= 1_000_000
}

export function reviewBlock(item: Candidate, account: string) {
  if (item.duplicate !== false) return '可能已记过这笔，请先查看交易记录。'
  if (!account || item.account_id !== account) return '识别账户与所选账户不符，请重新识别。'
  if (item.currency !== 'CNY') return '仅支持人民币，请核实币种后重新输入。'
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(item.entry_key)) return '缺少有效记账标识，请重新识别。'
  return ''
}

export function transactionFor(item: Candidate, account: string, categories: Choice[]): CreateTransactionParams | null {
  const amount = cents(item.amount)
  if (reviewBlock(item, account) || !amount || !item.category_id ||
    !categories.some(category => category.id === item.category_id && category.type === item.type) ||
    !z.iso.date().safeParse(item.transaction_date).success || item.transaction_date.startsWith('0000-')) return null
  return {
    type: item.type, account_id: account, amount: amount / 100, category_id: item.category_id,
    transaction_date: item.transaction_date, remark: item.remark, idempotency_key: item.entry_key,
  }
}

export function automaticTransaction(item: Candidate, account: string, categories: Choice[], limit: string) {
  if (item.suggestion && (item.suggestion.account_id !== account || item.suggestion.category_id !== item.category_id)) return null
  if (item.auto_eligible !== true || !(item.confidence >= 0.95 && item.confidence <= 1) ||
    item.warnings.length || !validLimit(limit) || cents(item.amount) > cents(limit)) return null
  return transactionFor(item, account, categories)
}

export async function readImage(file: File) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > 4 * 1024 * 1024) {
    throw Error('请选择不超过 4 MiB 的 JPEG 或 PNG 图片。')
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const data = String(reader.result)
      if (data.startsWith(file.type === 'image/png' ? 'data:image/png;base64,iVBORw0KGgo' : 'data:image/jpeg;base64,/9j/')) resolve(data)
      else reject(Error('图片格式不符，请重新选择。'))
    }
    reader.onerror = reader.onabort = () => reject(Error('读取图片失败，请重新选择。'))
    reader.readAsDataURL(file)
  })
}

async function post<T>(identity: QueryIdentity, signal: AbortSignal, url: string, data: object, schema: z.ZodType<T>) {
  const wire = await generatedRequest<unknown>({ url, method: 'POST', data, timeout: 60_000 }, sessionRequestOptions(identity, signal))
  const parsed = z.object({ code: z.literal(0), data: schema }).safeParse(wire)
  if (!parsed.success) throw Error('AI 返回的数据不完整，请重试。')
  return parsed.data.data
}

export function probe(identity: QueryIdentity, signal: AbortSignal, provider_id: string, kind: InputKind) {
  return post(identity, signal, '/ai/quick-entry/probe', { provider_id, kind },
    z.object({ supported: z.boolean(), kind: z.literal(kind), model: z.string().min(1) }))
}

export function recognize(identity: QueryIdentity, signal: AbortSignal, provider_id: string, account_id: string, source: Source, updatedAt?: string) {
  return post(identity, signal, '/ai/quick-entry/recognize', { provider_id, account_id, ...source, ...(updatedAt ? { expected_provider_updated_at: updatedAt } : {}) }, recognition)
}

type MerchantPreference = { merchant: string; type: Candidate['type'] } & (
  | { action: 'forget' }
  | { action: 'remember'; account_id: string; category_id: string }
)

export function setMerchantPreference(identity: QueryIdentity, signal: AbortSignal, data: MerchantPreference) {
  return post(identity, signal, '/ai/quick-entry/merchant', data,
    z.object({ remembered: z.literal(data.action === 'remember') }))
}
