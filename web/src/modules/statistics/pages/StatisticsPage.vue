<script setup lang="ts">
import {
  uiWarningCard,
  uiFinanceCardHeading,
  uiFinanceHint,
  uiFinanceIconButton,
  uiCenteredMessage,
  uiFinanceCard,
  uiFinanceMuted
} from '@/design-system/uiClasses'
import { ref, computed } from 'vue'
import { ChevronLeft, ChevronRight, PieChart } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import FinancePage from '@/design-system/components/FinancePage.vue'
import ContinuityLink from '@/platform/router/ContinuityLink.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import { useStatisticsData, categoryGradient, StatisticsTrendChart, useStatisticsReadingPosition } from '@/modules/statistics'
import { getCategoryEmoji, classificationToneStyle } from '@/modules/classification'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import { retryWithFocus } from '@/design-system/retryFocus'
import dayjs from 'dayjs'

import { useAnalysisMonth } from '@/composables/useAnalysisMonth'
import { transactionDrilldown } from '@/modules/transactions'
import { continuityName } from '@/design-system/continuity'

const router = useRouter()
const route = useRoute()
const selectedMonth = useAnalysisMonth()
const statsType = computed<'expense' | 'income'>({
  get: () => route.query.type === 'income' ? 'income' : 'expense',
  set: type => { void router.replace({ query: { ...route.query, type } }) },
})
const trendChart = ref<InstanceType<typeof StatisticsTrendChart> | null>(null)
const { overview, categoryStats, trendData, loading, dataQueryKey, loadFailed, loadData } =
  useStatisticsData(() => { trendChart.value?.clearInspection() }, selectedMonth, statsType)
useStatisticsReadingPosition(computed(() => `${selectedMonth.value}:${statsType.value}`), dataQueryKey, loading, loadFailed)
const retrying = ref(false)
const statisticsSummary = ref<HTMLElement | null>(null)
async function retryStatistics(event: Event) {
  if (loading.value || retrying.value) return
  const query = `${selectedMonth.value}:${statsType.value}`
  retrying.value = true
  await retryWithFocus(event, async () => {
    try { await loadData() }
    finally { retrying.value = false }
  }, () => query === `${selectedMonth.value}:${statsType.value}` ? statisticsSummary.value : null)
}

const currentMonthDisplay = computed(() => {
  return dayjs(selectedMonth.value).format('YYYY年M月')
})

const statisticsOptions = [{ value: 'month', label: '月度' }, { value: 'year', label: '年度' }]
const categoryOptions = [{ value: 'expense', label: '支出' }, { value: 'income', label: '收入' }]
const pieGradient = computed(() => categoryGradient(categoryStats.value))
const themedPieGradient = computed(() => {
  if (!categoryStats.value.length) return 'conic-gradient(var(--ledger-line) 0% 100%)'
  let start = 0
  const layers: string[] = []
  // A single gradient with thousands of stops crashes Firefox. Bound each
  // native gradient; transparent layers retain every original angular interval.
  for (let offset = 0; offset < categoryStats.value.length; offset += 64) {
    const stops = start > 0 ? [`transparent 0% ${start}%`] : []
    for (const item of categoryStats.value.slice(offset, offset + 64)) {
      const end = start + item.percentage
      const color = classificationToneStyle('category', item.category_id, item.color)['--classification-series']
      // Separators remain independent even when stable palette slots collide.
      const edge = end - Math.min(.25, Math.max(0, item.percentage) / 8)
      stops.push(`${color} ${start}% ${edge}%`, `var(--fp-solid) ${edge}% ${end}%`)
      start = end
    }
    if (offset + 64 < categoryStats.value.length) stops.push(`transparent ${start}% 100%`)
    layers.push(`conic-gradient(${stops.join(', ')})`)
  }
  return layers.join(', ')
})

const categoryTotal = computed(() => {
  return categoryStats.value.reduce((s, i) => s + i.amount, 0)
})

function prevMonth() {
  selectedMonth.value = dayjs(selectedMonth.value).subtract(1, 'month').format('YYYY-MM')
}

function nextMonth() {
  const next = dayjs(selectedMonth.value).add(1, 'month')
  if (next.isBefore(dayjs().add(1, 'month'), 'month')) {
    selectedMonth.value = next.format('YYYY-MM')
  }
}

