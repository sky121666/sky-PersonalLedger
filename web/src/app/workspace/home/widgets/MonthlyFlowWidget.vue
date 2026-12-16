<script setup lang="ts">
import { computed } from 'vue'
import { ArrowDownLeft, ArrowUpRight, ChevronRight, WalletMinimal } from '@lucide/vue'
import { transactionDrilldown } from '@/modules/transactions'
import ContinuityLink from '@/platform/router/ContinuityLink.vue'
import { uiWidgetMuted } from '@/design-system/uiClasses'
import WidgetFrame from '../WidgetFrame.vue'
import type { ResourceState, MonthlyFlowModel } from '../readModels'
const props = defineProps<{ state: ResourceState<MonthlyFlowModel>; size: 'small'|'medium'|'large'; month?: string; hiddenAmounts?: boolean }>()
const metrics = [
  { type: 'income', title: '收入', icon: ArrowDownLeft, field: 'displayIncome', sign: '+' },
  { type: 'expense', title: '支出', icon: ArrowUpRight, field: 'displayExpense', sign: '−' },
] as const
function metricAmount(data: MonthlyFlowModel, metric: typeof metrics[number]) {
  const text = data[metric.field]
  if (props.hiddenAmounts || text === '****') return '****'
  return data[metric.type] > 0 ? metric.sign + text : text
}
const saving = computed(() => {
  const data = props.state.data
  if (props.hiddenAmounts || !data || data.displayBalance === '****' || data.income <= 0 || data.expense < 0) return
  const income = Math.round(data.income * 100)
  const balance = Math.round(data.balance * 100)
  if (!Number.isSafeInteger(income) || !Number.isSafeInteger(balance) || income < 1 || income - Math.round(data.expense * 100) !== balance) return
  // A negative balance is already explicit. Avoid implying a negative pie slice.
  if (balance < 0) return
  const ratio = balance / income
  return {
    percent: Number((ratio * 100).toFixed(6)),
    label: ratio.toLocaleString('zh-CN', { style: 'percent', maximumFractionDigits: 1 }),
  }
})
const emit = defineEmits<{ (e: 'navigate'): void }>()
</script>
<template>
  <WidgetFrame title="本月收支" :size="size" class="home-widget-flow" interactive @activate="emit('navigate')">
    <template #icon><WalletMinimal :size="18" aria-hidden="true" /></template>
    <template v-if="state.data" #badge>{{ state.data.count }} 笔<ChevronRight :size="14" aria-hidden="true" /></template>
    <p v-if="state.phase === 'error'" class="widget-error">{{ state.error }}</p>
    <template v-else-if="state.data">
      <div class="balance-line">
        <p class="widget-hero"><span class="flow-label">结余</span> <strong>{{ hiddenAmounts ? '****' : state.data.displayBalance }}</strong></p>
        <span v-if="saving" class="saving-rate">
          <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
            <circle cx="18" cy="18" r="15" fill="none" stroke="var(--card-line)" stroke-width="4" />
            <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" stroke-width="4"
              pathLength="100" :stroke-dasharray="`${saving.percent} 100`" transform="rotate(-90 18 18)" />
          </svg>
          <span>结余率 <strong>{{ saving.label }}</strong></span>
        </span>
      </div>
      <div class="cash-pair">
        <div v-for="metric in metrics" :key="metric.type">
          <component :is="month && !hiddenAmounts ? ContinuityLink : 'div'"
            :to="month && !hiddenAmounts ? transactionDrilldown({ source: 'home', month, type: metric.type }) : undefined"
            class="cash-metric" :class="'flow-' + metric.type">
            <span><component :is="metric.icon" :size="16" aria-hidden="true" />{{ metric.title }}<ChevronRight v-if="month && !hiddenAmounts" :size="13" aria-hidden="true" /></span>
            <strong>{{ metricAmount(state.data, metric) }}</strong>
          </component>
        </div>
      </div>
    </template>
    <p v-else :class="uiWidgetMuted">尚未加载</p>
  </WidgetFrame>
</template>
<style scoped>
.home-widget-flow {
  --card-ink: var(--ledger-palette-white);
  --card-accent: var(--card-ink);
  --card-muted: color-mix(in srgb, var(--card-ink) 86%, transparent);
  --card-inset: color-mix(in srgb, var(--card-ink) 14%, transparent);
  --card-line: color-mix(in srgb, var(--card-ink) 22%, transparent);
  --card-surface: var(--ledger-flow-start);
  background: linear-gradient(116deg, var(--card-surface), var(--ledger-flow-end));
  border-color: transparent;
}
.home-widget-flow .widget-error { color:var(--card-ink); }
.balance-line { display:flex; align-items:center; flex-wrap:wrap; gap:6px 12px; justify-content:space-between; }
.balance-line .widget-hero { display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 8px; }
.widget-hero strong { font-size:clamp(26px,8.4cqi,36px); letter-spacing:-.025em; overflow-wrap:anywhere; }
.flow-label,.saving-rate { font-size:13px; font-weight:500; letter-spacing:0; color:var(--card-muted); }
.saving-rate { display:flex; align-items:center; gap:8px; font-size:12px; line-height:1.35; font-variant-numeric:tabular-nums; }
.saving-rate strong { display:block; color:var(--card-ink); font-size:16px; }
.saving-rate svg { color:var(--ledger-flow-highlight); }
@container ledger-card (max-width: 290px) {
  .saving-rate { gap:5px; }
  .saving-rate svg { width:30px; height:30px; }
}
.cash-pair { display:flex; flex-wrap:wrap; gap:8px 12px; padding-top:8px; border-top:1px solid var(--card-line); }
.cash-pair > div { flex:1 1 max-content; min-width:min(110px,100%); max-width:100%; }
.cash-metric { display:flex; flex-direction:column; align-items:flex-start; justify-content:center; min-height:44px; gap:3px; color:inherit; text-decoration:none; border-radius:8px; }
.cash-metric span { display:flex; gap:4px; align-items:center; font-size:12px; color:var(--card-muted); }
.cash-metric strong { max-width:100%; font-size:17px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.flow-income strong,.flow-income span > svg:first-child { color:var(--ledger-flow-income); }
.flow-expense strong,.flow-expense span > svg:first-child { color:var(--ledger-flow-expense); }
a.cash-metric:is(:active,:focus-visible) { background:var(--card-inset); }
a.cash-metric:focus-visible { outline:2px solid var(--card-ink); outline-offset:2px; }
@media (hover:hover) { a.cash-metric:hover { background:var(--card-inset); } }
</style>
