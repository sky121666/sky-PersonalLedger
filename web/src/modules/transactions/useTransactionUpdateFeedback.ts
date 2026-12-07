import { onScopeDispose, ref, watch, type Ref } from 'vue'
import type { Transaction } from './api'

// Presentation only: compare successful results within the same query. Never
// treat a filter change, a late response, or a loading error as a saved record.
export function useTransactionUpdateFeedback(
  rows: Readonly<Ref<Transaction[]>>,
  queryKey: Readonly<Ref<string>>,
  ready: Readonly<Ref<boolean>>,
) {
  const updated = ref<ReadonlySet<string>>(new Set())
  let previous = new Map<string, string>()
  let owner = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  function clear() { clearTimeout(timer); updated.value = new Set() }
  watch(queryKey, () => { clear(); previous.clear(); owner = '' }, { flush: 'sync' })
  watch([rows, ready], () => {
    if (!rows.value.length) { clear(); previous.clear(); owner = ''; return }
    if (!ready.value) return
    const next = new Map(rows.value.map(row => [row.id, JSON.stringify([
      row.type, row.amount, row.transaction_date, row.remark, row.account_id,
      row.to_account_id, row.category_id, row.spending_amount, row.member_id, row.paid_by_member_id,
    ])]))
    if (owner === queryKey.value && previous.size) {
      const changed = new Set([...next].filter(([id, value]) => previous.has(id) && previous.get(id) !== value).map(([id]) => id))
      if (changed.size) {
        clear()
        updated.value = changed
        timer = setTimeout(clear, 1200)
      }
    }
    owner = queryKey.value
    previous = next
  }, { immediate: true })
  onScopeDispose(clear)
  return updated
}
