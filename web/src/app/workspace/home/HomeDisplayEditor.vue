<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { ArrowLeftRight, Bell, CalendarDays, ChartColumn, ChartPie, ChevronRight, CreditCard, GripVertical, List, Minus, Plus, Package, Sparkles, Target, Users, Wallet } from '@lucide/vue'
import type { Account } from '@/modules/accounts'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { useWidgetDrag } from '../useWidgetDrag'
import { uiFinanceButton, uiFinancePrimaryButton } from '@/design-system/uiClasses'
import AccountPicker from './AccountPicker.vue'
import { getWidgetDefinition, getWidgetDefinitions, type HomeLayout, type ViewportKind, type WidgetKind } from './model'

const props = defineProps<{
  layout: HomeLayout
  remembered: HomeLayout | null
  viewport: ViewportKind
  accounts: Account[]
  accountsFailed: boolean
  accountsLoading: boolean
  showAmounts: boolean
  error: string
  homeIssue: string | null
  canUndo: boolean
}>()
const emit = defineEmits<{
  move: [id: string, offset: number]
  hide: [id: string]
  add: [kind: WidgetKind, accountId?: string]
  configure: [id: string, accountId: string]
  cancel: []
  save: []
  canvas: []
  retryAccounts: []
  reload: []
  restore: []
  undo: []
}>()
const addingAccount = ref(false)
const configuringAccount = ref<string | null>(null)
const saveButton = ref<HTMLButtonElement | null>(null)
const addAccountSection = ref<HTMLElement | null>(null)
const root = ref<HTMLElement | null>(null)
const sorting = ref<string | null>(null)
const announcement = ref('')
const dragging = ref(false)
const dragY = ref(0)
const instructionsId = useId()
const definitions = getWidgetDefinitions()
const icons = { netAssets: Wallet, monthlyFlow: ChartColumn, spending: ChartPie, budget: Target, reminders: Bell, transactions: List, accounts: Wallet, account: CreditCard, calendar: CalendarDays, lending: ArrowLeftRight, family: Users, ai: Sparkles, inventory: Package }
const label = (id: string) => {
  const widget = props.layout.widgets.find(item => item.id === id) ?? props.remembered?.widgets.find(item => item.id === id)
  if (!widget) return id
  const title = getWidgetDefinition(widget.kind).title
  return widget.kind === 'account' ? `${title} · ${props.accounts.find(account => account.id === widget.config.accountId)?.name ?? '账户不可用'}` : title
}
const rows = computed(() => props.layout.orders[props.viewport].map(id => ({ id, label: label(id) })))
const available = computed(() => definitions.filter(definition => definition.repeatable || !props.layout.widgets.some(widget => widget.kind === definition.kind)))
const widget = (id: string) => props.layout.widgets.find(item => item.id === id)!
const configuredAccount = computed(() => props.layout.widgets.find(item => item.id === configuringAccount.value && item.kind === 'account'))
const removedAccounts = computed(() => props.remembered?.widgets.filter(item => item.kind === 'account'
  && !props.layout.widgets.some(current => current.kind === 'account' && current.config.accountId === item.config.accountId)) ?? [])
