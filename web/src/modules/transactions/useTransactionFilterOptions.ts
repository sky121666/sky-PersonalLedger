import { computed, reactive, type ComputedRef } from 'vue'
import { useQueryIdentity } from '@/platform/query'
import { useTransactionOptions } from './useTransactionOptions'
import type { TransactionListFilters } from './transactionListParams'

export const transactionFilterFields = [
  { key: 'account_id', label: '账户' },
  { key: 'category_id', label: '分类' },
  { key: 'member_id', label: '成员归属' },
  { key: 'tag_name', label: '标签' },
] as const

export const transactionTypeOptions = [
  { value: '', label: '全部' },
  { value: 'expense', label: '支出' },
  { value: 'income', label: '收入' },
  { value: 'transfer', label: '转账' },
]

export type TransactionFilterField = typeof transactionFilterFields[number]['key']
type Choice = { value: string; label: string; detail?: string; icon?: string }
export type TransactionFilterOptions = {
  choices: Record<TransactionFilterField, Choice[]>
  loading: boolean
  error: string
}

export function filterChoices(state: TransactionFilterOptions, key: TransactionFilterField, selected = ''): Choice[] {
  const options = [
    { value: '', label: '全部' },
    ...(key === 'member_id' ? [{ value: '$none', label: '未归属' }] : key === 'category_id' ? [{ value: '$none', label: '未分类' }] : []),
    ...state.choices[key],
  ]
  if (selected && !options.some(option => option.value === selected)) {
    options.push({
      value: selected,
      label: key === 'tag_name' ? selected : `原筛选（${selected}）`,
      detail: '当前选项中不可用，仍保留此筛选',
    })
  }
  return options
}

export function useTransactionFilterOptions(filters: ComputedRef<TransactionListFilters>) {
  const identity = useQueryIdentity()
  const query = useTransactionOptions(true)
  const data = query.data
  const state = reactive({
    choices: computed<TransactionFilterOptions['choices']>(() => reactive({
      account_id: data.value?.accounts.map(account => ({ value: account.id, label: account.name, detail: account.is_archived ? '已归档' : undefined })) || [],
      category_id: data.value?.categories.map(category => ({ value: category.id, label: category.name, icon: category.icon, detail: category.type === 'income' ? '收入' : '支出' })) || [],
      member_id: data.value?.familyMembers.map(member => ({ value: member.id, label: member.name, detail: member.is_enabled ? '' : '已停用' })) || [],
      tag_name: data.value?.tags.map(tag => ({ value: tag.name, label: tag.name, icon: tag.icon })) || [],
    })),
    loading: computed(() => query.isFetching.value),
    error: computed(() => identity.value.userId === null
      ? '当前用户尚未确认，筛选条件仍保留。'
      : Object.keys(data.value.failures).length > 0
        ? '部分筛选选项加载失败，已选条件仍保留。' : ''),
  })

  const description = computed(() => {
    const f = filters.value, parts: string[] = []
    if (f.type) parts.push(transactionTypeOptions.find(option => option.value === f.type)?.label || f.type)
    if (f.start_date || f.end_date) parts.push(`${f.start_date || '不限开始'} 至 ${f.end_date || '不限结束'}`)
    for (const { key, label } of transactionFilterFields) {
      if (f[key]) parts.push(`${label}：${filterChoices(state, key, f[key]).find(option => option.value === f[key])!.label}`)
    }
    if (f.unassigned_member) parts.push('未归属')
    if (f.uncategorized) parts.push('未分类')
    if (f.keyword) parts.push(`搜索：${f.keyword}`)
    if (f.min_amount || f.max_amount) parts.push(`金额 ${f.min_amount || 0}–${f.max_amount || '不限'}`)
    if (f.include_system) parts.push('含系统流水')
    return parts.join(' · ')
  })

  async function load() {
    if (identity.value.userId === null) return
    await query.load(true)
  }

  return { state, description, load }
}
