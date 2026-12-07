<script setup lang="ts">
import {
  uiFinanceMuted,
  uiFinanceInput,
  uiFinanceIconButton,
  uiAmberCard,
  uiCenteredMessage,
  uiFinanceCard,
  uiFinanceCardHeading,
  uiFinanceHint
} from '@/design-system/uiClasses'
import { ref, computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Download, BarChart3, TrendingUp, ReceiptText, CalendarDays, Award } from '@lucide/vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import { chartAxisLimit, chartBarPercent } from '@/utils/chartScale'
import { dataExportApi } from '@/modules/data-tools'
import { useReportData, type AssetTrendItem } from '@/modules/statistics'
import { toast } from '@/composables/useToast'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import { retryWithFocus } from '@/design-system/retryFocus'

const router = useRouter()

const exporting = ref(false)
const exportError = ref('')
const yearSelect = ref<HTMLSelectElement | null>(null)
const reportSummary = ref<HTMLElement | null>(null)
const assetHeading = ref<HTMLElement | null>(null)
const assetBars = ref<HTMLElement | null>(null)
const exportButton = ref<HTMLButtonElement | null>(null)
const yearsRetrying = ref(false)
const reportRetrying = ref(false)
const assetRetrying = ref(false)
const selectedYear = ref(new Date().getFullYear())
watch(selectedYear, () => { exportError.value = '' })
const {
  loading, loadFailed, yearsFailed, availableYears, report, assetTrendData, currentNetWorth, loadYears, loadReport,
  assetTrendReady, assetTrendLoading, assetTrendFailed, loadAssetTrend,
} = useReportData(selectedYear)
const activeAsset = ref<AssetTrendItem | null>(null)
const focusedAssetMonth = ref<string | null>(null)
const displayedNetWorth = computed(() => activeAsset.value?.net_worth ?? currentNetWorth.value)
const displayedNetWorthAmount = computed(() => displayedNetWorth.value === undefined ? undefined : Math.abs(displayedNetWorth.value))
const statisticsOptions = [{ value: 'month', label: '月度' }, { value: 'year', label: '年度' }]
// These counts control comparison visibility only; amounts and winners remain server-owned.
const expenseMonthCount = computed(() => report.value?.monthly_data.filter(month => month.expense > 0).length ?? 0)
const flowMonthCount = computed(() => report.value?.monthly_data.filter(month => month.income !== 0 || month.expense !== 0).length ?? 0)
const assetPeriod = computed(() => {
  const months = assetTrendData.value.map(item => item.month).sort()
  const first = months[0], last = months[months.length - 1]
  return first ? first === last ? first : `${first} 至 ${last}` : '最近 12 个月'
})
watch([assetTrendData, assetTrendLoading], () => { activeAsset.value = null })
watch(assetTrendData, items => {
  if (!items.some(item => item.month === focusedAssetMonth.value)) focusedAssetMonth.value = null
})

async function retryYears(event: Event) {
  if (yearsRetrying.value) return
  yearsRetrying.value = true
  await retryWithFocus(event, async () => {
    try { await loadYears() }
    finally { yearsRetrying.value = false }
  }, () => yearSelect.value)
}

async function retryReport(event: Event) {
  if (reportRetrying.value) return
  reportRetrying.value = true
  await retryWithFocus(event, async () => {
    try { await loadReport() }
    finally { reportRetrying.value = false }
  }, () => reportSummary.value ?? yearSelect.value)
}

async function retryAsset(event: Event) {
  if (assetRetrying.value) return
  assetRetrying.value = true
  await retryWithFocus(event, async () => {
    try { await loadAssetTrend() }
    finally { assetRetrying.value = false }
  }, () => assetHeading.value)
}

async function handleExportCSV() {
  if (exporting.value) return
  const year = selectedYear.value
  exporting.value = true
  exportError.value = ''
  try {
    await dataExportApi.downloadCSV({
      start_date: `${year}-01-01`,
      end_date: `${year}-12-31`
    })
    toast.success(`${year} 年 CSV 导出成功`)
  } catch {
    exportError.value = `${year} 年 CSV 导出失败，请重试。`
  } finally {
    exporting.value = false
  }
}

function inspectAsset(item: AssetTrendItem, event: PointerEvent) {
  if (event.pointerType === 'mouse' && !assetBars.value?.contains(document.activeElement)) activeAsset.value = item
}