function selectableAccounts(id?: string) {
  const used = new Set(props.layout.widgets.filter(item => item.kind === 'account' && item.id !== id).map(item => item.config.accountId))
  return props.accounts.map(account => used.has(account.id) ? { ...account, is_archived: true } : account)
}
function accountAllowed(id: string, widgetId?: string) {
  return !props.accountsFailed && selectableAccounts(widgetId).some(account => account.id === id && !account.is_archived)
}
async function focusHandle(id: string, reveal = false) {
  await nextTick()
  const handle = root.value?.querySelector<HTMLElement>(`[data-display-id="${CSS.escape(id)}"] [data-card-order]`)
  handle?.focus({ preventScroll: true })
  if (reveal) handle?.closest<HTMLElement>('[data-display-id]')?.scrollIntoView({ block: 'nearest' })
}
async function add(kind: WidgetKind) {
  sorting.value = null
  if (kind === 'account') {
    configuringAccount.value = null
    addingAccount.value = true
    await nextTick()
    addAccountSection.value?.querySelector<HTMLButtonElement>('.picker-trigger')?.focus()
  } else {
    emit('add', kind)
    await nextTick()
    const added = props.layout.widgets.find(item => item.kind === kind)
    if (added) void focusHandle(added.id, true)
    announcement.value = `已添加${getWidgetDefinition(kind).title}`
  }
}
async function addAccount(id: string) {
  if (!accountAllowed(id, configuringAccount.value ?? undefined)) return
  if (configuringAccount.value) emit('configure', configuringAccount.value, id)
  else emit('add', 'account', id)
  addingAccount.value = false
  configuringAccount.value = null
  announcement.value = '账户卡片已更新'
  await nextTick()
  const added = props.layout.widgets.find(item => item.kind === 'account' && item.config.accountId === id)
  if (added) void focusHandle(added.id, true)
}
async function restoreAccount(id: string) {
  const previous = removedAccounts.value.find(item => item.id === id)
  if (!previous || previous.kind !== 'account') return
  emit('add', 'account', previous.config.accountId)
  announcement.value = '已恢复账户卡片'
  await focusHandle(id, true)
}
async function configure(id: string) {
  configuringAccount.value = id
  addingAccount.value = true
  await nextTick()
  addAccountSection.value?.querySelector<HTMLButtonElement>('.picker-trigger')?.focus()
}
async function cancelAccount() {
  const id = configuringAccount.value
  configuringAccount.value = null
  addingAccount.value = false
  await nextTick()
  if (id) void focusHandle(id)
  else root.value?.querySelector<HTMLElement>('[data-add-account]')?.focus()
}
async function remove(id: string) {
  const index = rows.value.findIndex(item => item.id === id)
  const neighbor = rows.value[index + 1]?.id ?? rows.value[index - 1]?.id
  const title = label(id)
  emit('hide', id)
  sorting.value = null
  announcement.value = `已从首页移除${title}`
  await nextTick()
  if (neighbor) void focusHandle(neighbor)
  else root.value?.querySelector<HTMLElement>('[data-add-card]')?.focus()
}
async function move(id: string, offset: number) {
  const index = rows.value.findIndex(item => item.id === id)
  const target = Math.max(0, Math.min(rows.value.length - 1, index + offset))
  if (index < 0 || target === index) return
  emit('move', id, target - index)
  announcement.value = `${label(id)}已移到第${target + 1}项`
  await focusHandle(id, true)
}
function orderKey(event: KeyboardEvent, id: string) {
  const index = rows.value.findIndex(item => item.id === id)
  const offset = { ArrowUp: -1, ArrowDown: 1, Home: -index, End: rows.value.length - index - 1 }[event.key]
  if (offset === undefined) return
  event.preventDefault()
  sorting.value = null
  void move(id, offset)
}

