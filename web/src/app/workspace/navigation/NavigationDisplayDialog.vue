<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, Check, Ellipsis, EllipsisVertical, Plus } from '@lucide/vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { navigationIcons } from './icons'
import { useWorkspacePreferencesStore } from '../workspacePreferences'
import { getNavigationItem, getNavigationItems, movePinnedId, normalizePinnedIds, projectNavigation, type NavigationId, type NavigationProjection } from './catalog'

const props = defineProps<{ projection: NavigationProjection; returnFocus: HTMLElement | null }>()
const emit = defineEmits<{ close: [] }>()
const preferences = useWorkspacePreferencesStore()
const fingerprint = () => JSON.stringify(preferences.navigation)
const original = ref(fingerprint())
const originalProjection = ref(props.projection)
const readSelection = () => normalizePinnedIds(preferences.navigation.pinned).filter(id => id !== 'more')
const selected = ref<NavigationId[]>(readSelection())
const initial = ref(selected.value.join(','))
const pending = ref<NavigationId | null>(null)
const sorting = ref(false)
const error = ref('')
const saving = ref(false)
let disposed = false
onBeforeUnmount(() => { disposed = true })
const panel = ref<HTMLElement | null>(null)
const saveButton = ref<HTMLButtonElement | null>(null)
const capacity = computed(() => props.projection === 'rail' ? Infinity : props.projection === 'mobile' ? 4 : 5)
const projected = computed(() => projectNavigation(selected.value, props.projection, null))
const changedElsewhere = computed(() => original.value !== fingerprint() || originalProjection.value !== props.projection)
const disabled = computed(() => saving.value || !preferences.ready || !!preferences.navigationIssue || changedElsewhere.value)
const items = computed(() => selected.value.map(id => ({
  id, label: getNavigationItem(id).label, fixed: id === 'home', overflow: !projected.value.visible.includes(id),
})))
const visibleItems = computed(() => items.value.filter(item => !item.overflow))
const choices = getNavigationItems().filter(item => item.id === 'home' || item.canUnpin)
const surface = computed(() => props.projection === 'rail' ? '侧栏' : props.projection === 'mobile' ? '手机底栏' : '顶部导航')
watch(changedElsewhere, async changed => {
  if (!changed) return
  await nextTick()
  panel.value?.querySelector<HTMLElement>('[data-navigation-load]')?.focus()
})

async function focusItem(id: string) {
  await nextTick()
  panel.value?.querySelector<HTMLElement>(`[data-navigation-choice="${CSS.escape(id)}"]`)?.focus()
}
async function show(id: string) {
  if (disabled.value || !choices.some(item => item.id === id && item.canUnpin) || selected.value.includes(id as NavigationId)) return
  if (selected.value.length >= capacity.value) {
    pending.value = id as NavigationId
    await nextTick()
    panel.value?.querySelector<HTMLElement>('[data-replacement]')?.focus()
  } else selected.value.push(id as NavigationId)
}
async function replace(id: NavigationId) {
  const added = pending.value
  if (disabled.value || !added || id === 'home') return
  selected.value = selected.value.map(item => item === id ? added : item)
  pending.value = null
  await focusItem(added)
}
async function cancelReplacement() {
  const id = pending.value
  pending.value = null
  await nextTick()
  if (id) panel.value?.querySelector<HTMLElement>(`[data-navigation-choice="${CSS.escape(id)}"]`)?.focus()
}
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape' && pending.value) {
    event.preventDefault(); event.stopPropagation()
    void cancelReplacement()
  }
}
async function move(event: MouseEvent, id: NavigationId, offset: -1 | 1) {
  if (disabled.value) return
  const button = event.currentTarget as HTMLButtonElement
  selected.value = movePinnedId(selected.value, id, offset).filter(item => item !== 'more')
  await nextTick()
  if (!button.disabled) button.focus()
  else panel.value?.querySelector<HTMLElement>(`[data-display-id="${CSS.escape(id)}"] button:not(:disabled)`)?.focus()
}
function toggle(id: NavigationId) {
  if (disabled.value || id === 'home') return
  if (selected.value.includes(id)) selected.value = selected.value.filter(item => item !== id)
  else void show(id)
}
async function reload() {
  if (!preferences.reloadNavigation()) { error.value = '无法读取导航设置，当前选择已保留。'; return }
  original.value = fingerprint(); originalProjection.value = props.projection
  selected.value = readSelection()
  initial.value = selected.value.join(','); pending.value = null; error.value = ''
  await nextTick()
  const target = sorting.value ? '.navigation-order button:not(:disabled)' : '[data-navigation-choice]:not(:disabled)'
  ;(panel.value?.querySelector<HTMLElement>(target) ?? saveButton.value)?.focus()
}
async function save() {
  if (disabled.value || pending.value) return
  if (selected.value.join(',') === initial.value) { emit('close'); return }
  saving.value = true
  try {
    await preferences.setPinned([...selected.value, 'more'])
    if (!disposed) emit('close')
  } catch {
    if (!disposed) error.value = '导航尚未保存，当前选择已保留。可以重试保存；若其他标签修改过设置，请先载入最新设置。'
  } finally { saving.value = false }
}
</script>

