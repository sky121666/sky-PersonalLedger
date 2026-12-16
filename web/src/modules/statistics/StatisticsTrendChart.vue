<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import dayjs from 'dayjs'
import { ChevronRight } from '@lucide/vue'
import type { TrendItem } from './api'
import { chartAxisLimit, chartBarPercent } from '@/utils/chartScale'
import { calendarTrend } from './chartDisplay'
import { statisticsDayDrilldown } from './dayDrilldown'
import { continuityName } from '@/design-system/continuity'
import ContinuityLink from '@/platform/router/ContinuityLink.vue'

const props = withDefaults(defineProps<{
  month: string
  items: TrendItem[]
  ready: boolean
  loading: boolean
  failed?: boolean
  series?: 'expense' | 'income' | 'both'
  categoryType?: 'income' | 'expense'
  compact?: boolean
}>(), { series: 'both', compact: false })
const currentMonthDisplay = computed(() => dayjs(props.month).format('YYYY年M月'))
const trendChart = ref<HTMLElement | null>(null)
const activeTrend = ref<TrendItem | null>(null)
const focusedDate = ref<string | null>(null)
const trendTooltipLeft = ref(0)
let trendAnchor: HTMLElement | null = null
let trendObserver: ResizeObserver | undefined
let trendResizeFrame: number | null = null
let trendPointer: number | null = null
const maxTrendAmount = computed(() => {
  if (props.items.length === 0) return 0
  return Math.max(...props.items.map(item => {
    if (props.series === 'expense') return item.expense
    if (props.series === 'income') return item.income
    return Math.max(item.expense, item.income)
  }))
})

const dailyTrend = computed(() => props.ready && props.items.length > 0
  ? calendarTrend(props.items, props.month, dayjs().format('YYYY-MM-DD')) : [])
const trendAxis = computed(() => chartAxisLimit(maxTrendAmount.value))

// Sparse months are shown as dated amounts so one or two entries stay legible
// instead of disappearing into a mostly empty calendar of bars.
const sparseDays = computed(() => [...props.items]
  .filter(item => props.series === 'income' ? item.income > 0
    : props.series === 'expense' ? item.expense > 0
      : item.income > 0 || item.expense > 0)
  .sort((first, second) => first.date.localeCompare(second.date)))
const topExpense = computed(() => sparseDays.value.reduce<{ date: string; expense: number }>(
  (top, item) => item.expense > top.expense ? { date: item.date, expense: item.expense } : top,
  { date: '', expense: 0 },
))
const showSparse = computed(() => props.ready && props.compact && sparseDays.value.length > 0 && sparseDays.value.length <= 2)
const showChart = computed(() => props.ready && props.items.length > 0 && !showSparse.value && (!props.compact || sparseDays.value.length > 0))
// The normal bar chart has no clickable day, so surface one compact peak link.
// Income mode has no expense to drill into and a zero peak is not a real row.
const showPeak = computed(() => showChart.value && props.series !== 'income' && topExpense.value.expense > 0)
const plotLabel = computed(() => `${currentMonthDisplay.value}每日已记${props.series === 'income' ? '收入' : props.series === 'expense' ? '支出' : '收支'}，同一金额刻度`)
const sparseList = ref<HTMLElement | null>(null)
const trendTicks = computed(() => [1, .75, .5, .25, 0].map(ratio => ratio * trendAxis.value))