let pointer: number | null = null
let pointerTarget: HTMLElement | null = null
let frame: number | null = null
let originY = 0
let originScroll = 0
let pointerX = 0
let pointerY = 0
let suppressClick = false
let scroller: HTMLElement | null = null
const drag = useWidgetDrag({
  getOrder: () => props.layout.orders[props.viewport],
  getPlacements: () => Array.from(root.value?.querySelectorAll<HTMLElement>('[data-display-id]') ?? []).map(element => {
    const rect = element.getBoundingClientRect()
    return { id: element.dataset.displayId!, left: rect.left, top: rect.top, width: rect.width, height: rect.height }
  }),
  getScrollOffset: () => scroller?.scrollTop ?? 0,
  move: (id, offset) => { void move(id, offset) },
  cancel: () => {},
})
function cleanupDrag() {
  if (frame !== null) cancelAnimationFrame(frame)
  frame = null
  if (pointer !== null && pointerTarget?.hasPointerCapture(pointer)) pointerTarget.releasePointerCapture(pointer)
  pointer = null
  pointerTarget = null
  dragging.value = false
  dragY.value = 0
  window.removeEventListener('blur', cancelDrag)
  window.removeEventListener('resize', cancelDrag)
}
function cancelDrag() { drag.cancel(); cleanupDrag() }
function inScrollport(x: number, y: number) {
  const bounds = scroller?.getBoundingClientRect()
  return bounds !== undefined && x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom
}
function tick() {
  if (pointer === null) return
  if (dragging.value && scroller) {
    const bounds = scroller.getBoundingClientRect()
    if (inScrollport(pointerX, pointerY)) {
      if (pointerY < bounds.top + 40) scroller.scrollTop -= 7
      else if (pointerY > bounds.bottom - 40) scroller.scrollTop += 7
    }
    dragY.value = pointerY - originY + scroller.scrollTop - originScroll
    drag.update(pointerX, pointerY)
  }
  frame = requestAnimationFrame(tick)
}
function startDrag(event: PointerEvent, id: string) {
  if (!event.isPrimary || event.button !== 0) return
  cancelDrag()
  suppressClick = false
  scroller = root.value?.closest<HTMLElement>('.finance-dialog-body') ?? null
  pointerX = event.clientX; pointerY = event.clientY
  originY = pointerY; originScroll = scroller?.scrollTop ?? 0
  if (!drag.start(id, pointerX, pointerY)) return
  pointer = event.pointerId
  pointerTarget = event.currentTarget as HTMLElement
  pointerTarget.setPointerCapture(pointer)
  pointerTarget.focus({ preventScroll: true })
  window.addEventListener('blur', cancelDrag)
  window.addEventListener('resize', cancelDrag)
  frame = requestAnimationFrame(tick)
}
function pointerMove(event: PointerEvent) {
  if (pointer !== event.pointerId) return
  pointerX = event.clientX; pointerY = event.clientY
  if (Math.abs(pointerY - originY) >= 6) { dragging.value = true; suppressClick = true }
  dragY.value = pointerY - originY + (scroller?.scrollTop ?? 0) - originScroll
  drag.update(pointerX, pointerY)
}
function finishDrag(event: PointerEvent) {
  if (pointer !== event.pointerId) return
  // Clipped rows still have DOM bounds underneath the footer.
  if (inScrollport(event.clientX, event.clientY)) drag.finish(event.clientX, event.clientY)
  else drag.cancel()
  if (dragging.value) sorting.value = null
  cleanupDrag()
}
function toggleSort(id: string) {
  if (suppressClick) { suppressClick = false; return }
  sorting.value = sorting.value === id ? null : id
}
function escape(event: KeyboardEvent) {
  if (pointer !== null) {
    const id = drag.active.value?.id
    cancelDrag()
    if (id) void focusHandle(id, true)
  } else if (sorting.value) {
    const id = sorting.value
    sorting.value = null
    void focusHandle(id, true)
  }
  else if (addingAccount.value) void cancelAccount()
  else return
  event.preventDefault()
}
watch(() => props.viewport, cancelDrag)
watch(configuredAccount, account => {
  if (configuringAccount.value && !account) {
    configuringAccount.value = null
    addingAccount.value = false
    void nextTick(() => {
      if (!root.value?.contains(document.activeElement)) root.value?.querySelector<HTMLElement>('[data-add-account]')?.focus()
    })
  }
})
onBeforeUnmount(cancelDrag)
</script>

