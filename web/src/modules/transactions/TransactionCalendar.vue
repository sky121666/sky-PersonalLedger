<script setup lang="ts">
import {
  uiRowGap3
} from '@/design-system/uiClasses'
import { ref, shallowRef, computed, watch, nextTick } from 'vue'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { statisticsQueries, type TrendItem, type TrendResponse } from '@/modules/statistics'

import { useQuery } from '@tanstack/vue-query'
import { useQueryIdentity } from '@/platform/query'

dayjs.locale('zh-cn')

const props = defineProps<{
  hideAmounts?: boolean
  initialDate?: string // YYYY-MM
  preview?: boolean
}>()

const emit = defineEmits<{
  (e: 'select', date: string): void
  (e: 'month-change', month: string): void
}>()

const currentDate = ref(dayjs(props.initialDate || undefined))
const identity = useQueryIdentity()
const month = computed(() => currentDate.value.format('YYYY-MM'))
const owner = computed(() => JSON.stringify(identity.value))
const calendarSnapshot = shallowRef<{ month: string; owner: string; items: TrendItem[] }>()
watch([month, owner, () => props.preview], () => {
  calendarSnapshot.value = undefined
}, { flush: 'sync' })
const calendarOptions = computed(() => {
  const requestedMonth = month.value
  const requestedOwner = owner.value
  return {
    ...statisticsQueries.trend(identity.value, requestedMonth),
    enabled: !props.preview && identity.value.userId !== null,
    staleTime: 0,
    select: (result: TrendResponse) => ({ month: requestedMonth, owner: requestedOwner, items: result.items }),
  }
})
const query = useQuery(calendarOptions)
watch([query.data, query.isFetching, query.isSuccess], ([data, fetching, success]) => {
  if (!props.preview && success && !fetching && data?.month === month.value && data.owner === owner.value) {
    calendarSnapshot.value = data
  }
}, { immediate: true })
const calendarData = computed(() => calendarSnapshot.value?.month === month.value && calendarSnapshot.value.owner === owner.value
  ? calendarSnapshot.value : undefined)
const trendData = computed(() => props.preview ? [
  { date: `${month.value}-20`, income: 8000, expense: 36, balance: 7964 },
  { date: `${month.value}-18`, income: 0, expense: 128, balance: -128 },
] : identity.value.userId === null || calendarData.value?.month !== month.value ? [] : calendarData.value?.items || [])
const loading = computed(() => !props.preview && query.isFetching.value)
const loadFailed = computed(() => !props.preview && (identity.value.userId === null || query.isError.value))
const loadedMonth = computed(() => props.preview ? month.value : identity.value.userId === null || calendarData.value?.month !== month.value ? '' : calendarData.value?.month || '')
const selectedDate = ref(dayjs().format('YYYY-MM-DD'))
const focusedDate = ref(selectedDate.value)
const dayGrid = ref<HTMLElement | null>(null)

const weekDays = ['日', '一', '二', '三', '四', '五', '六']

const calendarDays = computed(() => {
  const startOfMonth = currentDate.value.startOf('month')
  const endOfMonth = currentDate.value.endOf('month')
  const startDayOfWeek = startOfMonth.day()
  
  const days = []
  
  // Previous month days
  for (let i = startDayOfWeek; i > 0; i--) {
    const d = startOfMonth.subtract(i, 'day')
    const dateStr = d.format('YYYY-MM-DD')
    days.push({
      date: d,
      dateStr,
      isCurrentMonth: false,
      isToday: d.isSame(dayjs(), 'day'),
      isSelected: dateStr === selectedDate.value,
      data: getDayData(dateStr)
    })
  }
  
  // Current month days
  for (let i = 0; i < endOfMonth.date(); i++) {
    const d = startOfMonth.add(i, 'day')
    const dateStr = d.format('YYYY-MM-DD')
    days.push({
      date: d,
      dateStr,
      isCurrentMonth: true,
      isToday: d.isSame(dayjs(), 'day'),
      isSelected: dateStr === selectedDate.value,
      data: getDayData(dateStr)
    })
  }
  
  // Next month days to fill grid (42 cells for 6 rows)
  const remaining = 42 - days.length
  for (let i = 1; i <= remaining; i++) {
    const d = endOfMonth.add(i, 'day')
    const dateStr = d.format('YYYY-MM-DD')
    days.push({
      date: d,
      dateStr,
      isCurrentMonth: false,
      isToday: d.isSame(dayjs(), 'day'),
      isSelected: dateStr === selectedDate.value,
      data: getDayData(dateStr)
    })
  }
  
  return days
})

function getDayData(dateStr: string) {
  return trendData.value.find(item => item.date === dateStr)
}

