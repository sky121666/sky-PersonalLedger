import type { QueryIdentity } from '@/platform/query'

export function requireTransactionOwner(identity: QueryIdentity) {
  if (!Number.isSafeInteger(identity.userId) || !identity.userId || identity.userId < 0) {
    throw Error('当前用户尚未确认，请稍后重试')
  }
  return identity
}
