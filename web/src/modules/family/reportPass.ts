import { generatedRequest } from '@/platform/http/generatedRequest'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { currentQueryIdentity, type QueryIdentity } from '@/platform/query'
import { getSessionPort } from '@/platform/session/port'
import { reportOrigin, type ReportTarget } from './reportAccess'

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/
const passPattern = /^[A-Za-z0-9_-]{43}$/

function check(valid: unknown): asserts valid {
  if (!valid) throw Error('无法确认月报授权')
}

function cents(amount: number) {
  check(typeof amount === 'number' && /^\d+(?:\.\d{1,2})?$/.test(String(amount)))
  const [whole, fraction = ''] = String(amount).split('.')
  const value = Number(whole + fraction.padEnd(2, '0'))
  check(Number.isSafeInteger(value))
  return value
}

interface Category { name: string; amount: number; count: number }
export interface SharedReport {
  name: string
  month: string
  expense_total: number
  count: number
  categories: Category[]
}

function readReport(data: SharedReport): SharedReport {
  const { name, month, expense_total, count } = data
  check(typeof name === 'string' && name.trim() && typeof month === 'string' && monthPattern.test(month))
  check(Number.isSafeInteger(count) && count >= 0 && Array.isArray(data.categories))
  let remaining = cents(expense_total)
  let entries = count
  const categories = data.categories.map(({ name, amount, count }) => {
    check(typeof name === 'string' && name.trim() && Number.isSafeInteger(count) && count > 0)
    remaining -= cents(amount)
    entries -= count
    check(remaining >= 0 && entries >= 0)
    return { name, amount, count }
  })
  check(remaining === 0 && entries === 0)
  return { name, month, expense_total, count, categories }
}

export function sameViewer(identity: QueryIdentity, owner: boolean) {
  const current = currentQueryIdentity()
  return !!reportOrigin() && identity.origin === reportOrigin() && identity.apiBase === current.apiBase &&
    current.sessionGeneration === identity.sessionGeneration && current.userId === identity.userId &&
    (!owner || (current.userId !== null && !!getSessionPort().accessToken))
}

async function request<T>(identity: QueryIdentity, signal: AbortSignal, url: string, body?: object) {
  const owner = url !== '/family/shared-report'
  check(sameViewer(identity, owner) && !document.hidden && !signal.aborted)
  const result = await generatedRequest<{ data: T }>({
    url, method: body ? 'POST' : 'DELETE', data: body,
    baseURL: identity.origin + identity.apiBase,
    adapter: 'fetch', withCredentials: false, withXSRFToken: false,
    fetchOptions: { redirect: 'error', mode: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer' },
    transformRequest(data, headers) {
      // Runs after the shared client's bearer interceptor.
      if (!owner) headers.delete('Authorization')
      else check(headers.has('Authorization'))
      return JSON.stringify(data)
    },
    // Keep even 401 out of the client's refresh/replay and logout paths.
    validateStatus: () => true,
    transformResponse(raw, _headers, status) {
      check(status && status >= 200 && status < 300)
      return JSON.parse(raw)
    },
  }, sessionRequestOptions(identity, signal))
  check(!signal.aborted && !document.hidden && sameViewer(identity, owner))
  return result.data
}

export async function viewReport(identity: QueryIdentity, signal: AbortSignal, pass: string) {
  check(passPattern.test(pass))
  return readReport(await request<SharedReport>(identity, signal, '/family/shared-report', { pass }))
}

export async function managePass(identity: QueryIdentity, signal: AbortSignal, target: ReportTarget, revoke: boolean) {
  check(/^[A-Za-z0-9_-]+$/.test(target.id) && monthPattern.test(target.month) && target.name.trim())
  const url = `/family/members/${target.id}/report-pass`
  if (revoke) {
    check((await request<{ revoked: boolean }>(identity, signal, url)).revoked === true)
    return null
  }
  const { pass, expires_at } = await request<{ pass: string; expires_at: string }>(identity, signal, url, { month: target.month })
  const expires = Date.parse(expires_at)
  check(typeof pass === 'string' && passPattern.test(pass) && typeof expires_at === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(expires_at) && expires > Date.now() && expires <= Date.now() + 610000)
  return { pass, expires }
}