function schedulePositionTrendDetails() {
  if (typeof requestAnimationFrame === 'undefined') { positionTrendDetails(); return }
  if (trendResizeFrame !== null) return
  trendResizeFrame = requestAnimationFrame(() => {
    trendResizeFrame = null
    positionTrendDetails()
  })
}
onMounted(() => {
  trendObserver = new ResizeObserver(() => schedulePositionTrendDetails())
  if (trendChart.value) trendObserver.observe(trendChart.value)
})
function formatMoney(value: number) {
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function getDayLabel(dateStr: string) {
  return dayjs(dateStr).format('D')
}
function formatAxis(value: number) {
  return value.toLocaleString('zh-CN', { notation: value >= 10000 ? 'compact' : 'standard', useGrouping: false, maximumFractionDigits: 2 })
}
function dayAria(item: TrendItem) {
  const parts = [dayjs(item.date).format('M月D日')]
  if (props.series !== 'expense') parts.push(`收入 ${formatMoney(item.income)}`)
  if (props.series !== 'income') parts.push(`支出 ${formatMoney(item.expense)}`)
  return parts.join('，')
}
function sparseKeyboard(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  sparseList.value?.querySelector<HTMLElement>('.statistics-sparse-link')?.focus({ preventScroll: true })
}
function focusTrendDetails(item: TrendItem, event: Event) {
  focusedDate.value = item.date
  showTrendDetails(item, event)
}

function showTrendDetails(item: TrendItem, event: Event) {
  if (!(event.currentTarget instanceof HTMLElement)) return
  trendAnchor = event.currentTarget
  activeTrend.value = item
  positionTrendDetails()
}

function positionTrendDetails() {
  if (!activeTrend.value || !trendChart.value || !trendAnchor) return
  const chart = trendChart.value.getBoundingClientRect()
  const day = trendAnchor.getBoundingClientRect()
  const tooltipWidth = Math.min(224, chart.width)
  trendTooltipLeft.value = Math.max(0, Math.min(
    day.x + day.width / 2 - chart.x - tooltipWidth / 2,
    chart.width - tooltipWidth
  ))
}
function inspectTrendAt(x: number) {
  const buttons = [...(trendChart.value?.querySelectorAll<HTMLElement>('[data-trend-day]') ?? [])]
  const nearest = buttons.reduce<{ element: HTMLElement; distance: number } | null>((best, element) => {
    const rect = element.getBoundingClientRect()
    const distance = Math.abs(rect.left + rect.width / 2 - x)
    return !best || distance < best.distance ? { element, distance } : best
  }, null)
  if (!nearest) return
  const item = dailyTrend.value.find(row => row.date === nearest.element.dataset.trendDay)
  if (item) { trendAnchor = nearest.element; activeTrend.value = item; positionTrendDetails() }
}
function trendPointerDown(event: PointerEvent) {
  if (event.pointerType === 'mouse') return
  trendPointer = event.pointerId
  trendChart.value?.setPointerCapture(event.pointerId)
  inspectTrendAt(event.clientX)
}
function trendPointerMove(event: PointerEvent) { if (event.pointerId === trendPointer) inspectTrendAt(event.clientX) }
function trendPointerEnd(event: PointerEvent) {
  if (event.pointerId !== trendPointer) return
  if (trendChart.value?.hasPointerCapture(event.pointerId)) trendChart.value.releasePointerCapture(event.pointerId)
  trendPointer = null
}
function trendKeyboard(event: KeyboardEvent, index: number) {
  if (event.key === 'Escape') { event.preventDefault(); activeTrend.value = null; return }
  if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
  event.preventDefault()
  const count = dailyTrend.value.length
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + count) % count
  trendChart.value?.querySelectorAll<HTMLElement>('[data-trend-day]')[next]?.focus({ preventScroll: true })
}
function hideTrendOnLeave(event: PointerEvent) { if (event.pointerType === 'mouse' && !trendChart.value?.contains(document.activeElement)) activeTrend.value = null }
function showDayLabel(index: number) { return index === 0 || index === dailyTrend.value.length - 1 || (index + 1) % Math.max(5, Math.ceil(dailyTrend.value.length / 5)) === 0 }
watch(trendChart, element => { trendObserver?.disconnect(); if (element) trendObserver?.observe(element) })
watch([() => props.month, () => props.series], () => { focusedDate.value = null; clearInspection() })
onBeforeUnmount(() => {
  if (trendResizeFrame !== null) cancelAnimationFrame(trendResizeFrame)
  trendResizeFrame = null
  trendObserver?.disconnect()
})
function clearInspection() { activeTrend.value = null }
defineExpose({ clearInspection })
</script>