<template>
  <AppDialog title="常用导航" :busy="saving" :return-focus="returnFocus" @close="emit('close')" @escape="keyboard">
    <div ref="panel" class="navigation-display">
      <div class="navigation-display-preview" role="group" :aria-label="`${surface}预览`">
        <div class="navigation-preview-primary">
          <template v-for="(item, index) in visibleItems" :key="item.id">
            <span>{{ item.label }}</span>
            <Plus v-if="projection === 'mobile' && index + 1 === Math.ceil(visibleItems.length / 2)" class="navigation-preview-add" :size="26" aria-label="记一笔" />
          </template>
        </div>
        <span class="navigation-display-more" :class="{ 'is-top': projection === 'top' }" title="更多功能" aria-hidden="true"><component :is="projection === 'mobile' ? EllipsisVertical : Ellipsis" :size="16" /></span>
      </div>
      <p class="navigation-display-note">{{ surface }}{{ capacity === Infinity ? '按所选顺序显示' : `最多显示 ${capacity} 个功能，其余已选功能保留在更多中` }}。</p>
      <div v-if="changedElsewhere" role="alert" class="navigation-display-warning">导航或窗口布局已变化，当前选择已保留。<button data-navigation-load type="button" @click="reload">载入最新设置</button></div>
      <div v-if="error" role="alert" class="navigation-display-warning">{{ error }}<button type="button" @click="reload">载入最新设置</button></div>
      <div v-if="pending" role="group" aria-label="选择替换的导航入口" class="navigation-replacement">
        <h3>用“{{ getNavigationItem(pending).label }}”替换哪一项？</h3>
        <button v-for="item in visibleItems.filter(item => !item.fixed)" :key="item.id" data-replacement type="button" :disabled="disabled" :aria-label="`替换${item.label}`" @click="replace(item.id)"><component :is="navigationIcons[item.id]" :size="18" aria-hidden="true" />{{ item.label }}</button>
        <button type="button" class="navigation-replacement-cancel" @click="cancelReplacement">取消替换</button>
      </div>
      <div v-show="!pending">
        <div class="navigation-display-modes" role="group" aria-label="配置方式">
          <button type="button" :aria-pressed="!sorting" @click="sorting = false">选择功能</button>
          <button type="button" :aria-pressed="sorting" @click="sorting = true">调整顺序</button>
        </div>
        <div v-show="!sorting" role="group" aria-label="选择常用功能" class="navigation-choices">
          <button v-for="item in choices" :key="item.id" :data-navigation-choice="item.id" type="button" role="checkbox" :aria-checked="selected.includes(item.id)" :aria-label="item.label" :disabled="disabled || item.id === 'home'" class="navigation-choice" @click="toggle(item.id)">
            <component :is="navigationIcons[item.id]" :size="18" aria-hidden="true" />
            <span>{{ item.label }}<small v-if="item.id === 'home'">固定</small><small v-else-if="selected.includes(item.id) && !projected.visible.includes(item.id)">更多中</small></span>
            <span class="navigation-choice-check" aria-hidden="true"><Check v-if="selected.includes(item.id)" :size="13" /></span>
          </button>
        </div>
        <ol v-show="sorting" class="navigation-order" aria-label="常用功能顺序">
          <li v-for="(item, index) in items" :key="item.id" :data-display-id="item.id">
            <component :is="navigationIcons[item.id]" :size="18" aria-hidden="true" /><span>{{ item.label }}</span>
            <small v-if="item.fixed">固定</small>
            <template v-else>
              <small v-if="item.overflow">更多中</small>
              <button type="button" :disabled="disabled || index === 1" :aria-label="`上移${item.label}`" @click="move($event, item.id, -1)"><ArrowUp :size="17" aria-hidden="true" /></button>
              <button type="button" :disabled="disabled || index === items.length - 1" :aria-label="`下移${item.label}`" @click="move($event, item.id, 1)"><ArrowDown :size="17" aria-hidden="true" /></button>
            </template>
          </li>
        </ol>
      </div>
    </div>
    <template #footer><button type="button" class="finance-button is-subtle" :disabled="saving" @click="emit('close')">取消</button><button ref="saveButton" type="button" class="finance-button is-primary" :disabled="disabled || !!pending" aria-label="保存导航" @click="save">保存</button></template>
  </AppDialog>
