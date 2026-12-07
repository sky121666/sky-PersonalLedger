<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { CreditCard, Shapes, Users, Tag } from '@lucide/vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import OptionPicker from '@/design-system/components/OptionPicker.vue'
import { uiFinanceButton, uiFinanceField, uiFinanceInput, uiFinanceFormError, uiFinancePrimaryButton } from '@/design-system/uiClasses'
import { clearTransactionFilters, parseTransactionFilters, serializeTransactionFilters, type TransactionListFilters } from './transactionListParams'
import { filterChoices, transactionFilterFields, transactionTypeOptions as typeOptions, type TransactionFilterField, type TransactionFilterOptions } from '@/modules/transactions/useTransactionFilterOptions'

const props = defineProps<{
  filters: TransactionListFilters
  keyword: string
  options: TransactionFilterOptions
  returnFocus: HTMLElement | null
}>()
const emit = defineEmits<{
  close: []
  apply: [filters: TransactionListFilters]
  retryOptions: []
}>()
// Each opening starts a local draft; closing never changes the applied URL.
const filterDraft = ref<TransactionListFilters>({ ...props.filters })
const filterError = ref('')
type FilterErrorField = 'start_date' | 'end_date' | 'min_amount' | 'max_amount'
const fieldErrors = ref<Partial<Record<FilterErrorField, string>>>({})
const moreConditions = ref<HTMLDetailsElement | null>(null)
const scopeField = ref<HTMLElement | null>(null)
const describedBy = (field: FilterErrorField) => fieldErrors.value[field] ? `transaction-filter-${field}-error` : undefined
const icons = { account_id: CreditCard, category_id: Shapes, member_id: Users, tag_name: Tag }
const selectorFields = transactionFilterFields.map(field => ({ ...field, icon: icons[field.key] }))
const optionsFor = (key: TransactionFilterField, selected: string) => filterChoices(props.options, key, selected)
function selectedDraft(key: TransactionFilterField) {
  if (key === 'member_id' && filterDraft.value.unassigned_member || key === 'category_id' && filterDraft.value.uncategorized) return '$none'
  return filterDraft.value[key] || ''
}
function selectDraft(key: TransactionFilterField, value: string) {
  filterDraft.value[key] = value === '$none' ? '' : value
  if (key === 'member_id') filterDraft.value.unassigned_member = value === '$none'
  if (key === 'category_id') filterDraft.value.uncategorized = value === '$none'
}
function selectType(value: string) {
  if (value === '') filterDraft.value.type = undefined
  else if (value === 'income' || value === 'expense' || value === 'transfer') filterDraft.value.type = value
}
function setScope(scope: string) {
  filterDraft.value.scope = scope as 'ledger' | 'statistics'
  filterDraft.value.with_summary = scope === 'statistics'
  if (scope === 'statistics') {
    filterDraft.value.include_system = false
    if (!['income', 'expense'].includes(filterDraft.value.type || '')) filterDraft.value.type = 'expense'
  }
}
watch(filterDraft, () => { fieldErrors.value = {}; filterError.value = '' }, { deep: true, flush: 'sync' })
function resetFilterDraft() { filterDraft.value = clearTransactionFilters(filterDraft.value, props.filters.type) }
async function applyFilter() {
  fieldErrors.value = {}
  filterError.value = ''
  for (const field of ['start_date', 'end_date'] as const) {
    const date = filterDraft.value[field]
    if (!date) continue
    const parsed = new Date(`${date}T00:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      fieldErrors.value[field] = '请选择有效日期。'
    }
  }
  if (filterDraft.value.start_date && filterDraft.value.end_date && filterDraft.value.start_date > filterDraft.value.end_date) {
    fieldErrors.value.start_date = '开始日期不能晚于结束日期。'
    fieldErrors.value.end_date = '结束日期不能早于开始日期。'
  }
  for (const field of ['min_amount', 'max_amount'] as const) {
    const amount = filterDraft.value[field]
    if (amount === undefined || String(amount) === '') continue
    if (!/^\d+(\.\d{1,2})?$/.test(String(amount)) || !Number.isSafeInteger(Math.round(Number(amount) * 100))) {
      fieldErrors.value[field] = '请输入不小于 0、最多两位小数的有效金额。'
    }
  }
  if (filterDraft.value.min_amount && filterDraft.value.max_amount && filterDraft.value.min_amount > filterDraft.value.max_amount) {
    fieldErrors.value.min_amount = '最低金额不能高于最高金额。'
    fieldErrors.value.max_amount = '最高金额不能低于最低金额。'
  }
  const first = (['start_date', 'end_date', 'min_amount', 'max_amount'] as const).find(field => fieldErrors.value[field])
  if (first) {
    if (first.endsWith('amount') && moreConditions.value) moreConditions.value.open = true
    await nextTick()
    document.getElementById(`transaction-filter-${first}`)?.focus()
    return
  }
  try {
    const value = { ...filterDraft.value, keyword: props.keyword }
    parseTransactionFilters(serializeTransactionFilters(value))
    emit('apply', value)
  } catch (error) {
    filterError.value = (error as Error).message
    if (moreConditions.value) moreConditions.value.open = true
    await nextTick()
    scopeField.value?.focus()
  }
}
</script>

<template>
  <AppDialog title="筛选明细" sheet :return-focus="returnFocus" @close="emit('close')">
    <SelectionControl :model-value="filterDraft.type || ''" @update:model-value="selectType" label="交易类型" :options="typeOptions" solid />
    <div class="finance-form-grid mt-5">
      <label v-for="field in [{ key: 'start_date', label: '开始日期' }, { key: 'end_date', label: '结束日期' }] as const" :key="field.key" :class="uiFinanceField">
        {{ field.label }}<input :id="`transaction-filter-${field.key}`" v-model="filterDraft[field.key]" type="date" :aria-label="field.label" :class="uiFinanceInput" :aria-invalid="!!fieldErrors[field.key] || undefined" :aria-describedby="describedBy(field.key)" />
        <span v-if="fieldErrors[field.key]" :id="describedBy(field.key)" role="alert" :class="uiFinanceFormError">{{ fieldErrors[field.key] }}</span>
      </label>
    </div>
    <p v-if="options.loading" role="status" class="finance-muted mt-3">正在加载选项…</p>
    <p v-if="options.error" role="alert" :class="uiFinanceFormError">{{ options.error }} <button :class="uiFinanceButton" @click="emit('retryOptions')">重试选项</button></p>
    <div class="transaction-selector-grid mt-5">
      <div v-for="field in selectorFields" :key="field.key" :class="uiFinanceField"><span>{{ field.label }}</span><OptionPicker :model-value="selectedDraft(field.key)" :label="field.label" :icon="field.icon" :options="optionsFor(field.key,selectedDraft(field.key))" searchable @update:model-value="selectDraft(field.key,$event)" /></div>
    </div>
    <details ref="moreConditions" class="mt-5"><summary class="finance-muted min-h-11 cursor-pointer py-3">更多条件</summary>
      <div ref="scopeField" tabindex="-1" role="group" aria-label="查询口径条件" :aria-invalid="!!filterError || undefined" :aria-describedby="filterError ? 'transaction-filter-error' : undefined">
        <SelectionControl :model-value="filterDraft.scope || 'ledger'" label="查询口径" :options="[{value:'ledger',label:'全部流水'},{value:'statistics',label:'消费统计'}]" @update:model-value="setScope" solid />
      </div>
      <div class="finance-form-grid mt-4">
        <label v-for="field in [{ key: 'min_amount', label: '最低金额' }, { key: 'max_amount', label: '最高金额' }] as const" :key="field.key" :class="uiFinanceField">
          {{ field.label }}<input :id="`transaction-filter-${field.key}`" v-model.number="filterDraft[field.key]" type="number" min="0" step="0.01" :aria-label="field.label" :class="uiFinanceInput" :aria-invalid="!!fieldErrors[field.key] || undefined" :aria-describedby="describedBy(field.key)" />
          <span v-if="fieldErrors[field.key]" :id="describedBy(field.key)" role="alert" :class="uiFinanceFormError">{{ fieldErrors[field.key] }}</span>
        </label>
      </div>
      <label v-if="filterDraft.scope !== 'statistics'" class="flex min-h-11 gap-2 items-center mt-3"><input v-model="filterDraft.include_system" type="checkbox" class="accent-[var(--ledger-action)]" />包含系统流水</label>
    </details>
    <p v-if="filterError" id="transaction-filter-error" role="alert" :class="uiFinanceFormError">{{ filterError }}</p>
    <template #footer><button :class="uiFinanceButton" @click="resetFilterDraft">重置</button><button :class="uiFinancePrimaryButton" @click="applyFilter">应用筛选</button></template>
  </AppDialog>
</template>

<style scoped>
.transaction-selector-grid { display:grid; gap:16px; grid-template-columns:repeat(2,minmax(0,1fr)); }
.transaction-selector-grid :deep(.finance-option-trigger) { width:100%; min-height:44px; }
.transaction-selector-grid :deep(.finance-option-panel) { position:relative; top:auto; left:auto; width:100%; margin-top:6px; box-shadow:none; }
@media(max-width:600px) { .transaction-selector-grid { grid-template-columns:minmax(0,1fr); } }
</style>