function leaveAsset(event: PointerEvent) {
  if (event.pointerType === 'mouse' && !assetBars.value?.contains(document.activeElement)) activeAsset.value = null
}

// Keep full amounts in the chart details; abbreviate only the visual axis.
function axisLabel(value: number) {
  if (value >= 100000000) return `${(value / 100000000).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}亿`
  if (value >= 10000) return `${(value / 10000).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}万`
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

function formatMoney(value: number | undefined) {
  if (value === undefined) return '—'
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const maxMonthlyAmount = computed(() => {
  if (!report.value) return 1
  return Math.max(...report.value.monthly_data.map(m => Math.max(m.expense, m.income)), 1)
})

const maxNetWorth = computed(() => {
  if (assetTrendData.value.length === 0) return 0
  const nonZeroValues = assetTrendData.value.filter(item => Math.abs(item.net_worth) > 0.01)
  if (nonZeroValues.length === 0) return 0
  return Math.max(...nonZeroValues.map(item => Math.abs(item.net_worth)))
})

const assetAxis = computed(() => chartAxisLimit(maxNetWorth.value))
const monthlyAxis = computed(() => chartAxisLimit(maxMonthlyAmount.value))

function getNetWorthHeight(value: number) {
  if (Math.abs(value) < 0.01) return 0
  if (maxNetWorth.value === 0) return 0
  return chartBarPercent(Math.abs(value), assetAxis.value) / 2
}

function getMonthLabel(monthStr: string) {
  const month = parseInt(monthStr.split('-')[1])
  return month + '月'
}


function assetKeyboard(event: KeyboardEvent, index: number) {
  if (event.key === 'Escape') { activeAsset.value = null; return }
  if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
  event.preventDefault()
  const buttons = (event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>('button')
  if (!buttons?.length) return
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
    (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
  buttons[next]?.focus({ preventScroll: true })
}
</script>

<template>
  <FinancePage title="年度报告" :context="`${selectedYear} 年`" :icon="BarChart3" tone="cyan">
    <template #actions><SelectionControl model-value="year" label="统计范围" :options="statisticsOptions" @update:model-value="$event === 'month' && router.push('/statistics')" /></template>
    <div class="report-controls"><label :class="uiFinanceMuted">报告年份<select ref="yearSelect" v-model="selectedYear" :disabled="exporting" aria-label="报告年份" :class="uiFinanceInput"><option v-for="year in availableYears" :key="year" :value="year">{{ year }}年</option></select></label><button ref="exportButton" :class="uiFinanceIconButton" :aria-busy="exporting" aria-label="导出年度 CSV" :disabled="exporting" @click="handleExportCSV"><Download :size="18" /></button></div>
    <div v-if="exportError" role="alert" :class="uiAmberCard">{{ exportError }}<button class="finance-button is-subtle mt-2" :disabled="exporting" @click="retryWithFocus($event, handleExportCSV, () => exportButton)">重新导出</button></div>
    <p v-if="exporting" role="status" :class="uiFinanceHint">正在导出 {{ selectedYear }} 年 CSV…</p>
    <div v-if="yearsFailed || yearsRetrying" role="alert" :class="uiAmberCard">年份列表加载失败，当前年份仍可查询。<button class="finance-button is-subtle mt-2" :disabled="yearsRetrying" @click="retryYears">重新加载年份</button></div>
    <div v-if="loadFailed || reportRetrying" role="alert" :class="uiAmberCard">{{ selectedYear }} 年报告加载失败。{{ report ? '显示该年上次成功结果。' : '尚无可用结果。' }}<button class="finance-button is-subtle mt-2" :disabled="loading || reportRetrying" @click="retryReport">重新加载报告</button></div>
    <p v-if="loading" role="status" :class="report ? uiFinanceHint : uiCenteredMessage">{{ report ? '正在更新' : '正在加载' }} {{ selectedYear }} 年报告…{{ report ? '下方保留该年上次成功结果。' : '' }}</p>
    <p v-if="report?.transaction_count === 0 && !loading" role="status" class="report-empty">{{ report.year }} 年暂无交易记录，可切换年份查看。</p>
    <template v-if="report">
      <section ref="reportSummary" tabindex="-1" aria-label="年度收支概况" :aria-busy="loading" class="finance-card finance-card-padding report-summary"><p :class="uiFinanceMuted">{{ report.year }} 年已记结余</p><strong class="report-savings font-nums">{{ report.net_savings < 0 ? '−' : '' }}¥{{ formatMoney(Math.abs(report.net_savings)) }}</strong><span :class="uiFinanceMuted">全年范围 · 01-01 至 12-31</span><div class="report-summary-parts"><span>收入 <strong class="income font-nums">¥{{ formatMoney(report.total_income) }}</strong></span><span>支出 <strong class="expense font-nums">¥{{ formatMoney(report.total_expense) }}</strong></span></div></section>
    </template>
      <section :class="uiFinanceCard" aria-label="账户净值走势" :aria-busy="assetTrendLoading"><div :class="uiFinanceCardHeading" class="report-asset-heading"><div><h2 ref="assetHeading" tabindex="-1" data-report-asset-heading>账户净值走势 · 最近 12 个月</h2><p :class="uiFinanceHint">{{ assetPeriod }} · 不随报告年份变化</p><p :class="uiFinanceHint">仅账户余额，不含当前扩展净值</p></div><TrendingUp :size="18" :class="uiFinanceMuted" aria-hidden="true" /></div>
        <div v-if="assetTrendFailed || assetRetrying" role="alert" :class="uiAmberCard">账户净值走势加载失败。{{ assetTrendReady ? '显示上次成功读取的账户净值结果。' : '尚无可用结果。' }}<button class="finance-button is-subtle mt-2" :disabled="assetTrendLoading || assetRetrying" @click="retryAsset">重新加载净值走势</button></div>
        <p v-if="assetTrendLoading" role="status" :class="uiFinanceHint">{{ assetTrendReady ? '正在更新账户净值走势，下方保留上次成功结果。' : '正在加载账户净值走势…' }}</p>
        <p v-if="assetTrendReady && !assetTrendData.length" class="report-empty">最近 12 个月暂无账户余额记录</p>
        <div v-else-if="assetTrendData.length" class="report-signed-chart"><div class="report-signed-axis" aria-hidden="true"><span>{{ axisLabel(assetAxis) }}</span><span>0</span><span>−{{ axisLabel(assetAxis) }}</span></div><div ref="assetBars" class="report-signed-bars" @pointerleave="leaveAsset" @focusout="!assetBars?.contains($event.relatedTarget as Node) && (activeAsset = null)" role="group" aria-label="账户净值走势，正值向上，负值向下">
          <button v-for="(item,index) in assetTrendData" :key="item.month" class="report-signed-slot" type="button" :aria-pressed="activeAsset?.month === item.month" :class="{ 'is-inspected': activeAsset?.month === item.month }" :data-asset-month="item.month" :aria-label="`${item.month} 账户净值 ${formatMoney(item.net_worth)} 元`" :tabindex="focusedAssetMonth ? focusedAssetMonth === item.month ? 0 : -1 : index === assetTrendData.length - 1 ? 0 : -1" @focus="focusedAssetMonth = item.month; activeAsset = item" @click="activeAsset = item" @pointerenter="inspectAsset(item, $event)" @keydown="assetKeyboard($event,index)"><i v-if="item.net_worth !== 0" class="report-signed-bar" :class="item.net_worth < 0 ? 'is-negative' : 'is-positive'" :style="{ height: `${getNetWorthHeight(item.net_worth)}%`, [item.net_worth < 0 ? 'top' : 'bottom']: '50%' }"></i><span :class="{ 'is-major-label': index === 0 || index === assetTrendData.length - 1 || (index % 2 === 0 && index < assetTrendData.length - 2) }">{{ getMonthLabel(item.month) }}</span></button>
        </div></div>
        <div v-if="assetTrendReady" class="report-asset-value" role="status"><span :class="uiFinanceMuted">{{ activeAsset ? `${activeAsset.month} 账户净值` : '当前账户净值' }}</span><strong class="font-nums" :class="(displayedNetWorth ?? 0) < 0 ? 'expense' : ''">{{ (displayedNetWorth ?? 0) < 0 ? '−' : '' }}¥{{ formatMoney(displayedNetWorthAmount) }}</strong></div>
      </section>
    <template v-if="report">
      <section :class="uiFinanceCard"><div :class="uiFinanceCardHeading"><h2>月度收支</h2><span :class="uiFinanceMuted">单位：元</span></div><div v-for="month in report.monthly_data" :key="month.month" class="report-month-row"><span>{{ month.month }}</span><div><div class="report-month-series"><i class="income" :style="{ width: `${chartBarPercent(month.income,monthlyAxis)}%` }"></i><span>收入 ¥{{ formatMoney(month.income) }}</span></div><div class="report-month-series"><i class="expense" :style="{ width: `${chartBarPercent(month.expense,monthlyAxis)}%` }"></i><span>支出 ¥{{ formatMoney(month.expense) }}</span></div></div></div></section>
      <div class="report-category-grid"><section v-for="group in [{ title: '支出分类', items: report.top_expenses, income: false }, { title: '收入来源', items: report.top_incomes, income: true }]" :key="group.title" :class="uiFinanceCard"><div :class="uiFinanceCardHeading"><h2>{{ group.title }}</h2></div><p v-if="!group.items.length" class="finance-muted py-6 text-center">暂无数据</p><div v-for="cat in group.items.slice(0,5)" :key="cat.category_id" class="report-category-row"><span class="report-category-icon"><DynamicIcon :icon="cat.category_icon || 'wallet'" :size="18" /></span><span>{{ cat.category_name }}</span><strong class="font-nums">¥{{ formatMoney(cat.amount) }}</strong></div></section></div>
      <section class="finance-card finance-card-padding">
        <div class="report-metrics"><div><ReceiptText :size="17" aria-hidden="true" /><strong>{{ report.transaction_count }}</strong><span>笔交易</span></div><div><CalendarDays :size="17" aria-hidden="true" /><strong>{{ report.active_days }}</strong><span>记账天数</span></div><div><strong class="font-nums">¥{{ formatMoney(report.average_expense) }}</strong><span>全年摊月均支出</span></div><div><strong class="font-nums">¥{{ formatMoney(report.average_income) }}</strong><span>全年摊月均收入</span></div></div>
        <p :class="uiFinanceHint" class="mt-4">全年已记金额 ÷ 12；未记账或尚未到来的月份也计入分母。</p>
      </section>
      <section :class="uiFinanceCard">
        <div :class="uiFinanceCardHeading"><h2>年度摘要</h2><Award :size="18" :class="uiFinanceMuted" aria-hidden="true" /></div>
        <p v-if="flowMonthCount < 2" :class="uiFinanceHint" class="mb-4">{{ flowMonthCount === 1 ? '仅 1 个月有收支金额，暂不比较月份。' : '暂无可比较的月度收支。' }}</p>
        <div class="report-highlights">
          <template v-if="expenseMonthCount > 1"><div><strong>{{ report.max_expense_month || '—' }}</strong><span>支出最多月份</span></div><div><strong>{{ report.min_expense_month || '—' }}</strong><span>支出最少月份</span></div></template>
          <div v-if="flowMonthCount > 1"><strong>{{ report.best_savings_month || '—' }}</strong><span>结余最高月份</span></div>
          <div v-if="report.max_single_expense > 0"><strong class="font-nums">¥{{ formatMoney(report.max_single_expense) }}</strong><span>最大单笔支出</span></div>
        </div>
        <p v-if="flowMonthCount > 1" :class="uiFinanceHint" class="mt-4">支出比较仅含有支出月份；结余比较包含零收支月份。</p>
      </section>
    </template>
  </FinancePage>
</template>

<style scoped>
.report-controls { display: flex; justify-content: flex-end; align-items: flex-end; gap: 10px; }
.report-controls label { display: flex; align-items: center; gap: 8px; }
.report-controls select { width: 120px; }
.report-savings { display: block; margin: 8px 0 7px; font-size: 36px; font-weight: 600; letter-spacing: -.025em; overflow-wrap: anywhere; }
.report-summary-parts { display: flex; flex-wrap: wrap; gap: 12px 28px; margin-top: 20px; font-size: 13px; color: var(--fp-secondary); }
.report-summary-parts strong { font-weight: 550; margin-left: 6px; }
.report-summary-parts > span { min-width: 0; overflow-wrap: anywhere; }
.report-empty { padding: 18px 0; color: var(--fp-secondary); font-size: 13px; line-height: 1.7; text-align: center; }
.report-asset-heading > div { min-width: 0; }
.report-asset-heading > svg { flex: none; }
.income { color: var(--ledger-income); }
.expense { color: var(--ledger-expense); }
.report-signed-chart { display: grid; grid-template-columns: 72px minmax(0,1fr); gap: 8px; margin-top: 24px; padding-bottom: 28px; }
.report-signed-axis { display: flex; flex-direction: column; justify-content: space-between; text-align: right; height: 260px; color: var(--ledger-chart-axis); font-size: 11px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.report-signed-bars { height: 260px; position: relative; display: flex; gap: 10px; border-top: 1px solid var(--ledger-chart-grid); border-bottom: 1px solid var(--ledger-chart-grid); background: linear-gradient(to bottom,transparent calc(50% - .5px),var(--ledger-chart-grid) 50%,transparent calc(50% + .5px)); }
.report-signed-slot { position: relative; flex: 1; min-width: 0; height: 100%; background: none; }
.report-signed-slot:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: -2px; }
.report-signed-slot.is-inspected { background: var(--ledger-selection); }
.report-signed-slot { transition: background-color var(--ledger-motion-hover) var(--ledger-ease-standard); }
.report-signed-bar { position: absolute; left: 20%; width: 60%; max-width: 32px; border-radius: 4px; background: var(--ledger-series-1); pointer-events: none; }
.report-signed-bar.is-negative { background: var(--ledger-series-expense); }
.report-signed-slot > span { position: absolute; left: 50%; top: calc(100% + 8px); transform: translateX(-50%); color: var(--fp-secondary); font-size: 10px; white-space: nowrap; }
.report-asset-value { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding-top: 18px; margin-top: 18px; border-top: 1px solid var(--fp-line); }
.report-asset-value strong { font-size: 21px; font-weight: 600; min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.report-month-row { display: grid; grid-template-columns: 36px minmax(0,1fr); gap: 12px; align-items: center; padding: 12px 0; border-top: 1px solid var(--fp-line); font-size: 12px; }
.report-month-row > span { color: var(--fp-secondary); }
.report-month-row > div { min-width: 0; }
.report-month-series { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; min-height: 24px; }
.report-month-series i { display: block; height: 5px; border-radius: 3px; flex: none; max-width: 100%; }
.report-month-series i.income { background: var(--ledger-series-income); }
.report-month-series i.expense { background: var(--ledger-series-expense); }
.report-month-series span { font-size: 12px; color: var(--fp-secondary); overflow-wrap: anywhere; min-width: 0; }
.report-category-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
.report-category-row { display: flex; align-items: center; gap: 10px; min-height: 54px; border-top: 1px solid var(--fp-line); font-size: 13px; }
.report-category-row > span:nth-child(2) { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.report-category-row strong { font-weight: 500; min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.report-category-icon { width: 28px; height: 28px; flex: none; border-radius: 10px; background: var(--fp-soft); display: grid; place-items: center; color: var(--fp-blue); }
.report-metrics,.report-highlights { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 20px; }
.report-metrics > div,.report-highlights > div { min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.report-metrics svg { color: var(--fp-secondary); }
.report-metrics strong,.report-highlights strong { font-size: 18px; font-weight: 550; overflow-wrap: anywhere; }
.report-metrics span,.report-highlights span { flex: 1 0 100%; color: var(--fp-secondary); font-size: 12px; }
@media (max-width:767px) { .report-savings { font-size: 32px; } .report-signed-chart { grid-template-columns: 58px minmax(0,1fr); gap: 6px; } .report-signed-bars { gap: 3px; } .report-category-grid { grid-template-columns: 1fr; } .report-metrics,.report-highlights { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 20px 12px; } }
@media (max-width:480px) {
  .report-signed-chart { grid-template-columns: 42px minmax(0,1fr); }
  .report-signed-slot > span:not(.is-major-label) { display: none; }
  .report-category-row { display: grid; grid-template-columns: 28px minmax(0,1fr); padding: 12px 0; }
  .report-category-row strong { grid-column: 2; }
  .report-summary-parts { display: grid; gap: 10px; }
}
@media (prefers-reduced-motion: reduce) { .report-signed-slot { transition: none; } }
</style>
