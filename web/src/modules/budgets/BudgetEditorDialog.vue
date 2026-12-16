<script setup lang="ts">
import { computed, nextTick, useId } from 'vue'
import { ChevronDown } from '@lucide/vue'
import UForm from '@nuxt/ui/components/Form.vue'
import UFormField from '@nuxt/ui/components/FormField.vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { uiFinanceButton, uiFinanceField, uiFinancePrimaryButton } from '@/design-system/uiClasses'
import { useBudgetEditor, type BudgetEditorOptions } from './useBudgetEditor'

const props = defineProps<BudgetEditorOptions & {
  returnFocus: HTMLElement | null
  fallbackFocus: HTMLElement | null
}>()
const emit = defineEmits<{
  close: []
  saved: []
}>()
const {
  title, form, schema, saving, stopping, pendingRequest, conflicted, conflictReason, draftLocked, effectiveMonths,
  conflictDraft, latestBudget, latestLoaded, conflictError, reloading, scopeLocked, editorMetadata, reloadLatest, resumeEditing,
  availableCategories, expenseCategories, enabledMembers, submitForm
} = useBudgetEditor(props, () => emit('saved'))
const conflictMessage = computed(() => conflictReason.value === 'existing'
  ? '该范围已有预算。原输入保留在上方，加载最新版核对后才能继续编辑，不会自动提交。'
  : '预算规则已变更。原输入保留在上方，加载最新版核对后才能继续编辑，不会自动提交。')
const reviewedAllowance = computed(() => {
  const row = latestBudget.value
  if (!row || row.scope_basis === 'unknown') return '额度未记录'
  if (row.scope_basis === 'inactive' || row.is_active === false) return '已停用'
  if (row.amount == null) return '额度未记录'
  return row.scope_basis === 'current_settings_trial' ? `按当前设置试算 ¥${row.amount}，非该月额度记录` : `额度 ¥${row.amount}`
})
const validationId = useId()
const errorId = (name: string) => `${validationId}-error-${name}`
async function focusFirstError() {
  await nextTick()
  document.getElementById('budget-form')?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
}
</script>

