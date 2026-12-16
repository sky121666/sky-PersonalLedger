import { exactAmount } from './offlineQueue'

export const currencies = ['USD', 'HKD', 'JPY', 'EUR', 'GBP', 'SGD', 'THB', 'KRW', 'AUD', 'CAD', 'TWD']
const marker = /【折算 [A-Z]{3} \d{1,14}(?:\.\d{1,2})? × \d{1,14}(?:\.\d{1,8})? CNY】/

export function manualExchange(currency: string, foreign: string, rate: string, remark: string) {
  if (!currencies.includes(currency)) return { error: '请选择原币' }
  if (!/^\d{1,14}(?:\.\d{1,2})?$/.test(foreign)) return { error: '请输入正数金额，最多两位小数' }
  if (!/^\d{1,14}(?:\.\d{1,8})?$/.test(rate)) return { error: '请输入正数汇率，最多八位小数' }

  const [whole, fraction = ''] = foreign.split('.')
  const minor = BigInt(whole + fraction.padEnd(2, '0'))
  const scale = 10n ** BigInt(rate.split('.')[1]?.length ?? 0)
  const units = BigInt(rate.replace('.', ''))
  if (!minor || !units) return { error: '金额和汇率须大于 0' }
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return { error: '原币金额超出范围' }
  const cents = (minor * units + scale / 2n) / scale
  if (!cents) return { error: '折算后不足一分' }
  const amount = (cents / 100n) + '.' + String(cents % 100n).padStart(2, '0')
  try {
    // Check the legacy API's decimal-to-cents round trip before filling the form.
    if (BigInt(Math.round(exactAmount(amount) * 100)) !== cents) {
      return { error: '人民币金额超出可精确记账范围' }
    }
  } catch {
    return { error: '人民币金额超出可精确记账范围' }
  }

  const stamp = `【折算 ${currency} ${foreign} × ${rate} CNY】`
  const updated = marker.test(remark) ? remark.replace(marker, stamp) : remark + (remark ? ' ' : '') + stamp
  if (Array.from(updated).length > 500) return { error: '折算后备注超过 500 字，请先精简原备注' }
  return { amount, remark: updated }
}
