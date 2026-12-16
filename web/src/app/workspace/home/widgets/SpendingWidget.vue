<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChartPie, ChevronDown, ChevronRight } from '@lucide/vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import { classificationToneStyle, getCategoryEmoji } from '@/modules/classification'
import { transactionDrilldown } from '@/modules/transactions'
import ContinuityLink from '@/platform/router/ContinuityLink.vue'
import WidgetFrame from '../WidgetFrame.vue'
import { formatMoney } from '../readModels'
import type { SpendingState, SpendingView } from '../spending'
import type { WidgetSize } from '../model'

const props = defineProps<{ state?: SpendingState; size: WidgetSize; hiddenAmounts?: boolean }>()
const emit = defineEmits<{ switch: [view: SpendingView]; navigate: [] }>()
const options = [{ label: '分类', value: 'categories' }, { label: '近 7 天', value: 'week' }]
const week = computed(() => props.state?.view === 'week')
const expanded = ref(false)
watch(() => [props.hiddenAmounts, props.state?.view, props.state?.month], () => {
  expanded.value = false
})
const remaining = computed(() => props.state?.remaining ?? [])
function total(items: number[]) {
  return formatMoney(items.reduce((sum, amount) => sum + Math.round(amount * 100), 0) / 100)
}
const range = computed(() => {
  const days = props.state?.days
  const start = days?.[0]?.date
  const end = days?.[days.length - 1]?.date
  if (!days || !start || !end) return
  return {
    amount: total(days.map(day => day.expense)),
    to: transactionDrilldown({ source: 'home', type: 'expense', month: end.slice(0, 7), range: { start, end } }),
  }
})
const peak = computed(() => props.state?.days.reduce((best, day) => day.expense > best ? day.expense : best, 0) ?? 0)
const peakDay = computed(() => props.state?.days.find(day => day.expense === peak.value))
const peakLabel = computed(() => peak.value.toLocaleString('zh-CN', peak.value < 10000
  ? { maximumFractionDigits: 2, useGrouping: false }
  : { notation: 'compact', maximumFractionDigits: 1 }))
</script>

<template>
  <WidgetFrame title="支出去向" :size="size" class="spending-card" interactive @activate="emit('navigate')">
    <template #icon><ChartPie :size="18" aria-hidden="true" /></template>
    <template v-if="!hiddenAmounts" #controls>
      <SelectionControl label="支出视图" :model-value="state?.view ?? 'categories'" :options="options" @update:model-value="emit('switch', $event === 'week' ? 'week' : 'categories')" />
    </template>
    <p v-if="hiddenAmounts" class="widget-muted">****</p>
    <template v-else>
      <p v-if="state?.phase === 'error'" class="widget-error" role="alert">支出加载失败</p>
      <p v-else-if="!state || state.phase === 'loading'" class="widget-muted" role="status">正在加载支出</p>
      <template v-else-if="week && peak">
        <ContinuityLink v-if="range" :to="range.to" class="week-total">
          近 7 天合计 <strong>¥{{ range.amount }}</strong><ChevronRight :size="15" aria-hidden="true" />
        </ContinuityLink>
        <div class="week" aria-label="近 7 天支出">
        <ContinuityLink v-for="day in state.days" :key="day.date"
          :to="transactionDrilldown({ source: 'home', month: day.date.slice(0, 7), day: day.date })"
          :aria-label="`${day.date} 支出 ${formatMoney(day.expense)} 元`" :title="`${day.date} · ¥${formatMoney(day.expense)}`">
          <span v-if="day === peakDay" class="peak">{{ peakLabel }}</span>
          <span class="column"><i :style="{ height: day.height + '%' }" :class="{ highest: day.expense === peak }" /></span>
          <span>{{ Number(day.date.slice(-2)) }}日</span>
        </ContinuityLink>
        </div>
      </template>
      <div v-else-if="!week && state.categories.length" class="breakdown">
        <ContinuityLink v-for="item in expanded ? [...state.categories, ...remaining] : state.categories" :key="item.category_id || ''" class="expense-row"
          :to="transactionDrilldown({ source: 'home', month: state.month, categoryId: item.category_id || '' })"
          :style="classificationToneStyle('category', item.category_id || 'uncategorized', item.color)">
          <span class="symbol classification-tone"><DynamicIcon :icon="getCategoryEmoji(item.category_name, item.icon)" :size="18" /></span>
          <span class="name">{{ item.category_name || '未分类' }}<span class="track"><i class="classification-tone" :style="{ width: Math.min(100, Math.max(0, item.percentage)) + '%' }" /></span></span>
          <span class="share">{{ Number(item.percentage.toFixed(1)) }}%</span>
          <strong>{{ formatMoney(item.amount) }}</strong>
        </ContinuityLink>
        <button v-if="remaining.length" type="button" class="remainder" :aria-expanded="expanded" @click="expanded = !expanded">
          <ChevronDown :size="16" aria-hidden="true" />
          {{ expanded ? '收起' : `其余 ${remaining.length} 类` }}
          <strong v-if="!expanded">¥{{ total(remaining.map(item => item.amount)) }}</strong>
        </button>
      </div>
      <p v-else class="widget-muted">{{ week ? '近 7 天暂无支出' : '本月暂无支出' }}</p>
    </template>
  </WidgetFrame>