<template>
  <p v-if="!showSparse && !showChart" role="status" class="statistics-trend-message">{{ loading ? '统计加载中…' : failed ? '收支趋势暂不可用，请重新加载统计。' : ready ? `${currentMonthDisplay}暂无已记${items.length && series !== 'both' ? (series === 'expense' ? '支出' : '收入') : '收支'}` : '统计尚未加载' }}</p>
  <ul v-else-if="showSparse" ref="sparseList" class="statistics-sparse" role="group" :aria-label="`${currentMonthDisplay}已记收支日期`" @keydown="sparseKeyboard">
    <li v-for="item in sparseDays" :key="item.date" class="statistics-sparse-row" :class="{ 'is-top': item.date === topExpense.date }">
      <span class="statistics-sparse-date">{{ dayjs(item.date).format('M月D日') }}</span>
      <span v-if="series !== 'income'" class="statistics-sparse-amount expense">支出 ¥{{ formatMoney(item.expense) }}</span>
      <span v-if="series !== 'expense'" class="statistics-sparse-amount income">收入 ¥{{ formatMoney(item.income) }}</span>
      <ContinuityLink v-if="series !== 'income' && item.date === topExpense.date && topExpense.expense > 0" :to="statisticsDayDrilldown(month, item.date, categoryType)"
        :continuity-name="continuityName('drilldown', item.date)" class="statistics-sparse-link"
        :data-drilldown-day="item.date" :aria-label="`查看${dayjs(item.date).format('M月D日')}支出明细`">
        支出最多 · 查看明细 <ChevronRight :size="15" aria-hidden="true" />
      </ContinuityLink>
    </li>
  </ul>
  <template v-else>
      <div class="statistics-trend" :class="{ 'is-single': series !== 'both' }">
        <div class="statistics-yaxis" aria-hidden="true"><span v-for="tick in trendTicks" :key="tick">{{ formatAxis(tick) }}</span></div>
        <div ref="trendChart" class="statistics-trend-plot" role="group" :aria-label="plotLabel" :style="{ gridTemplateColumns: `repeat(${dailyTrend.length},minmax(0,1fr))` }"
          @pointerdown="trendPointerDown" @pointermove="trendPointerMove" @pointerup="trendPointerEnd" @pointercancel="trendPointerEnd" @pointerleave="hideTrendOnLeave" @focusout="!trendChart?.contains($event.relatedTarget as Node) && (activeTrend = null)">
          <button v-for="(item, index) in dailyTrend" :key="item.date" type="button" :data-trend-day="item.date" :tabindex="focusedDate ? focusedDate === item.date ? 0 : -1 : index === dailyTrend.length - 1 ? 0 : -1"
            :aria-label="dayAria(item)" class="statistics-trend-day" :class="{ 'is-inspected': activeTrend?.date === item.date }"
            @pointerenter="$event.pointerType === 'mouse' && showTrendDetails(item, $event)" @focus="focusTrendDetails(item, $event)" @click="showTrendDetails(item, $event)" @keydown="trendKeyboard($event, index)">
            <i v-if="series !== 'income' && item.expense > 0" class="statistics-bar expense" :style="{ height: `${chartBarPercent(item.expense, trendAxis)}%` }"></i><i v-if="series !== 'expense' && item.income > 0" class="statistics-bar income" :style="{ height: `${chartBarPercent(item.income, trendAxis)}%` }"></i><span v-if="showDayLabel(index)" class="statistics-day-label">{{ getDayLabel(item.date) }}</span>
          </button>
          <div v-if="activeTrend" role="tooltip" class="statistics-tooltip" :style="{ left: `${trendTooltipLeft}px` }"><strong>{{ dayjs(activeTrend.date).format('M月D日') }}</strong><span v-if="series !== 'expense'" class="income">收入 ¥{{ formatMoney(activeTrend.income) }}</span><span v-if="series !== 'income'" class="expense">支出 ¥{{ formatMoney(activeTrend.expense) }}</span></div>
        </div>
      </div>
      <ContinuityLink v-if="showPeak" :to="statisticsDayDrilldown(month, topExpense.date, categoryType)"
        :continuity-name="continuityName('drilldown', topExpense.date)" class="statistics-peak-link"
        :data-drilldown-day="topExpense.date" :aria-label="`查看${dayjs(topExpense.date).format('M月D日')}支出明细`">
        支出峰值 {{ dayjs(topExpense.date).format('M月D日') }} · ¥{{ formatMoney(topExpense.expense) }} <ChevronRight :size="15" aria-hidden="true" />
      </ContinuityLink>
      <div v-if="series === 'both'" class="statistics-legend"><span><i class="statistics-dot income"></i>收入</span><span><i class="statistics-dot expense"></i>支出</span></div>
  </template>
</template>

