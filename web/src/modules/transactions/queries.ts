import { queryOptions, type QueryFunctionContext } from '@tanstack/vue-query'
import { ledgerQueryKey, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { transactionApi, type TransactionListParams } from '@/modules/transactions/api'
import { templateApi } from '@/modules/transactions/templateApi'
import { requireTransactionOwner } from './identity'

export { requireTransactionOwner } from './identity'

export const transactionQueries = {
  list(identity: QueryIdentity, params: TransactionListParams = {}) {
    const listKey = ledgerQueryKey(identity, 'transactions', 'list', { ...params })
    return {
      queryKey: listKey,
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }: QueryFunctionContext<typeof listKey>) => transactionApi.getList(
        queryKey[4], sessionRequestOptions(requireTransactionOwner(queryKey[1]), signal),
      ),
    }
  },
  detail(identity: QueryIdentity, transactionId: string) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'transactions', 'detail', { transactionId }),
      enabled: identity.userId !== null && !!transactionId,
      queryFn: ({ queryKey, signal }) => transactionApi.getById(
        queryKey[4].transactionId as string, sessionRequestOptions(requireTransactionOwner(queryKey[1]), signal),
      ),
    })
  },
  templates(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'templates', 'list'),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => templateApi.list(sessionRequestOptions(requireTransactionOwner(queryKey[1]), signal)),
    })
  },
}
