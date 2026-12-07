<script setup lang="ts">
import {
  uiWorkspaceDestination,
  uiWorkspaceModeToggle,
  uiWorkspaceIconButton
} from '@/design-system/uiClasses'
import { computed, ref } from 'vue'
import { Wallet, PanelLeft, Plus, Sun, Moon, User, Ellipsis } from '@lucide/vue'
import { getNavigationItem, projectNavigation, type NavigationId } from './catalog'
import { navigationIcons } from './icons'
import { useSelectionIndicator } from '@/design-system/useSelectionIndicator'

const props = defineProps<{
  pinned: NavigationId[]
  activeId: NavigationId | null
  mobile: boolean
  dark: boolean
  menuOpen: boolean
  canCustomize: boolean
  themeBusy?: boolean
}>()
const emit = defineEmits<{
  navigate: [id: NavigationId]
  more: [event: MouseEvent]
  mode: []
  quickAdd: []
  theme: []
}>()
const projection = computed(() => projectNavigation(props.pinned, 'top', props.activeId))
const visibleItems = computed(() => projection.value.visible.map(getNavigationItem))
const navigation = ref<HTMLElement | null>(null)
const indicator = ref<HTMLElement | null>(null)
useSelectionIndicator(navigation, indicator, () => [props.activeId, projection.value.visible], '[aria-current="page"]')
</script>

<template>
  <header class="workspace-header" :class="{ 'is-mobile': mobile }">
    <div class="workspace-brand" aria-label="Personal Ledger">
      <span class="workspace-brand-icon"><Wallet :size="20" aria-hidden="true" /></span>
      <span v-if="!mobile" class="workspace-brand-name">Personal Ledger</span>
    </div>
    <nav v-if="!mobile" aria-label="主导航" data-projection="top" class="workspace-top-nav">
      <div ref="navigation" role="group" aria-label="常用功能" class="workspace-nav-primary workspace-glass">
      <span ref="indicator" class="workspace-selection-marker" aria-hidden="true" hidden></span>
      <button
        v-for="item in visibleItems" :key="item.id" type="button" :class="uiWorkspaceDestination"
        :aria-current="activeId === item.id ? 'page' : undefined" @click="emit('navigate', item.id)"
      >
        <component :is="navigationIcons[item.id]" :size="18" aria-hidden="true" />
        <span>{{ item.label }}</span>
      </button>
      </div>
    </nav>
    <div class="workspace-utilities">
      <button v-if="!mobile" type="button" class="workspace-more" :class="[uiWorkspaceDestination, { 'is-active': menuOpen, 'has-current-page': projection.activeInMore }]" title="更多功能" aria-label="打开更多导航" :aria-description="projection.activeInMore ? '当前页面位于更多功能中' : undefined" :aria-expanded="menuOpen" aria-controls="workspace-functions" @click="emit('more', $event)">
        <Ellipsis :size="20" aria-hidden="true" />
        <span v-if="projection.activeInMore" class="workspace-current-dot" aria-hidden="true"></span>
      </button>
      <button v-if="!mobile" type="button" :class="uiWorkspaceModeToggle" :disabled="!canCustomize" aria-label="切换到侧栏导航" title="切换到侧栏导航" @click="emit('mode')">
        <PanelLeft :size="20" aria-hidden="true" />
      </button>
      <button type="button" :class="uiWorkspaceIconButton" :disabled="themeBusy" :aria-busy="themeBusy" :aria-label="dark ? '切换到浅色模式' : '切换到深色模式'" @click="emit('theme')">
        <component :is="dark ? Sun : Moon" :size="20" aria-hidden="true" />
      </button>
      <button type="button" :class="uiWorkspaceIconButton" aria-label="设置" title="设置" :aria-current="activeId === 'settings' ? 'page' : undefined" @click="emit('navigate', 'settings')">
        <User :size="20" aria-hidden="true" />
      </button>
      <button type="button" class="workspace-quick-add" aria-label="记一笔" @click="($event.currentTarget as HTMLElement).focus({ preventScroll: true }); emit('quickAdd')">
        <Plus :size="20" aria-hidden="true" /><span>记一笔</span>
      </button>
    </div>
  </header>
</template>
