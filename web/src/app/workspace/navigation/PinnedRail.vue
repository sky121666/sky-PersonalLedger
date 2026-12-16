<script setup lang="ts">
import {
  uiWorkspaceDestination,
  uiWorkspaceIconButton,
  uiWorkspaceModeToggle
} from '@/design-system/uiClasses'
import { computed, ref } from 'vue'
import { Wallet, PanelTop, PanelLeftClose, PanelLeftOpen, Plus, Sun, Moon, Settings, Ellipsis } from '@lucide/vue'
import { getNavigationItem, projectNavigation, type NavigationId } from './catalog'
import { navigationIcons } from './icons'
import { useSelectionIndicator } from '@/design-system/useSelectionIndicator'

const props = defineProps<{ pinned: NavigationId[]; activeId: NavigationId | null; dark: boolean; menuOpen: boolean; canCustomize: boolean; themeBusy?: boolean }>()
const emit = defineEmits<{
  navigate: [id: NavigationId]
  more: [event: MouseEvent]
  mode: []
  quickAdd: []
  theme: []
}>()
const expanded = ref(false)
const projection = computed(() => projectNavigation(props.pinned, 'rail', props.activeId))
const items = computed(() => projection.value.visible.map(getNavigationItem))
const navigation = ref<HTMLElement | null>(null)
const indicator = ref<HTMLElement | null>(null)
useSelectionIndicator(navigation, indicator, () => [props.activeId, projection.value.visible], '[aria-current="page"]')
</script>

<template>
  <aside aria-label="钉住侧栏" class="workspace-rail workspace-glass" :class="{ 'is-expanded': expanded }">
    <div v-if="expanded" class="workspace-rail-brand"><span class="workspace-brand-icon"><Wallet :size="20" aria-hidden="true" /></span><span>Personal Ledger</span></div>
    <button type="button" class="workspace-rail-add" aria-label="记一笔" @click="($event.currentTarget as HTMLElement).focus({ preventScroll: true }); emit('quickAdd')"><Plus :size="22" aria-hidden="true" /><span v-if="expanded">记一笔</span></button>
    <nav ref="navigation" aria-label="主导航" data-projection="rail" class="workspace-rail-nav">
      <span ref="indicator" class="workspace-selection-marker" aria-hidden="true" hidden></span>
      <button
        v-for="item in items" :key="item.id" type="button" :class="uiWorkspaceDestination"
        :title="item.label" :aria-label="item.label" :aria-current="activeId === item.id ? 'page' : undefined"
        @click="emit('navigate', item.id)"
      >
        <component :is="navigationIcons[item.id]" :size="21" aria-hidden="true" />
        <span :class="expanded ? '' : 'workspace-rail-tooltip'">{{ item.label }}</span>
      </button>
      <button type="button" class="workspace-more" :class="[uiWorkspaceDestination, { 'is-active': menuOpen, 'has-current-page': projection.activeInMore }]" title="更多功能" aria-label="打开更多导航" :aria-description="projection.activeInMore ? '当前页面位于更多功能中' : undefined" :aria-expanded="menuOpen" aria-controls="workspace-functions" @click="emit('more', $event)">
        <Ellipsis :size="20" aria-hidden="true" /><span :class="expanded ? '' : 'workspace-rail-tooltip'">{{ expanded ? '更多' : '更多功能' }}</span>
        <span v-if="projection.activeInMore" class="workspace-current-dot" aria-hidden="true"></span>
      </button>
    </nav>
    <div class="workspace-rail-tools">
      <button type="button" :class="uiWorkspaceIconButton" aria-label="设置" title="设置" :aria-current="activeId === 'settings' ? 'page' : undefined" @click="emit('navigate', 'settings')"><Settings :size="19" aria-hidden="true" /></button>
      <button type="button" :class="uiWorkspaceIconButton" :disabled="themeBusy" :aria-busy="themeBusy" :aria-label="dark ? '切换到浅色模式' : '切换到深色模式'" :title="dark ? '浅色模式' : '深色模式'" @click="emit('theme')"><component :is="dark ? Sun : Moon" :size="20" aria-hidden="true" /></button>
      <button type="button" :class="uiWorkspaceModeToggle" :disabled="!canCustomize" aria-label="切换到顶部导航" title="切换到顶部导航" @click="emit('mode')"><PanelTop :size="20" aria-hidden="true" /></button>
      <button type="button" :class="uiWorkspaceIconButton" :aria-label="expanded ? '收起侧边栏' : '展开侧边栏'" :title="expanded ? '收起侧边栏' : '展开侧边栏'" :aria-expanded="expanded" @click="expanded = !expanded"><component :is="expanded ? PanelLeftClose : PanelLeftOpen" :size="20" aria-hidden="true" /></button>
    </div>
  </aside>
</template>