async function loadData(): Promise<'success' | 'failed' | 'stale'> {
  if (props.preview) return 'success'
  if (identity.value.userId === null) return 'failed'
  const requestedMonth = month.value
  const requestedOwner = owner.value
  const result = await query.refetch({ cancelRefetch: false })
  if (month.value !== requestedMonth || owner.value !== requestedOwner) return 'stale'
  return result.isError ? 'failed' : 'success'
}

function prevMonth() {
  currentDate.value = currentDate.value.subtract(1, 'month')
  emit('month-change', currentDate.value.format('YYYY-MM'))
}

function nextMonth() {
  currentDate.value = currentDate.value.add(1, 'month')
  emit('month-change', currentDate.value.format('YYYY-MM'))
}

function previousMonthLabel() {
  return `上个月，${currentDate.value.subtract(1, 'month').format('YYYY年M月')}`
}

function nextMonthLabel() {
  return `下个月，${currentDate.value.add(1, 'month').format('YYYY年M月')}`
}

function selectDate(date: dayjs.Dayjs) {
  selectedDate.value = date.format('YYYY-MM-DD')
  focusedDate.value = selectedDate.value
  emit('select', selectedDate.value)
  
  // Auto switch month if clicked on prev/next month day
  if (!date.isSame(currentDate.value, 'month')) {
    currentDate.value = date
    emit('month-change', currentDate.value.format('YYYY-MM'))
    void nextTick(focusDay)
  }
}

function focusDay() {
  dayGrid.value?.querySelector<HTMLButtonElement>(`[data-date="${focusedDate.value}"]`)?.focus()
}

async function handleDayKeydown(event: KeyboardEvent, date: dayjs.Dayjs) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  let target: dayjs.Dayjs
  switch (event.key) {
    case 'ArrowLeft': target = date.subtract(1, 'day'); break
    case 'ArrowRight': target = date.add(1, 'day'); break
    case 'ArrowUp': target = date.subtract(7, 'day'); break
    case 'ArrowDown': target = date.add(7, 'day'); break
    case 'Home': target = date.subtract(date.day(), 'day'); break
    case 'End': target = date.add(6 - date.day(), 'day'); break
    case 'PageUp': target = date.subtract(1, 'month'); break
    case 'PageDown': target = date.add(1, 'month'); break
    default: return
  }
  event.preventDefault()
  focusedDate.value = target.format('YYYY-MM-DD')
  if (!target.isSame(currentDate.value, 'month')) {
    currentDate.value = target
    emit('month-change', target.format('YYYY-MM'))
  }
  await nextTick()
  focusDay()
}