<template>
  <AppDialog title="首页卡片" sheet @close="emit('cancel')" @escape="escape">
    <div ref="root" class="home-display" @pointermove="pointerMove" @pointerup="finishDrag" @pointercancel="cancelDrag" @lostpointercapture="cancelDrag">
      <p class="home-display-hint">排序、添加或移除会同时影响桌面和手机；通过“调整大小与布局”分别调整两端布局。</p>
      <p :id="instructionsId" class="sr-only">点击排序把手可上移或下移；键盘使用上下箭头，Home 移到最前，End 移到最后。</p>
      <div class="home-display-heading"><h3>已添加</h3><span>{{ rows.length }}</span></div>
      <ol v-if="rows.length" class="home-display-list" aria-label="已添加卡片">
        <li v-for="(item, index) in rows" :key="item.id" :data-display-id="item.id" class="home-display-row" :class="{ 'is-dragging': dragging && drag.active.value?.id === item.id, 'is-target': dragging && drag.active.value?.target === item.id && drag.active.value?.id !== item.id }" :style="dragging && drag.active.value?.id === item.id ? { transform: `translateY(${dragY}px)` } : undefined">
          <div class="home-display-row-main">
            <button type="button" class="home-display-action is-remove" :aria-label="`移除${item.label}`" @click="remove(item.id)"><Minus :size="16" aria-hidden="true" /></button>
            <component :is="icons[widget(item.id).kind]" :size="19" class="home-display-icon" aria-hidden="true" />
            <button v-if="widget(item.id).kind === 'account'" type="button" class="home-display-label is-account" :aria-label="`更换${item.label}关联账户`" @click="configure(item.id)"><span>{{ accounts.find(account => account.id === widget(item.id).config.accountId)?.name ?? '账户不可用' }}</span><ChevronRight :size="13" aria-hidden="true" /></button>
            <span v-else class="home-display-label">{{ item.label }}</span>
            <button type="button" data-card-order class="home-display-action home-display-grip" :aria-label="`排列${item.label}`" :aria-describedby="instructionsId" :aria-expanded="sorting === item.id" @pointerdown="startDrag($event, item.id)" @click="toggleSort(item.id)" @keydown="orderKey($event, item.id)"><GripVertical :size="19" aria-hidden="true" /></button>
          </div>
          <div v-if="sorting === item.id" class="home-display-position" role="group" :aria-label="`调整${item.label}位置`">
            <button type="button" :disabled="index === 0" :aria-label="`上移${item.label}`" @click="move(item.id, -1)">上移</button>
            <button type="button" :disabled="index === rows.length - 1" :aria-label="`下移${item.label}`" @click="move(item.id, 1)">下移</button>
          </div>
        </li>
      </ol>
      <p v-else class="home-display-empty">首页暂时没有卡片，从下面添加。</p>
      <div class="home-display-heading is-available"><h3>添加卡片</h3></div>
      <ul class="home-display-list" aria-label="可添加卡片">
        <li v-for="item in removedAccounts" :key="item.id">
          <button type="button" data-add-card class="home-display-add" :aria-label="`添加${label(item.id)}`" @click="restoreAccount(item.id)">
            <span class="home-display-action is-add"><Plus :size="16" aria-hidden="true" /></span>
            <CreditCard :size="19" class="home-display-icon" aria-hidden="true" />
            <span class="home-display-label">{{ label(item.id) }}</span>
          </button>
        </li>
        <li v-for="item in available" :key="item.kind">
          <button type="button" data-add-card :data-add-account="item.kind === 'account' ? '' : undefined" class="home-display-add" :aria-label="`添加${item.title}`" @click="add(item.kind)">
            <span class="home-display-action is-add"><Plus :size="16" aria-hidden="true" /></span>
            <component :is="icons[item.kind]" :size="19" class="home-display-icon" aria-hidden="true" />
            <span class="home-display-label">{{ item.title }}</span>
            <ChevronRight v-if="item.kind === 'account'" :size="15" class="home-display-account-chevron" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <section v-if="addingAccount" ref="addAccountSection" aria-label="添加指定账户" class="home-display-new-account" data-dialog-escape-scope @keydown.esc.stop.prevent="cancelAccount">
        <AccountPicker :model-value="configuredAccount?.config.accountId ?? ''" :accounts="selectableAccounts(configuringAccount ?? undefined)" :disabled="accountsFailed || accountsLoading" :show-amounts="showAmounts" @update:model-value="addAccount" @tab-forward="nextTick(() => saveButton?.focus())" />
        <button type="button" class="home-display-link" @click="cancelAccount">取消选择账户</button>
      </section>
      <p v-if="accountsFailed" role="status" class="home-display-status">账户加载失败，暂不能添加或更换账户。<button :aria-busy="accountsLoading" type="button" :disabled="accountsLoading" class="home-display-link" @click="emit('retryAccounts')">{{ accountsLoading ? '正在重试' : '重试加载账户' }}</button></p>
      <div v-if="error" role="alert" class="home-display-error">{{ error }}<button type="button" class="home-display-link" @click="emit('reload')">载入最新布局（放弃当前草稿）</button></div>
      <p v-else-if="homeIssue" role="status" class="home-display-status">{{ homeIssue === 'unsupported' ? '首页布局来自更高版本，原配置会保留，当前草稿不能保存。' : homeIssue === 'unavailable' ? '首页偏好暂时无法读取，保存时会重试。' : '首页布局已损坏，可恢复默认布局后完成。' }}</p>
      <button type="button" class="home-display-link" @click="emit('canvas')">调整大小与布局</button>
      <details class="home-display-advanced">
        <summary>更多</summary>
        <div>
          <button type="button" class="home-display-link" :disabled="!canUndo" @click="emit('undo')">撤销</button>
          <button type="button" class="home-display-link" @click="emit('restore')">恢复桌面与手机默认布局</button>
        </div>
      </details>
      <p class="sr-only" role="status" aria-live="polite">{{ announcement }}</p>
    </div>
    <template #footer>
      <button type="button" :class="uiFinanceButton" @click="emit('cancel')">取消</button>
      <button ref="saveButton" type="button" :class="uiFinancePrimaryButton" @click="emit('save')">完成</button>
    </template>
  </AppDialog>
