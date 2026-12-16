<script setup lang="ts">
import {
  uiWarningCard,
  uiFinanceCardHeading,
  uiFinanceHint,
  uiFinanceIconButton,
  uiCenteredMessage,
  uiFinanceCard
} from '@/design-system/uiClasses'
import { ref, computed, watch } from 'vue'
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Minus, PieChart } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import FinancePage from '@/design-system/components/FinancePage.vue'
import ContinuityLink from '@/platform/router/ContinuityLink.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import StatisticsTrendChart from '../StatisticsTrendChart.vue'
import { useStatisticsData, categoryGradient, useStatisticsReadingPosition, useSamePeriodComparison } from '@/modules/statistics'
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
const trendSeries = ref<'expense' | 'income' | 'both'>('expense')
const trendTitle = computed(() => trendSeries.value === 'income' ? '收入节奏' : trendSeries.value === 'both' ? '收支节奏' : '支出节奏')
const trendChart = ref<InstanceType<typeof StatisticsTrendChart> | null>(null)
const { overview, categoryStats, trendData, loading, dataQueryKey, loadFailed, loadData } =
  useStatisticsData(() => { trendChart.value?.clearInspection() }, selectedMonth, statsType)
useStatisticsReadingPosition(computed(() => `${selectedMonth.value}:${statsType.value}`), dataQueryKey, loading, loadFailed)
const { comparison } = useSamePeriodComparison(selectedMonth, trendData, computed(() => !!dataQueryKey.value))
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
const seriesOptions = [{ value: 'expense', label: '支出' }, { value: 'income', label: '收入' }, { value: 'both', label: '同看' }]
const categoryCents = computed(() => categoryStats.value.reduce((sum, item) => sum + Math.round(item.amount * 100), 0))
const categoryTotal = computed(() => categoryCents.value / 100)
const sectors = computed(() => {
  const total = categoryCents.value
  if (!Number.isSafeInteger(total) || total <= 0 || categoryStats.value.some(item => item.amount < 0)) return []
  let sum = 0
  return categoryStats.value.filter(item => Math.round(item.amount * 100) > 0).map(item => {
    const cents = Math.round(item.amount * 100)
    sum += cents
    const end = sum / total
    return { ...item, cents, start: (sum - cents) / total, end, percentage: cents / total * 100 }
  })
})
const selectedId = ref<string | undefined>()
const selectedIndex = computed(() => selectedId.value === undefined ? -1 : sectors.value.findIndex(item => item.category_id === selectedId.value))
const selected = computed(() => sectors.value[selectedIndex.value])
const inspected = computed(() => sectors.value.length === 1 ? sectors.value[0] : selected.value)
function sectorShare(percentage: number) {
  return percentage < 0.05 ? '<0.1%' : `${percentage.toFixed(1)}%`
}
// The API order can differ from the amount ranking. Compare the same cents used to draw the ring.
const leadingSector = computed(() => {
  let leader = sectors.value[0]
  if (!leader) return
  let tied = false
  for (const item of sectors.value) {
    if (item === leader) continue
    if (item.cents > leader.cents) {
      leader = item
      tied = false
    } else if (item.cents === leader.cents) tied = true
  }
  return { index: sectors.value.indexOf(leader), label: tied ? '并列最高' : '占比最高', name: leader.category_name || '未分类', share: sectorShare(leader.percentage) }
})
watch([selectedMonth, statsType, categoryStats], () => { selectedId.value = undefined })
function stepCategory(direction: number) {
  const size = sectors.value.length
  if (size < 2) return
  const index = selectedIndex.value < 0 ? (leadingSector.value?.index ?? 0) : selectedIndex.value
  selectedId.value = sectors.value[(index + direction + size) % size]?.category_id
}
function inspectRing(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const x = event.clientX - rect.left - rect.width / 2
  const y = event.clientY - rect.top - rect.height / 2
  const radius = Math.hypot(x, y)
  if (radius > rect.width / 2) return
  if (radius < rect.width / 2 - 28) { selectedId.value = undefined; return }
  const turn = (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1
  selectedId.value = sectors.value.find(item => turn < item.end)?.category_id
}
// Some older statistics rows have no saved color. Keep the key and the
// ring in sync, with a neutral tone reserved for uncategorized spending.
function categoryTone(id: string, color?: string) {
  const tone = classificationToneStyle('category', id, color)
  if (id && !color) tone['--classification-raw'] = tone['--classification-series']
  if (color) tone['--classification-raw'] = 'color-mix(in srgb, ' + color + ' 68%, var(--ledger-text))'
  return tone
}
const pieGradient = computed(() => categoryGradient(sectors.value.map(item => ({
  color: categoryTone(item.category_id, item.color)['--classification-raw'], percentage: item.percentage,
}))))
const themedPieGradient = computed(() => {
  if (!sectors.value.length) return 'none'
  let start = 0
  const layers: string[] = []
  // A single gradient with thousands of stops crashes Firefox. Bound each
  // native gradient; transparent layers retain every original angular interval.
  for (let offset = 0; offset < sectors.value.length; offset += 64) {
    const stops = start > 0 ? [`transparent 0% ${start}%`] : []
    for (const item of sectors.value.slice(offset, offset + 64)) {
      const end = item.end * 100
      const color = classificationToneStyle('category', item.category_id, item.color)['--classification-series']
      // Separators remain independent even when stable palette slots collide.
      const edge = end - Math.min(.25, Math.max(0, item.percentage) / 8)
      stops.push(`${color} ${start}% ${edge}%`, `var(--fp-solid) ${edge}% ${end}%`)
      start = end
    }
    if (offset + 64 < sectors.value.length) stops.push(`transparent ${start}% 100%`)
    layers.push(`conic-gradient(${stops.join(', ')})`)
  }
  return layers.join(', ')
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
  if (value === undefined || !Number.isFinite(value)) return '—'
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const largeSummary = computed(() => overview.value
  ? [overview.value.expense, overview.value.income, overview.value.balance].some(value => `¥${formatMoney(value)}`.length > 9)
  : false)


</script>

<template>
  <FinancePage title="统计分析" :context="currentMonthDisplay" :icon="PieChart" tone="cyan" :continuity-name="continuityName('page', 'statistics')">
    <template #actions><div class="statistics-period-controls"><button :class="uiFinanceIconButton" aria-label="上个月" @click="prevMonth"><ChevronLeft :size="17" /></button><button :class="uiFinanceIconButton" aria-label="下个月" :disabled="selectedMonth >= dayjs().format('YYYY-MM')" @click="nextMonth"><ChevronRight :size="17" /></button><SelectionControl model-value="month" label="统计范围" :options="statisticsOptions" @update:model-value="$event === 'year' && router.push('/report')" /></div></template>
    <div v-if="loadFailed || retrying" role="alert" :class="uiWarningCard">{{ retrying ? '正在重新加载统计…' : `${currentMonthDisplay}统计加载失败。` }}{{ dataQueryKey ? '显示该查询最近可用结果，部分数据尚未更新。' : '尚无该查询的可用数据。' }}<button type="button" data-statistics-retry class="finance-button is-subtle mt-2" :disabled="loading || retrying" :aria-busy="loading || retrying" @click="retryStatistics">{{ retrying ? '重新加载统计中…' : '重新加载统计' }}</button></div>
    <section ref="statisticsSummary" tabindex="-1" aria-label="月度统计结果" class="finance-card statistics-summary" :class="{ 'has-long-amount': largeSummary }" :aria-busy="loading">
      <div><p>所选月总支出</p><strong class="font-nums">¥{{ formatMoney(overview?.expense) }}</strong></div><div><p><i class="statistics-dot income"></i>收入</p><strong class="font-nums income">¥{{ formatMoney(overview?.income) }}</strong></div><div><p>结余</p><strong class="font-nums">¥{{ formatMoney(overview?.balance) }}</strong></div>
    </section>
    <section class="finance-card finance-card-padding statistics-chart-card">
      <div :class="uiFinanceCardHeading" class="statistics-trend-heading"><h2>{{ trendTitle }}</h2><SelectionControl :model-value="trendSeries" label="趋势系列" :options="seriesOptions" @update:model-value="trendSeries = $event as 'expense' | 'income' | 'both'" /></div>
      <div v-if="comparison && trendSeries !== 'income'" class="statistics-compare" role="status"><span>截至 {{ comparison.cutoffDay }} 日支出 ¥{{ formatMoney(comparison.currentExpense) }} · 上月同期 ¥{{ formatMoney(comparison.previousExpense) }}</span><span v-if="comparison.percent !== null" class="statistics-compare-delta" :class="comparison.percent > 0 ? 'is-up' : comparison.percent < 0 ? 'is-down' : 'is-flat'" :aria-label="comparison.percent > 0 ? `较上月同期增加${comparison.percent}%` : comparison.percent < 0 ? `较上月同期减少${Math.abs(comparison.percent)}%` : '较上月同期持平'"><ArrowUpRight v-if="comparison.percent > 0" :size="14" aria-hidden="true" /><ArrowDownRight v-else-if="comparison.percent < 0" :size="14" aria-hidden="true" /><Minus v-else :size="14" aria-hidden="true" />{{ Math.abs(comparison.percent) }}%</span></div>
      <StatisticsTrendChart ref="trendChart" :month="selectedMonth" :items="trendData" :series="trendSeries" :category-type="statsType" compact :ready="!!dataQueryKey" :loading="loading" :failed="loadFailed" />
    </section>
    <section :class="uiFinanceCard">
      <div :class="uiFinanceCardHeading"><div><h2>分类排行</h2><p :class="uiFinanceHint">共 ¥{{ dataQueryKey ? formatMoney(categoryTotal) : '—' }}</p></div><SelectionControl :model-value="statsType" label="分类类型" :options="categoryOptions" @update:model-value="statsType = $event as 'expense' | 'income'" /></div>
      <p v-if="!categoryStats.length" :class="uiCenteredMessage">{{ loading ? '统计加载中' : loadFailed ? '分类数据暂不可用' : dataQueryKey ? `${currentMonthDisplay}暂无${statsType === 'income' ? '收入' : '支出'}数据` : '统计尚未加载' }}</p>
      <div v-else class="category-layout">
        <details v-if="sectors.length" class="statistics-ring-details" @toggle="!($event.target as HTMLDetailsElement).open && (selectedId = undefined)"
          @keydown.left="($event.currentTarget as HTMLDetailsElement).open && stepCategory(-1)" @keydown.right="($event.currentTarget as HTMLDetailsElement).open && stepCategory(1)" @keydown.esc="selectedId = undefined">
          <summary>分类环形图</summary>
          <div class="statistics-ring" aria-hidden="true" @click="inspectRing"
            :style="{ '--statistics-pie-raw': pieGradient, '--statistics-pie-adapted': themedPieGradient }">
            <i v-if="selected" :style="{ transform: `rotate(${(selected.start + selected.end) / 2}turn)` }" />
            <div><span>{{ inspected ? sectorShare(inspected.percentage) : '总计' }}</span>
              <strong class="font-nums">¥{{ formatMoney(inspected?.amount ?? categoryTotal) }}</strong></div>
          </div>
          <div class="ring-controls">
            <button v-if="sectors.length > 1" type="button" aria-label="上一分类" @click="stepCategory(-1)"><ChevronLeft :size="18" /></button>
            <span role="status" aria-atomic="true">
              <template v-if="inspected">{{ inspected.category_name || '未分类' }} · {{ inspected.count }} 笔<span class="sr-only">，¥{{ formatMoney(inspected.amount) }}，占比 {{ sectorShare(inspected.percentage) }}</span></template>
              <template v-else-if="leadingSector"><small>{{ leadingSector.label }}</small>{{ leadingSector.name }} · {{ leadingSector.share }}<span class="sr-only">，总计 ¥{{ formatMoney(categoryTotal) }}</span></template>
            </span>
            <button v-if="sectors.length > 1" type="button" aria-label="下一分类" @click="stepCategory(1)"><ChevronRight :size="18" /></button>
          </div>
          <div v-if="inspected" class="ring-actions">
            <button v-if="sectors.length > 1" type="button" @click="selectedId = undefined">总计</button>
            <ContinuityLink :aria-label="`环形图，查看${inspected.category_name || '未分类'}${statsType === 'income' ? '收入' : '支出'}明细`"
              :to="transactionDrilldown({ source: 'statistics', month: selectedMonth, type: statsType, categoryId: inspected.category_id })">查看明细</ContinuityLink>
          </div>
        </details>
        <p v-else :class="uiFinanceHint">分类金额无法绘制占比</p>
        <div class="statistics-category-list">
          <ContinuityLink v-for="item in categoryStats" :key="item.category_id" :continuity-name="continuityName('drilldown', item.category_id)"
            class="statistics-category-row" :aria-current="selected && selected.category_id === item.category_id ? 'true' : undefined"
            :style="categoryTone(item.category_id, item.color)" :data-category-id="item.category_id"
            :aria-label="`查看${item.category_name || '未分类'}${statsType === 'income' ? '收入' : '支出'}明细`"
            :aria-description="`¥${formatMoney(item.amount)}，${item.count} 笔`"
            :to="transactionDrilldown({ source: 'statistics', month: selectedMonth, type: statsType, categoryId: item.category_id })">
            <span class="statistics-category-icon"><DynamicIcon :icon="getCategoryEmoji(item.category_name, item.icon)" :size="18" /></span>
            <span class="statistics-category-name">{{ item.category_name || '未分类' }}</span>
            <span class="statistics-category-track"><i :style="{ width: `${Number.isFinite(item.percentage) ? Math.max(0, Math.min(item.percentage,100)) : 0}%` }"></i></span>
            <strong class="font-nums">¥{{ formatMoney(item.amount) }}</strong><span class="statistics-category-count">{{ item.count }} 笔</span>
            <span class="statistics-category-share">{{ Number.isFinite(item.percentage) && item.percentage >= 0 && item.percentage <= 100 ? `${item.percentage.toFixed(1)}%` : '—' }}</span>
          </ContinuityLink>
        </div>
      </div>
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
.statistics-period-controls { display: flex; align-items: center; gap: 4px; }
.statistics-period-controls .finance-icon-button { background: transparent; border-color: transparent; color: var(--fp-ink); }
@media (hover: hover) { .statistics-period-controls .finance-icon-button:not(:disabled):hover { background: var(--fp-soft); } }
.statistics-trend-heading { flex-wrap: wrap; gap: 8px; }
.statistics-trend-heading :deep(.finance-selection) { flex: none; margin-left: auto; }
.statistics-trend-heading :deep(button) { white-space: nowrap; padding-inline: 12px; }
.statistics-compare > span { min-width: 0; overflow-wrap: anywhere; }
.statistics-compare { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 2px 0 10px; color: var(--fp-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
.statistics-compare-delta { display: inline-flex; align-items: center; gap: 2px; padding: 2px 8px; border-radius: 999px; background: var(--fp-soft); font-weight: 600; }
.statistics-compare-delta.is-up { color: var(--fp-red); }
.statistics-compare-delta.is-down { color: var(--fp-green); }
.statistics-compare-delta.is-flat { color: var(--fp-secondary); }
.statistics-dot.income { background: var(--fp-green-fill); }
.statistics-dot { display: inline-block; width: 7px; height: 7px; border-radius: 2px; margin-right: 5px; vertical-align: middle; }
.statistics-category-row { color: inherit; text-decoration: none; border-radius: 8px; display: grid; grid-template-columns: 30px minmax(70px,1fr) minmax(30px,1fr) minmax(100px,1.5fr) 46px 52px; gap: 10px; min-height: 54px; align-items: center; }
.statistics-category-count { text-align: right; font-size: 12px; color: var(--fp-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; }
.statistics-category-row:hover { background: var(--fp-soft); }
.statistics-category-row:focus-visible { outline: 2px solid var(--fp-blue); outline-offset: 2px; }
.statistics-category-row + .statistics-category-row { border-top: 1px solid var(--fp-line); }
.statistics-category-icon { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 10px; color: var(--fp-blue); background: var(--fp-soft); }
.statistics-category-name { font-size: 13px; overflow-wrap: anywhere; }
.statistics-category-row strong { min-width: 0; font-size: 13px; text-align: right; font-weight: 500; overflow-wrap: anywhere; }
.statistics-category-track { height: 5px; border-radius: 99px; overflow: hidden; background: var(--fp-line); }
.statistics-category-track i { display: block; height: 100%; border-radius: inherit; background: var(--classification-raw, var(--fp-blue-fill)); }
.statistics-category-share { text-align: right; font-size: 12px; color: var(--fp-secondary); }
.category-layout { container-type: inline-size; }
.statistics-category-row[aria-current] { background: var(--fp-soft); box-shadow: inset 3px 0 var(--fp-blue); }
.statistics-ring-details { color: var(--fp-secondary); font-size: 13px; }
.ring-controls, .ring-actions { display: flex; align-items: center; justify-content: center; gap: 8px; text-align: center; overflow-wrap: anywhere; color: var(--fp-ink); }
.ring-controls span { min-width: 0; }
.ring-controls small { display: block; margin-bottom: 2px; color: var(--fp-secondary); font-size: 12px; }
.ring-controls button, .ring-actions > * { min-width: 44px; min-height: 44px; display: grid; place-items: center; cursor: pointer; color: var(--fp-blue); }
.statistics-ring-details :focus-visible { outline: 2px solid var(--ledger-focus-ring); }
@container (min-width: 760px) {
  .statistics-ring-details[open] { float: left; width: 240px; margin-right: 24px; }
  .statistics-category-list { display: flow-root; }
}
.statistics-ring-details summary { width: fit-content; min-height: 44px; line-height: 44px; cursor: pointer; }
.statistics-ring-details summary:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; border-radius: 4px; }
.statistics-ring { position: relative; overflow: hidden; margin: 8px auto; width: min(100%, 204px); aspect-ratio: 1; border-radius: 50%; background: var(--statistics-pie-raw); cursor: pointer; }
.statistics-ring > i { position: absolute; inset: 0; }
.statistics-ring > i::before { content: ''; position: absolute; left: 50%; top: 14px; transform: translate(-50%,-50%); width: 12px; height: 12px; border-radius: 50%; background: var(--fp-ink); border: 3px solid var(--fp-solid); }
:global(:root[data-ledger-theme]:not([data-ledger-theme="classic"]) .statistics-ring) { background: var(--statistics-pie-adapted); }
:global(:root[data-ledger-theme]:not([data-ledger-theme="classic"]) .statistics-category-track i) { background: var(--classification-series); }
.statistics-ring > div { position: absolute; inset: 28px; border-radius: 50%; background: var(--fp-solid); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; }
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
  .statistics-category-row { grid-template-columns: 28px minmax(0,1fr) minmax(0,1.2fr); gap: 4px 8px; padding: 10px 0; }
  .statistics-category-track { grid-column: 2 / -1; grid-row: 2; }
  .statistics-category-row strong { grid-column: 3; grid-row: 1; }
  .statistics-category-count { grid-column: 2; grid-row: 3; text-align: left; }
  .statistics-category-share { grid-column: 3; grid-row: 3; }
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