function dayLabel(date: dayjs.Dayjs) {
  const label = date.format('YYYY年M月D日 dddd')
  if (!date.isSame(currentDate.value, 'month')) return `${label}，非当前月份`
  if (props.hideAmounts) return `${label}，金额已隐藏`
  if (loading.value) return `${label}，金额加载中`
  if (loadedMonth.value !== currentDate.value.format('YYYY-MM')) return `${label}，金额暂不可用`
  const data = getDayData(date.format('YYYY-MM-DD'))
  const amount = (value: number) => value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${label}，收入 ${amount(data?.income ?? 0)} 元，支出 ${amount(data?.expense ?? 0)} 元${loadFailed.value ? '，上次加载结果' : ''}`
}

function formatMoney(val: number) {
  if (val >= 10000) {
    return (val / 10000).toFixed(1) + 'w'
  }
  if (val >= 1000) {
    return (val / 1000).toFixed(1) + 'k'
  }
  return val.toFixed(0)
}

watch(month, () => {
  if (!dayjs(focusedDate.value).isSame(currentDate.value, 'month')) {
    focusedDate.value = currentDate.value.startOf('month').format('YYYY-MM-DD')
  }
}, { immediate: true, flush: 'sync' })

defineExpose({
  loadData
})
</script>

<template>
  <div class="finance-card p-5">
    <!-- Header -->
    <div class="flex items-center justify-between mb-5">
      <div :class="uiRowGap3">
        <h2 class="calendar-heading" aria-live="polite" aria-atomic="true">{{ currentDate.format('YYYY年M月') }}</h2>
      </div>
      <div class="calendar-nav">
        <button
          type="button"
          class="calendar-nav-button"
          :aria-label="previousMonthLabel()"
          :title="previousMonthLabel()"
          @click="prevMonth"
        >
          <ChevronLeft :size="20" />
        </button>
        <button
          type="button"
          class="calendar-nav-button"
          :aria-label="nextMonthLabel()"
          :title="nextMonthLabel()"
          @click="nextMonth"
        >
          <ChevronRight :size="20" />
        </button>
      </div>
    </div>

    <div v-if="loadFailed" role="alert" class="finance-notice is-warning mb-3 p-3 text-sm">
      {{ currentDate.format('YYYY年M月') }}金额加载失败，{{ loadedMonth === currentDate.format('YYYY-MM') ? '显示上次结果。' : '尚无可用结果。' }}
      <button class="min-h-11 underline" @click="loadData">重试</button>
    </div>
    <div v-if="loading" role="status" class="mb-3 text-sm text-secondary">正在加载日历金额…</div>
    <!-- Week Header -->
    <div class="grid grid-cols-7 mb-3">
      <div 
        v-for="day in weekDays"
        :key="day" 
        class="text-center text-xs font-semibold py-2 text-secondary"
      >
        {{ day }}
      </div>
    </div>

    <!-- Days Grid -->
    <div ref="dayGrid" class="grid grid-cols-7" role="group" :aria-label="`${currentDate.format('YYYY年M月')}日期`">
      <button
        v-for="day in calendarDays"
        :key="day.dateStr"
        type="button"
        :data-date="day.dateStr"
        :tabindex="focusedDate === day.dateStr ? 0 : -1"
        :aria-label="dayLabel(day.date)"
        :aria-pressed="day.isSelected"
        :aria-current="day.isToday ? 'date' : undefined"
        class="calendar-day py-2 flex flex-col items-center cursor-pointer rounded-xl"
        :class="{ 'is-outside-month': !day.isCurrentMonth }"
        @focus="focusedDate = day.dateStr"
        @keydown="handleDayKeydown($event, day.date)"
        @click="selectDate(day.date)"
      >
        <!-- Date number -->
        <span 
          class="calendar-date w-8 h-8 flex items-center justify-center text-sm font-medium rounded-full"
        >
          {{ day.date.date() }}
        </span>
        
        <!-- Income/Expense amounts -->
        <span
          v-if="day.data && day.isCurrentMonth && (day.data.income > 0 || day.data.expense > 0)" 
          class="flex flex-col items-center mt-1 space-y-0"
        >
          <span
            v-if="!hideAmounts && day.data.income > 0"
            class="calendar-amount calendar-amount-income"
          >
            +{{ formatMoney(day.data.income) }}
          </span>
          <span
            v-if="!hideAmounts && day.data.expense > 0"
            class="calendar-amount calendar-amount-expense"
          >
            -{{ formatMoney(day.data.expense) }}
          </span>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.calendar-nav { display: flex; align-items: center; gap: 2px; }
.calendar-nav-button { display: grid; place-items: center; width: 44px; height: 44px; flex: none; border-radius: 50%; color: var(--ledger-text-secondary); transition: background-color var(--ledger-motion-hover) var(--ledger-ease-standard), color var(--ledger-motion-hover) var(--ledger-ease-standard); }
.calendar-nav-button:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; }
.calendar-heading { color: var(--ledger-text); font-size: 20px; line-height: 1.35; font-weight: 650; letter-spacing: -.022em; }
.calendar-day { min-width: 0; min-height: 44px; color: var(--ledger-text); transition: background-color var(--ledger-motion-selection) var(--ledger-ease-standard); }
.calendar-day.is-outside-month { color: var(--ledger-text-secondary); }
.calendar-day:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: -2px; }
.calendar-date { transition: background-color var(--ledger-motion-selection) var(--ledger-ease-standard),color var(--ledger-motion-selection) var(--ledger-ease-standard); }
.calendar-day[aria-current="date"] .calendar-date { background: var(--ledger-action-subtle); color: var(--ledger-link); font-weight: 650; }
.calendar-day[aria-pressed="true"] .calendar-date { background: var(--ledger-action); color: var(--ledger-text-on-action); }
.calendar-amount { min-height: 13px; font-size: 10px; line-height: 1.3; font-weight: 550; font-variant-numeric: tabular-nums; }
.calendar-amount-income { color: var(--ledger-income); }
.calendar-amount-expense { color: var(--ledger-expense); }
@media (hover: hover) and (pointer: fine) {
  .calendar-day:hover,.calendar-nav-button:hover { background: var(--ledger-action-subtle); }
  .calendar-nav-button:hover { color: var(--ledger-text); }
}
@media (max-width: 380px) {
  .calendar-heading { font-size: 18px; }
  .calendar-nav-button { width: 44px; height: 44px; }
  .calendar-amount { letter-spacing: -.02em; }
}
@media (prefers-reduced-motion: reduce) {
  .calendar-nav-button,.calendar-day,.calendar-date { transition: none; }
}
</style>
