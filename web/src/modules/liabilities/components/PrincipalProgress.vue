<script setup lang="ts">
import { computed } from 'vue'
import { TriangleAlert } from '@lucide/vue'
import type { DebtPlan } from '../debtApi'

const props = defineProps<{ plan: DebtPlan }>()
const progress = computed(() => {
  const p = props.plan
  if (p.status === 'cancelled') return null
  const values = [p.original_principal, p.opening_principal, p.principal_paid, p.principal_balance]
  if (!values.every(Number.isFinite)) return null
  const [original, opening, paid, remaining] = values.map(value => Math.round(value * 100))
  if (![original, opening, paid, remaining].every(Number.isSafeInteger)) return null
  if (paid > opening && opening >= 0) return { warning: '已付本金超过追踪起点，请核对付款记录' }
  if (opening > original || paid < 0 || remaining < 0 || paid + remaining !== opening) {
    return { warning: '本金构成不一致，请核对计划与付款记录' }
  }
  if (!opening) return null
  const percent = paid / opening * 100
  const label = percent > 0 && percent < 0.1 ? '<0.1%' : percent > 99.9 && remaining ? '>99.9%' : `${Number(percent.toFixed(1))}%`
  return { percent, label }
})
</script>
<template>
  <div v-if="progress" class="principal-progress">
    <p v-if="progress.warning" class="finance-notice is-warning" role="status"><TriangleAlert :size="15" aria-hidden="true" />{{ progress.warning }}</p>
    <template v-else>
      <div class="caption"><span>追踪以来已还本金</span><strong>{{ progress.label }}</strong></div>
      <div class="track" aria-hidden="true"><span :style="{ width: `${progress.percent}%` }" /></div>
    </template>
  </div>
</template>
<style scoped>
.principal-progress { margin-top:12px; font-size:12px; color:var(--ledger-text-secondary); }
.caption { display:flex; flex-wrap:wrap; justify-content:space-between; gap:4px 10px; }
strong { color:var(--ledger-text); font-variant-numeric:tabular-nums; }
.track { margin-top:6px; height:4px; border-radius:4px; overflow:hidden; background:var(--ledger-line); }
.track span { display:block; height:100%; background:var(--ledger-series-1); }
p { padding:8px; overflow-wrap:anywhere; }
svg { display:inline; margin-inline-end:6px; vertical-align:text-bottom; }
</style>