</template>

<style scoped>
.navigation-display-preview { display:flex; align-items:center; gap:8px; }
.navigation-display-more.is-top { margin-inline-start:auto; }
.navigation-preview-primary { display:flex; flex-wrap:wrap; align-items:center; gap:4px; padding:5px; min-width:0; border-radius:14px; background:var(--fp-soft); }
.navigation-preview-primary span { padding:8px; font-size:12px; border-radius:9px; color:var(--fp-ink); background:var(--fp-solid); }
.navigation-preview-add { padding:4px; border-radius:9px; background:var(--ledger-action); color:var(--ledger-text-on-action); }
.navigation-display-more { display:grid; place-items:center; flex:none; width:28px; color:var(--fp-secondary); }
.navigation-display-note { font-size:12px; color:var(--fp-secondary); line-height:1.6; margin:10px 0 20px; }
.navigation-display-warning { font-size:13px; padding:12px; border-radius:12px; background:var(--fp-soft); margin-bottom:16px; line-height:1.6; }
.navigation-display-warning button { display:block; min-height:44px; color:var(--fp-blue); }
.navigation-display-modes { display:flex; gap:4px; border-radius:12px; padding:4px; background:var(--fp-soft); margin-bottom:14px; }
.navigation-display-modes button { flex:1; min-height:40px; border-radius:9px; color:var(--fp-secondary); font-size:13px; }
.navigation-display-modes button[aria-pressed=true] { color:var(--fp-ink); background:var(--fp-solid); box-shadow:var(--ledger-shadow-card); }
.navigation-choices { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:4px 8px; }
.navigation-choice { display:flex; align-items:center; gap:9px; min-width:0; min-height:50px; padding:8px 10px; border-radius:12px; text-align:left; font-size:14px; color:var(--fp-ink); }
.navigation-choice>svg { flex:none; color:var(--fp-secondary); }
.navigation-choice>span:first-of-type { flex:1; min-width:0; overflow-wrap:anywhere; }
.navigation-choice small { display:block; font-size:11px; color:var(--fp-secondary); }
.navigation-choice-check { display:grid; place-items:center; flex:none; width:18px; height:18px; border:1px solid var(--fp-line); border-radius:50%; }
.navigation-choice[aria-checked=true] { background:var(--fp-blue-soft); }
.navigation-choice[aria-checked=true]>svg { color:var(--fp-blue); }
.navigation-choice[aria-checked=true] .navigation-choice-check { background:var(--ledger-selected-control); border-color:var(--ledger-selected-control); color:var(--ledger-text-on-action); }
.navigation-choice:disabled { opacity:.55; }
.navigation-choice:not(:disabled):hover { background:var(--fp-soft); }
.navigation-order { list-style:none; padding:0; margin:0; }
.navigation-order li { display:flex; align-items:center; gap:10px; min-height:56px; padding:4px 2px 4px 10px; }
.navigation-order li+li { border-top:1px solid var(--fp-line); }
.navigation-order li>svg { color:var(--fp-secondary); flex:none; }
.navigation-order li>span { flex:1; min-width:0; font-size:14px; }
.navigation-order small { color:var(--fp-secondary); font-size:12px; padding-right:10px; }
.navigation-order button { display:grid; place-items:center; flex:none; width:44px; height:44px; border-radius:10px; color:var(--fp-secondary); }
.navigation-order button:disabled { opacity:.3; }
.navigation-order button:not(:disabled):hover { background:var(--fp-blue-soft); color:var(--fp-blue); }
.navigation-replacement h3 { font-size:15px; font-weight:600; margin:12px 0; }
.navigation-replacement>button { display:flex; align-items:center; gap:12px; width:100%; min-height:48px; padding:8px 12px; text-align:left; border-radius:12px; font-size:14px; }
.navigation-replacement>button:hover { background:var(--fp-blue-soft); color:var(--fp-blue); }
.navigation-replacement .navigation-replacement-cancel { margin-top:12px; color:var(--fp-secondary); }
.navigation-display button:focus-visible { outline:3px solid var(--fp-blue); outline-offset:-3px; }
</style>
