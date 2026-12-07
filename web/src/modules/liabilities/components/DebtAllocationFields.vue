<script setup lang="ts">
import {
  uiSupportingCaption,
  uiMinWidthCaption
} from '@/design-system/uiClasses'
import { inputMoneyClass } from '@/design-system/formStyles'
import type { DebtPartInput } from '@/utils/debtAmounts'
import type { DebtPlan } from '../debtApi'
import { formatDebtMoney } from '@/utils/debtAmounts'
defineProps<{ modelValue: DebtPartInput[]; plans: DebtPlan[]; cashInterest?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: DebtPartInput[]] }>()
function update(rows: DebtPartInput[], index: number, field: 'principal' | 'booked_interest' | 'cash_interest', event: Event) {
  emit('update:modelValue', rows.map((row, i) => i === index ? { ...row, [field]: (event.target as HTMLInputElement).value } : row))
}
</script>

<template>
  <div class="space-y-3">
    <fieldset v-for="(row, index) in modelValue" :key="row.plan_id" :disabled="disabled"
      class="min-w-0 rounded-(--ledger-control-radius) border border-(--ledger-line) bg-(--ledger-surface-subtle) p-3.5">
      <legend class="max-w-full wrap-anywhere px-1 text-sm font-semibold text-(--ledger-text)">{{ plans.find(plan => plan.id === row.plan_id)?.name || '分期计划' }}</legend>
      <p class="wrap-anywhere" :class="uiSupportingCaption">
        待还本金 ¥{{ formatDebtMoney(plans.find(plan => plan.id === row.plan_id)?.principal_balance ?? 0) }}
        · 已入账利息 ¥{{ formatDebtMoney(plans.find(plan => plan.id === row.plan_id)?.interest_balance ?? 0) }}
      </p>
      <div class="grid min-w-0 grid-cols-1 gap-2" :class="cashInterest ? 'sm:grid-cols-3' : 'sm:grid-cols-2'">
        <label :class="uiMinWidthCaption">本金
          <input :value="row.principal" :aria-label="`${plans.find(plan => plan.id === row.plan_id)?.name} 本金`" inputmode="decimal" placeholder="0.00"
            :class="inputMoneyClass"
            @input="update(modelValue, index, 'principal', $event)">
        </label>
        <label :class="uiMinWidthCaption">已入账利息
          <input :value="row.booked_interest" :aria-label="`${plans.find(plan => plan.id === row.plan_id)?.name} 已入账利息`" inputmode="decimal" placeholder="0.00"
            :class="inputMoneyClass"
            @input="update(modelValue, index, 'booked_interest', $event)">
        </label>
        <label v-if="cashInterest" :class="uiMinWidthCaption">当次利息
          <input :value="row.cash_interest" :aria-label="`${plans.find(plan => plan.id === row.plan_id)?.name} 当次利息`" inputmode="decimal" placeholder="0.00"
            :class="inputMoneyClass"
            @input="update(modelValue, index, 'cash_interest', $event)">
        </label>
      </div>
    </fieldset>
  </div>
</template>
