import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { formatLocalMonth } from '@/utils/localDate'
import { validAnalysisMonth } from '@/modules/transactions'

// A month is required for these summaries. Rejected edits must also restore the
// native input, otherwise an empty control can still represent the previous URL.
export function restoreAnalysisMonth(event: Event, month: string) {
  const input = event.currentTarget as HTMLInputElement
  if (!validAnalysisMonth(input.value)) input.value = month
}

// Date selection belongs to the route, so Back and reload restore the same scope.
export function useAnalysisMonth() {
  const route = useRoute()
  const router = useRouter()
  const initialMonth = formatLocalMonth()
  return computed({
    get: () => validAnalysisMonth(route.query.month) ? route.query.month : initialMonth,
    set: (month: string) => {
      if (validAnalysisMonth(month)) void router.replace({ query: { ...route.query, month } })
    },
  })
}
