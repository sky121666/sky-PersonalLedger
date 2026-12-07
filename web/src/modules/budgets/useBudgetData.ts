import { computed, ref, type Ref } from 'vue'
import { formatLocalMonth } from '@/utils/localDate'
import { useCategories } from '@/modules/classification'
import { useFamilyMembers } from '@/modules/family'
import { useBudgetList } from './queries'

export function useBudgetData(month: Ref<string> = ref(formatLocalMonth())) {
  const budgets = useBudgetList(month)
  const categoryQuery = useCategories('expense')
  const memberQuery = useFamilyMembers()
  const loading = computed(() => [budgets, categoryQuery, memberQuery].some(query => query.isPending.value || query.isFetching.value))
  const loadFailed = computed(() => budgets.isError.value || categoryQuery.isError.value)
  const totalBudget = computed(() => budgets.data.value?.total_budget ?? null)
  const categoryBudgets = computed(() => budgets.data.value?.category_budgets ?? [])
  const memberBudgets = computed(() => budgets.data.value?.member_budgets ?? [])
  const categories = computed(() => categoryQuery.data.value ?? [])
  const familyMembers = computed(() => memberQuery.data.value ?? [])
  const membersLoadFailed = computed(() => memberQuery.isError.value)
  const metadata = computed(() => loading.value || loadFailed.value ? undefined : budgets.data.value?.metadata)

  async function loadData() {
    await Promise.all([budgets.refetch(), categoryQuery.refetch(), memberQuery.refetch()])
  }

  return {
    loading, loadFailed, totalBudget, categoryBudgets, memberBudgets,
    categories, familyMembers, membersLoadFailed, metadata, loadData
  }
}