</template>
<style scoped>
.spending-card :deep(.home-widget-body) { justify-content:flex-start; }
.spending-card :deep(.widget-link) { margin-block:0; }
.spending-card :deep(.finance-selection) { margin-left:auto; padding:0; border:0; background:transparent; gap:0; }
.spending-card :deep(.finance-selection > button) { font-size:12px; min-height:44px; padding-inline:12px; }
.spending-card :deep(.finance-selection-marker) { background:transparent; }
.spending-card :deep(.finance-selection-marker::before) { content:''; position:absolute; inset:6px 0; border-radius:10px; background:var(--ledger-selection); }
.week-total,.remainder { display:flex; align-items:center; gap:6px; min-height:44px; width:100%; font-size:13px; color:var(--card-accent); text-decoration:none; border-radius:var(--ledger-control-radius); }
.week-total strong,.remainder strong { margin-left:auto; font-size:15px; font-variant-numeric:tabular-nums; color:var(--card-ink); }
.remainder { border:0; background:transparent; cursor:pointer; padding:0; }
.remainder svg { margin-inline:9px; }
.remainder[aria-expanded=true] svg { transform:rotate(180deg); }
:is(.week-total,.remainder):focus-visible { outline:2px solid var(--ledger-focus-ring); }
@media (hover:hover) { :is(.week-total,.remainder):hover { background:var(--ledger-soft); } }
.expense-row,.week a { min-height:44px; color:inherit; text-decoration:none; border-radius:var(--ledger-control-radius); }
.breakdown { display:grid; grid-template-columns:34px minmax(54px,1fr) max-content minmax(72px, max-content); column-gap:10px; }
.expense-row { display:grid; grid-column:1/-1; grid-template-columns:subgrid; align-items:center; padding:5px 0; font-size:14px; }
.share { text-align:right; }
.remainder { grid-column:1/-1; }
@media (hover:hover) and (pointer:fine) {
  .expense-row:hover,.week a:hover { background:var(--ledger-soft); }
}
.expense-row:active,.week a:active { background:var(--ledger-soft); }
.expense-row:focus-visible,.week a:focus-visible { outline:2px solid var(--ledger-focus-ring); }
.symbol { display:grid; place-items:center; width:34px; height:34px; border-radius:10px; }
.name { min-width:0; overflow-wrap:anywhere; }
.track { display:block; height:5px; margin-top:5px; border-radius:4px; background:var(--ledger-soft); }
.track i { display:block; border-radius:inherit; height:100%; background:var(--classification-display); }
.expense-row strong { min-width:0; overflow-wrap:anywhere; text-align:right; font-weight:600; font-variant-numeric:tabular-nums; }
.share,.week { color:var(--card-muted); font-size:12px; font-variant-numeric:tabular-nums; }
.week { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:1px; }
.week a { display:flex; flex-direction:column; justify-content:flex-end; align-items:center; gap:5px; padding:3px 0; }
.peak { color:var(--card-ink); font-size:11px; white-space:nowrap; }
.week a:first-child .peak { align-self:flex-start; }
.week a:last-child .peak { align-self:flex-end; }
.column { width:52%; height:110px; display:flex; align-items:flex-end; }
.column i { width:100%; background:color-mix(in srgb,var(--card-accent) 55%,var(--card-surface)); border-radius:4px 4px 1px 1px; }
.column i.highest { background:var(--card-accent); }
@container ledger-card (max-width:340px) {
  .spending-card :deep(.home-widget-header) { gap:4px; }
  .spending-card :deep(.finance-selection > button) { padding-inline:8px; }
  .breakdown { column-gap:8px; grid-template-columns:34px minmax(42px,1fr) max-content minmax(60px,max-content); }
}
</style>