<template>
  <AppDialog :title="title" :busy="saving" sheet :return-focus="returnFocus" :fallback-focus="fallbackFocus" @close="emit('close')">
    <UForm id="budget-form" v-slot="{ errors }" :state="form" :schema="schema" :transform="false" class="budget-form" novalidate @submit="submitForm" @error="focusFirstError">
      <UFormField v-if="target.mode === 'member'" name="memberId">
      <label :class="uiFinanceField">
        <span>选择成员</span>
        <span class="budget-select-wrap">
          <select id="budget-member" v-model="form.memberId" name="member_id" class="finance-input budget-select" :disabled="draftLocked || scopeLocked" :aria-invalid="errors.some(error => error.name === 'memberId') || undefined" :aria-describedby="errors.some(error => error.name === 'memberId') ? errorId('memberId') : undefined" required>
            <option v-if="target.budget?.member_id && !enabledMembers.some(member => member.id === target.budget?.member_id)" :value="target.budget.member_id">{{ target.budget.member_name || '原家庭成员' }}</option>
            <option v-for="member in enabledMembers" :key="member.id" :value="member.id">{{ member.name }}</option>
          </select>
          <ChevronDown :size="18" aria-hidden="true" />
        </span>
      </label>
      <template #error="{ error }"><span v-if="error" :id="errorId('memberId')" role="alert">{{ error }}</span></template>
      </UFormField>
      <UFormField v-if="target.mode === 'category' || target.mode === 'member'" name="categoryId">
      <label :class="uiFinanceField">
        <span>选择分类</span>
        <span class="budget-select-wrap">
          <select v-model="form.categoryId" name="category_id" class="finance-input budget-select" :disabled="draftLocked || scopeLocked" :aria-invalid="errors.some(error => error.name === 'categoryId') || undefined" :aria-describedby="errors.some(error => error.name === 'categoryId') ? errorId('categoryId') : undefined">
            <option v-if="target.mode === 'member'" value="">总预算</option>
            <option v-if="target.budget?.category_id && !expenseCategories.some(category => category.id === target.budget?.category_id)" :value="target.budget.category_id">{{ target.budget.category_name || '已归档分类' }}</option>
            <option v-for="cat in (target.mode === 'member' ? expenseCategories : availableCategories)" :key="cat.id" :value="cat.id">{{ cat.name }}</option>
          </select>
          <ChevronDown :size="18" aria-hidden="true" />
        </span>
      </label>
      <template #error="{ error }"><span v-if="error" :id="errorId('categoryId')" role="alert">{{ error }}</span></template>
      </UFormField>
      <UFormField name="effectiveMonth">
      <label :class="uiFinanceField">
        <span>生效月份</span>
        <span class="budget-select-wrap">
          <select v-model="form.effectiveMonth" name="effective_month" class="finance-input budget-select" :disabled="draftLocked || effectiveMonths.length === 0" :aria-invalid="errors.some(error => error.name === 'effectiveMonth') || undefined" :aria-describedby="errors.some(error => error.name === 'effectiveMonth') ? errorId('effectiveMonth') : undefined" required>
            <option v-for="effectiveMonth in effectiveMonths" :key="effectiveMonth" :value="effectiveMonth">{{ effectiveMonth }}（{{ effectiveMonth === editorMetadata?.current_month ? '本月生效' : effectiveMonth === editorMetadata?.next_month ? '下月生效' : '原选月份，需重新选择' }}）</option>
          </select>
          <ChevronDown :size="18" aria-hidden="true" />
        </span>
      </label>
      <template #error="{ error }"><span v-if="error" :id="errorId('effectiveMonth')" role="alert">{{ error }}</span></template>
      </UFormField>
      <p class="finance-hint">新规则从所选月起延续，直到下一次变更。不会补造旧月额度；已用金额仍随交易更正和消费统计口径变化。</p>
      <p v-if="stopping" class="finance-hint">从生效月起停用这项预算，保留之前记录的额度与交易。</p>
      <UFormField v-if="!stopping" name="amount">
      <label :class="uiFinanceField">
        <span>预算金额</span>
        <span class="budget-amount-wrap">
          <span aria-hidden="true">¥</span>
          <input v-model="form.amount" name="amount" :disabled="draftLocked" type="text" inputmode="decimal" placeholder="0" class="finance-input budget-amount-input" :aria-invalid="errors.some(error => error.name === 'amount') || undefined" :aria-describedby="errors.some(error => error.name === 'amount') ? errorId('amount') : undefined" required />
        </span>
      </label>
      <template #error="{ error }"><span v-if="error" :id="errorId('amount')" role="alert">{{ error }}</span></template>
      </UFormField>
      <UFormField v-if="!stopping" name="alertThreshold">
      <label :class="uiFinanceField">
        <span>提醒阈值（%）</span>
        <input v-model="form.alertThreshold" name="alert_threshold" :disabled="draftLocked" type="number" min="1" max="100" step="1" class="finance-input" :aria-invalid="errors.some(error => error.name === 'alertThreshold') || undefined" :aria-describedby="errors.some(error => error.name === 'alertThreshold') ? errorId('alertThreshold') : undefined" required />
      </label>
      <template #error="{ error }"><span v-if="error" :id="errorId('alertThreshold')" role="alert">{{ error }}</span></template>
      </UFormField>
      <p v-if="!editorMetadata || editorMetadata.contract_version !== 1" role="alert" class="finance-hint">当前服务尚不支持按生效月保存预算，请升级服务后重新加载。</p>
      <p v-if="pendingRequest && !saving" role="status" class="finance-hint">上次保存结果尚未确认。重试会发送原生效月、原金额和原版本；请先重试确认结果。</p>
      <section v-if="conflictDraft" class="finance-notice is-warning budget-conflict" aria-label="预算版本核对" :aria-busy="reloading">
        <p v-if="conflicted" role="alert">{{ conflictMessage }}</p>
        <p v-else>已按最新版本继续编辑。下方保留原输入供核对。</p>
        <p>原输入：{{ stopping ? '停用预算' : `¥${conflictDraft.amount} · 提醒 ${conflictDraft.alertThreshold}%` }} · {{ conflictDraft.effectiveMonth }} 起生效</p>
        <div v-if="latestLoaded && latestBudget" aria-label="最新预算规则">
          <p>最新规则版本 {{ latestBudget.latest_revision }}</p>
          <p>{{ conflictDraft.effectiveMonth }}：{{ reviewedAllowance }} · 提醒 {{ latestBudget.alert_threshold }}%</p>
          <p v-if="latestBudget.scope_basis === 'recorded' && latestBudget.effective_month">该月采用 {{ latestBudget.effective_month }} 起生效的额度</p>
        </div>
        <p v-if="conflictError" role="alert" class="finance-notice is-error p-2">{{ conflictError }}</p>
        <div v-if="conflicted" class="budget-conflict-actions">
          <button :aria-busy="reloading" type="button" :class="uiFinanceButton" :disabled="reloading || saving" @click="reloadLatest">{{ reloading ? '正在加载最新版…' : '重新加载最新版' }}</button>
          <button v-if="latestLoaded" type="button" :class="uiFinanceButton" :disabled="reloading || saving" @click="resumeEditing">已核对，继续编辑</button>
        </div>
      </section>
    </UForm>
    <template #footer>
      <button type="button" :class="uiFinanceButton" :disabled="saving" @click="emit('close')">取消</button>
      <button :aria-busy="saving" type="submit" form="budget-form" :class="uiFinancePrimaryButton" :disabled="saving || conflicted || (!pendingRequest && editorMetadata?.contract_version !== 1)">{{ saving ? '保存中…' : pendingRequest ? '重试原请求' : stopping ? '确认停用' : '保存' }}</button>
    </template>
  </AppDialog>
</template>

<style scoped>
.budget-form { display: flex; flex-direction: column; gap: 17px; }
.budget-select-wrap,.budget-amount-wrap { position: relative; display: flex; align-items: center; }
.budget-select-wrap svg { position: absolute; right: 13px; color: var(--ledger-text-secondary); pointer-events: none; }
.budget-select { appearance: none; padding-right: 40px; font-size: 14px; font-weight: 500; }
.budget-amount-wrap > span { position: absolute; left: 14px; z-index: 1; color: var(--ledger-text-secondary); font-size: 20px; font-weight: 550; pointer-events: none; }
.budget-amount-input { min-height: 58px; padding-left: 36px; font-size: 26px; font-weight: 600; font-variant-numeric: tabular-nums; }
.budget-conflict { display: grid; gap: 10px; padding: 14px; font-size: 13px; line-height: 1.7; }
.budget-conflict-actions { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