<style scoped>
.income { color: var(--fp-green); }
.expense { color: var(--fp-red); }
.statistics-trend-message { padding: 18px 0; color: var(--fp-secondary); font-size: 13px; line-height: 1.7; text-align: center; }
.statistics-trend { display: grid; grid-template-columns: 56px minmax(0,1fr); gap: 8px; padding: 12px 0 28px; }
.statistics-yaxis { display: flex; flex-direction: column; justify-content: space-between; height: 210px; text-align: right; color: var(--fp-secondary); font-size: 11px; font-variant-numeric: tabular-nums; }
.statistics-trend-plot { position: relative; height: 210px; display: grid; align-items: end; gap: 3px; border-bottom: 1px solid var(--fp-line); touch-action: pan-y; background: linear-gradient(to bottom,transparent calc(25% - .5px),var(--fp-line) 25%,transparent calc(25% + .5px),transparent calc(50% - .5px),var(--fp-line) 50%,transparent calc(50% + .5px),transparent calc(75% - .5px),var(--fp-line) 75%,transparent calc(75% + .5px)); }
.statistics-trend-day { position: relative; display: flex; align-items: flex-end; justify-content: center; gap: 1px; height: 100%; min-width: 0; background: transparent; }
.statistics-trend-day:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: -2px; }
.statistics-trend-day.is-inspected { background: var(--fp-blue-soft); }
.statistics-bar { width: 43%; min-height: 0; max-width: 16px; border-radius: 3px 3px 1px 1px; }
.statistics-trend.is-single .statistics-bar { width: 62%; max-width: 22px; }
.statistics-bar.income,.statistics-dot.income { background: var(--fp-green-fill); }
.statistics-bar.expense,.statistics-dot.expense { background: var(--fp-red-fill); }
.statistics-day-label { position: absolute; top: calc(100% + 8px); left: 50%; transform: translateX(-50%); font-size: 10px; color: var(--fp-secondary); }
.statistics-dot { display: inline-block; width: 7px; height: 7px; border-radius: 2px; margin-right: 5px; vertical-align: middle; }
.statistics-legend { display: flex; justify-content: center; gap: 20px; color: var(--fp-secondary); font-size: 12px; }
.statistics-peak-link { display: flex; align-items: center; justify-content: center; gap: 4px; margin: 0 0 12px; color: var(--fp-blue); font-size: 12px; text-decoration: none; font-variant-numeric: tabular-nums; }
.statistics-peak-link:hover { text-decoration: underline; }
.statistics-peak-link:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; border-radius: 4px; }
.statistics-peak-link svg { flex: none; }
.statistics-tooltip { position: absolute; top: 8px; z-index: 3; width: min(224px,100%); border: 1px solid var(--fp-line); border-radius: 12px; color: var(--fp-ink); background: var(--ledger-surface-overlay); box-shadow: var(--ledger-shadow-overlay); padding: 10px; font-size: 12px; pointer-events: none; }
.statistics-tooltip > * { display: block; line-height: 1.65; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.statistics-tooltip strong { font-weight: 550; }
.statistics-sparse { list-style: none; margin: 0; padding: 6px 0; }
.statistics-sparse-row { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; min-height: 40px; padding: 8px 0; font-variant-numeric: tabular-nums; }
.statistics-sparse-row + .statistics-sparse-row { border-top: 1px solid var(--fp-line); }
.statistics-sparse-date { min-width: 66px; color: var(--fp-ink); font-size: 13px; font-weight: 550; }
.statistics-sparse-amount { flex: 1 1 auto; min-width: 0; font-size: 13px; overflow-wrap: anywhere; }
.statistics-sparse-link { display: inline-flex; align-items: center; gap: 3px; max-width: 100%; margin-left: auto; color: var(--fp-blue); font-size: 12px; text-decoration: none; white-space: nowrap; }
.statistics-sparse-link:hover { text-decoration: underline; }
.statistics-sparse-link:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; border-radius: 4px; }
.statistics-sparse-link svg { flex: none; }
@media (max-width:767px) {
  .statistics-sparse-row { gap: 6px 10px; }
  .statistics-sparse-date { min-width: 58px; }
  .statistics-sparse-link { margin-left: 0; width: 100%; }
  .statistics-trend { grid-template-columns: 48px minmax(0,1fr); gap: 4px; }
  .statistics-trend-plot,.statistics-yaxis { height: 180px; }
}
@media (max-width:360px) {
  .statistics-sparse-date { min-width: 52px; }
  .statistics-sparse-amount,.statistics-sparse-link { font-size: 11px; }
  .statistics-sparse-link { white-space: normal; }
}
</style>