function formatMoney(value: number | undefined) {
  if (value === undefined) return '—'
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const largeSummary = computed(() => overview.value
  ? [overview.value.expense, overview.value.income, overview.value.balance].some(value => `¥${formatMoney(value)}`.length > 9)
  : false)


</script>

<template>
  <FinancePage title="统计分析" :context="currentMonthDisplay" :icon="PieChart" tone="cyan" :continuity-name="continuityName('page', 'statistics')">
    <template #actions><SelectionControl model-value="month" label="统计范围" :options="statisticsOptions" @update:model-value="$event === 'year' && router.push('/report')" /></template>
    <div v-if="loadFailed || retrying" role="alert" :class="uiWarningCard">{{ retrying ? '正在重新加载统计…' : `${currentMonthDisplay}统计加载失败。` }}{{ dataQueryKey ? '显示该查询最近可用结果，部分数据尚未更新。' : '尚无该查询的可用数据。' }}<button type="button" data-statistics-retry class="finance-button is-subtle mt-2" :disabled="loading || retrying" :aria-busy="loading || retrying" @click="retryStatistics">{{ retrying ? '重新加载统计中…' : '重新加载统计' }}</button></div>
    <section ref="statisticsSummary" tabindex="-1" aria-label="月度统计结果" class="finance-card statistics-summary" :class="{ 'has-long-amount': largeSummary }" :aria-busy="loading">
      <div><p>所选月总支出</p><strong class="font-nums">¥{{ formatMoney(overview?.expense) }}</strong></div><div><p><i class="statistics-dot income"></i>收入</p><strong class="font-nums income">¥{{ formatMoney(overview?.income) }}</strong></div><div><p>结余</p><strong class="font-nums">¥{{ formatMoney(overview?.balance) }}</strong></div>
    </section>
    <section class="finance-card finance-card-padding statistics-chart-card">
      <div :class="uiFinanceCardHeading"><div><h2>收支趋势</h2><p :class="uiFinanceHint">{{ currentMonthDisplay }} · 单位：元</p></div><div class="statistics-period"><button :class="uiFinanceIconButton" aria-label="上个月" @click="prevMonth"><ChevronLeft :size="17" /></button><button :class="uiFinanceIconButton" aria-label="下个月" :disabled="selectedMonth >= dayjs().format('YYYY-MM')" @click="nextMonth"><ChevronRight :size="17" /></button></div></div>
      <StatisticsTrendChart ref="trendChart" :month="selectedMonth" :items="trendData" :ready="!!dataQueryKey" :loading="loading" :failed="loadFailed" />
    </section>
    <section :class="uiFinanceCard">
      <div :class="uiFinanceCardHeading"><div><h2>分类排行</h2><p :class="uiFinanceHint">共 ¥{{ dataQueryKey ? formatMoney(categoryTotal) : '—' }}</p></div><SelectionControl :model-value="statsType" label="分类类型" :options="categoryOptions" @update:model-value="statsType = $event as 'expense' | 'income'" /></div>
      <p v-if="!categoryStats.length" :class="uiCenteredMessage">{{ loading ? '统计加载中' : loadFailed ? '分类数据暂不可用' : dataQueryKey ? `${currentMonthDisplay}暂无${statsType === 'income' ? '收入' : '支出'}数据` : '统计尚未加载' }}</p>
      <div v-else class="statistics-category-list"><ContinuityLink v-for="item in categoryStats" :key="item.category_id" :continuity-name="continuityName('drilldown', item.category_id)" class="statistics-category-row" :style="classificationToneStyle('category', item.category_id, item.color)" :data-category-id="item.category_id" :aria-label="`查看${item.category_name}${statsType === 'income' ? '收入' : '支出'}明细`" :to="transactionDrilldown({ source: 'statistics', month: selectedMonth, type: statsType, categoryId: item.category_id })"><span class="statistics-category-icon"><DynamicIcon :icon="getCategoryEmoji(item.category_name, item.icon)" :size="18" /></span><span class="statistics-category-name">{{ item.category_name }}</span><span class="statistics-category-track"><i :style="{ width: `${Math.max(0, Math.min(item.percentage,100))}%` }"></i></span><strong class="font-nums">¥{{ formatMoney(item.amount) }}</strong><span class="statistics-category-share">{{ item.percentage.toFixed(1) }}%</span></ContinuityLink></div>
      <details v-if="categoryStats.length" class="statistics-ring-details"><summary>环形图</summary><div class="statistics-ring" role="img" :aria-label="`${statsType === 'income' ? '收入' : '支出'}分类占比，详细金额见上方列表`" :style="{ '--statistics-pie-raw': pieGradient, '--statistics-pie-adapted': themedPieGradient }"><div><span :class="uiFinanceMuted">总计</span><strong class="font-nums">¥{{ formatMoney(categoryTotal) }}</strong></div></div></details>
    </section>
  </FinancePage>
</template>

<style scoped>
.statistics-summary { display: grid; grid-template-columns: 1.2fr 1fr 1fr; padding: 22px; gap: 0; }
.statistics-summary > div { min-width: 0; padding: 0 18px; }
.statistics-summary > div:first-child { padding-left: 0; }
.statistics-summary > div + div { border-left: 1px solid var(--fp-line); }
.statistics-summary p { color: var(--fp-secondary); font-size: 12px; }
.statistics-summary strong { display: block; margin-top: 10px; font-size: 22px; font-weight: 600; letter-spacing: -.025em; overflow-wrap: anywhere; }
.statistics-summary:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; }
.statistics-summary > div:first-child strong { font-size: 28px; }
.income { color: var(--fp-green); }
.expense { color: var(--fp-red); }
.statistics-period { display: flex; gap: 2px; }
.statistics-period .finance-icon-button { background: var(--fp-soft); border-radius: 12px; }
.statistics-dot.income { background: var(--fp-green-fill); }
.statistics-dot { display: inline-block; width: 7px; height: 7px; border-radius: 2px; margin-right: 5px; vertical-align: middle; }
.statistics-category-row { color: inherit; text-decoration: none; border-radius: 8px; display: grid; grid-template-columns: 30px minmax(70px,1fr) minmax(30px,1fr) minmax(100px,1.5fr) 52px; gap: 10px; min-height: 54px; align-items: center; }
.statistics-category-row:hover { background: var(--fp-soft); }
.statistics-category-row:focus-visible { outline: 2px solid var(--fp-blue); outline-offset: 2px; }
.statistics-category-row + .statistics-category-row { border-top: 1px solid var(--fp-line); }
.statistics-category-icon { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 10px; color: var(--fp-blue); background: var(--fp-soft); }
.statistics-category-name { font-size: 13px; overflow-wrap: anywhere; }
.statistics-category-row strong { min-width: 0; font-size: 13px; text-align: right; font-weight: 500; overflow-wrap: anywhere; }
.statistics-category-track { height: 5px; border-radius: 99px; overflow: hidden; background: var(--fp-line); }
.statistics-category-track i { display: block; height: 100%; border-radius: inherit; background: var(--classification-raw, var(--fp-blue-fill)); }
.statistics-category-share { text-align: right; font-size: 12px; color: var(--fp-secondary); }
.statistics-ring-details { margin-top: 18px; color: var(--fp-secondary); font-size: 12px; }
.statistics-ring-details summary { width: fit-content; min-height: 32px; cursor: pointer; }
.statistics-ring-details summary:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; border-radius: 4px; }
.statistics-ring { position: relative; margin: 16px auto 0; width: 192px; height: 192px; border-radius: 50%; background: var(--statistics-pie-raw); }
:global(:root[data-ledger-theme]:not([data-ledger-theme="classic"]) .statistics-ring) { background: var(--statistics-pie-adapted); }
:global(:root[data-ledger-theme]:not([data-ledger-theme="classic"]) .statistics-category-track i) { background: var(--classification-series); }
.statistics-ring > div { position: absolute; inset: 20px; border-radius: 50%; background: var(--fp-solid); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; }
.statistics-ring strong { max-width: 100%; padding: 0 12px; text-align: center; overflow-wrap: anywhere; font-size: 18px; color: var(--fp-ink); }
@media (max-width:767px) {
  .statistics-summary { padding: 20px 14px; grid-template-columns: repeat(3,minmax(0,1fr)); }
  .statistics-summary > div { padding: 0 12px; }
  .statistics-summary > div:last-child { padding-right: 0; }
  .statistics-summary strong { font-size: 18px; }
  .statistics-summary > div:first-child strong { font-size: 22px; }
  .statistics-summary p { font-size: 11px; }
  .statistics-summary.has-long-amount { grid-template-columns: repeat(2,minmax(0,1fr)); row-gap: 18px; }
  .statistics-summary.has-long-amount > div:first-child { grid-column: 1 / -1; }
  .statistics-summary.has-long-amount > div:nth-child(2) { padding-left: 0; border-left: 0; }
  .statistics-summary.has-long-amount strong { white-space: normal; overflow-wrap: anywhere; }
  .statistics-category-row { grid-template-columns: 28px minmax(0,1fr) minmax(0,1.2fr); gap: 8px; padding: 10px 0; }
  .statistics-category-track { grid-column: 2 / -1; grid-row: 2; }
  .statistics-category-row strong { grid-column: 3; grid-row: 1; }
  .statistics-category-share { display: none; }
}
@media (max-width:360px) {
  .statistics-summary { grid-template-columns: repeat(2,minmax(0,1fr)); row-gap: 16px; }
  .statistics-summary > div:first-child { grid-column: 1 / -1; }
  .statistics-summary > div:nth-child(2) { padding-left: 0; border-left: 0; }
  .statistics-summary > div { padding: 0 9px; }
  .statistics-summary strong { font-size: 16px; }
  .statistics-summary > div:first-child strong { font-size: 18px; }
}
</style>
