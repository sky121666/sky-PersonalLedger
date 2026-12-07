<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowUp, ArrowDown, ChevronDown, CornerDownRight, LockKeyhole } from '@lucide/vue'
import { getNavigationItem, normalizePinnedIds, projectNavigation, type NavigationId, type NavigationDestination, type NavigationProjection } from './catalog'
import { navigationIcons } from './icons'
import { uiWorkspaceIconButton } from '@/design-system/uiClasses'

const props = defineProps<{ pinned: NavigationId[]; activeId: NavigationId | null; projection: NavigationProjection; disabled: boolean }>()
const emit = defineEmits<{ move: [id: NavigationId, offset: -1 | 1]; place: [id: NavigationId, destination: NavigationDestination] }>()
const root = ref<HTMLElement | null>(null)
const moving = ref<NavigationId | null>(null)
const ids = computed<NavigationId[]>(() => normalizePinnedIds(props.pinned).filter(id => id !== 'more'))
const projected = computed(() => projectNavigation(props.pinned, props.projection, props.activeId))
const surfaceName = computed(() => ({ top: '顶部导航', mobile: '手机底栏', rail: '侧栏' })[props.projection])
const targets = computed(() => {
  const index = ids.value.indexOf(moving.value!)
  return [...ids.value.slice(1), 'more' as const]
    .filter(id => id !== moving.value && id !== ids.value[index + 1] && !(id === 'more' && index === ids.value.length - 1))
    .map(id => id === ids.value[1] ? 'front' as const : id)
})

watch(() => props.pinned, async () => {
  const hadFocus = !!root.value?.contains(document.activeElement)
  if (moving.value && !props.pinned.includes(moving.value)) moving.value = null
  await nextTick()
  if (!hadFocus || props.disabled || !root.value || root.value.contains(document.activeElement)) return
  const selector = moving.value ? '[data-place-before]:not(:disabled)' : '[data-position-pin]:not(:disabled)'
  const fallback = root.value.querySelector<HTMLElement>(selector) ?? root.value.querySelector<HTMLElement>('[data-cancel-move]') ?? root.value
  fallback.focus()
})

async function focusMove(id: NavigationId) {
  await nextTick()
  root.value?.querySelector<HTMLButtonElement>(`[data-position-pin="${id}"]`)?.focus()
}

async function choosePosition(id: NavigationId) {
  moving.value = id
  await nextTick()
  const scroll = root.value?.closest<HTMLElement>('.workspace-function-scroll')
  if (scroll) scroll.scrollTop = 0
  root.value?.querySelector<HTMLButtonElement>('[data-place-before]')?.focus()
}

async function finishPosition(destination?: NavigationDestination) {
  const id = moving.value
  moving.value = null
  if (!id) return
  if (destination && !props.disabled) emit('place', id, destination)
  await focusMove(id)
}

async function move(event: MouseEvent, id: NavigationId, offset: -1 | 1) {
  const button = event.currentTarget as HTMLButtonElement
  emit('move', id, offset)
  await nextTick()
  if (button.isConnected && !button.disabled) button.focus()
  else await focusMove(id)
}

function escapePosition(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !moving.value) return
  event.preventDefault()
  event.stopPropagation()
  void finishPosition()
}
</script>

<template>
  <section ref="root" class="workspace-pin-order" tabindex="-1" aria-label="钉住顺序列表" @keydown="escapePosition">
    <p class="workspace-capacity-note">{{ projection === 'rail' ? '侧栏显示全部钉住项' : `${surfaceName}显示前 ${projected.capacity} 项（含首页）` }} · 调整即时保存</p>
    <template v-if="moving">
      <div class="workspace-position-heading">
        <span>将<strong>{{ getNavigationItem(moving).label }}</strong>移到</span>
        <button data-cancel-move type="button" @click="finishPosition()">取消移动</button>
      </div>
      <div role="group" aria-label="选择导航位置" class="workspace-position-targets">
        <button v-for="destination in targets" :key="destination" :data-place-before="destination" type="button" :disabled="disabled" @click="finishPosition(destination)">
          <CornerDownRight :size="17" aria-hidden="true" />
          <span>{{ destination === 'more' ? '移到最后' : destination === 'front' ? '移到最前' : `放在${getNavigationItem(destination).label}前` }}</span>
        </button>
      </div>
    </template>
    <template v-else>
      <div v-for="(id, index) in ids" :key="id" :data-pin-order="id" class="workspace-pin-order-row">
        <span class="workspace-pin-order-label">
          <component :is="navigationIcons[id]" :size="18" aria-hidden="true" />
          <span>{{ getNavigationItem(id).label }}<small v-if="!projected.visible.includes(id)">更多中</small></span>
        </span>
        <template v-if="getNavigationItem(id).canUnpin">
          <button type="button" :class="uiWorkspaceIconButton" :aria-label="`上移${getNavigationItem(id).label}`" :disabled="disabled || index === 1" @click="move($event, id, -1)"><ArrowUp :size="17" aria-hidden="true" /></button>
          <button type="button" :class="uiWorkspaceIconButton" :aria-label="`下移${getNavigationItem(id).label}`" :disabled="disabled || index === ids.length - 1" @click="move($event, id, 1)"><ArrowDown :size="17" aria-hidden="true" /></button>
          <button type="button" class="workspace-icon-button workspace-position-button" :data-position-pin="id" :aria-label="`移到其他位置：${getNavigationItem(id).label}`" title="选择目标位置" :disabled="disabled || ids.length < 3" @click="choosePosition(id)"><span>移到</span><ChevronDown :size="13" aria-hidden="true" /></button>
        </template>
        <span v-else class="workspace-fixed-pin"><LockKeyhole :size="13" aria-hidden="true" />固定</span>
      </div>
      <div class="workspace-fixed-pin workspace-order-end">更多 · 固定在末尾</div>
    </template>
  </section>
</template>