</template>

<style scoped>
.home-display-hint{margin:0 0 22px;font-size:13px;line-height:1.6;color:var(--fp-secondary)}
.home-display-heading{display:flex;align-items:baseline;justify-content:space-between;padding:0 4px;margin-bottom:9px}.home-display-heading h3{font-size:13px;font-weight:600}.home-display-heading>span{font-size:12px;color:var(--fp-secondary);font-variant-numeric:tabular-nums}.home-display-heading.is-available{margin-top:26px}
.home-display-list{margin:0;padding:0;list-style:none;border:1px solid var(--fp-line);border-radius:16px;background:var(--fp-soft);overflow:clip}
.home-display-list>li+li{border-top:1px solid var(--fp-line)}.home-display-row{position:relative;background:var(--fp-soft)}.home-display-row:first-child{border-radius:16px 16px 0 0}.home-display-row:last-child{border-radius:0 0 16px 16px}.home-display-row:only-child{border-radius:16px}
.home-display-row-main,.home-display-add{display:flex;align-items:center;gap:10px;min-height:58px;padding:5px 8px;min-width:0}.home-display-add{width:100%;text-align:left;border-radius:14px}
.home-display-action{display:inline-flex;align-items:center;justify-content:center;flex:none;width:44px;height:44px;border-radius:10px}.home-display-action.is-remove{color:var(--fp-red)}.home-display-action.is-remove svg,.home-display-action.is-add svg{border-radius:50%;padding:2px;box-sizing:content-box}.home-display-action.is-remove svg{background:color-mix(in srgb,var(--fp-red) 12%,transparent)}.home-display-action.is-add{color:var(--fp-blue)}.home-display-action.is-add svg{background:var(--fp-blue-soft)}
.home-display-icon{flex:none;color:var(--fp-secondary)}.home-display-label{flex:1;min-width:0;text-align:left;font-size:14px;font-weight:500;overflow-wrap:anywhere}.home-display-label.is-account{display:flex;align-items:center;justify-content:space-between;gap:7px;min-height:44px}.home-display-label.is-account svg,.home-display-account-chevron{flex:none;color:var(--fp-secondary)}
.home-display-grip{color:var(--fp-secondary);cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}.home-display-grip:active{cursor:grabbing}.home-display-row.is-dragging{z-index:2;border-radius:12px;box-shadow:var(--ledger-shadow-overlay);outline:1px solid var(--fp-blue);pointer-events:none}.home-display-row.is-target{background:var(--fp-blue-soft);box-shadow:inset 0 -2px var(--fp-blue)}
.home-display-position{display:flex;justify-content:flex-end;gap:8px;padding:0 10px 8px}.home-display-position button{min-height:44px;padding:0 14px;font-size:13px;color:var(--fp-blue);border-radius:10px}.home-display-position button:disabled{opacity:.35}
.home-display button:focus-visible,.home-display summary:focus-visible{outline:3px solid var(--fp-blue);outline-offset:-3px}.home-display-empty{margin:0;padding:18px 4px;font-size:13px;color:var(--fp-secondary)}.home-display-new-account{margin-top:16px;padding:14px;border:1px solid var(--fp-line);border-radius:16px}
.home-display-link{min-height:44px;color:var(--fp-blue);font-size:13px;text-align:left}.home-display-link:disabled{opacity:.35}.home-display-status,.home-display-error{margin-top:16px;font-size:13px;line-height:1.7;color:var(--fp-secondary)}.home-display-error{color:var(--fp-red)}.home-display-error button{display:block}.home-display-advanced{margin-top:18px}.home-display-advanced summary{min-height:44px;cursor:pointer;color:var(--fp-secondary);font-size:12px}.home-display-advanced>div{display:flex;flex-wrap:wrap;gap:4px 18px}
@media(hover:hover){.home-display-add:hover,.home-display-action:hover,.home-display-position button:not(:disabled):hover{background:var(--fp-blue-soft)}}
@media(max-width:380px){.home-display-row-main,.home-display-add{gap:7px;padding-inline:3px}.home-display-label{font-size:13px}}
</style>
