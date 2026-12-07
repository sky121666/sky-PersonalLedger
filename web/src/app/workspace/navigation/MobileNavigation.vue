<script setup lang="ts">
import {
  uiWorkspaceDestination
} from '@/design-system/uiClasses'
import { computed, ref } from 'vue'
import { EllipsisVertical } from '@lucide/vue'
import { getNavigationItem, projectNavigation, type NavigationId } from './catalog'
import { navigationIcons } from './icons'
import { useSelectionIndicator } from '@/design-system/useSelectionIndicator'

const props = defineProps<{ pinned: NavigationId[]; activeId: NavigationId | null; menuOpen: boolean }>()
const emit = defineEmits<{ navigate: [id: NavigationId]; more: [event: MouseEvent] }>()
const projection = computed(() => projectNavigation(props.pinned, 'mobile', props.activeId))
const items = computed(() => projection.value.visible.map(getNavigationItem))
const navigation = ref<HTMLElement | null>(null)
const indicator = ref<HTMLElement | null>(null)
useSelectionIndicator(navigation, indicator, () => [props.activeId, projection.value.visible], '[aria-current="page"]')
</script>

<template>
  <nav aria-label="主导航" data-projection="mobile" class="workspace-mobile-nav">
    <div ref="navigation" role="group" aria-label="常用功能" class="workspace-nav-primary workspace-glass">
      <span ref="indicator" class="workspace-selection-marker" aria-hidden="true" hidden></span>
    <button v-for="item in items" :key="item.id" type="button" :class="uiWorkspaceDestination" :aria-current="activeId === item.id ? 'page' : undefined" @click="emit('navigate', item.id)">
      <component :is="navigationIcons[item.id]" :size="22" aria-hidden="true" /><span>{{ item.label }}</span>
    </button>
    </div>
    <button type="button" class="workspace-more" :class="[uiWorkspaceDestination, { 'is-active': menuOpen, 'has-current-page': projection.activeInMore }]" title="更多功能" aria-label="更多导航" :aria-description="projection.activeInMore ? '当前页面位于更多功能中' : undefined" :aria-expanded="menuOpen" aria-controls="workspace-functions" @click="emit('more', $event)">
      <EllipsisVertical :size="18" aria-hidden="true" />
      <span v-if="projection.activeInMore" class="workspace-current-dot" aria-hidden="true"></span>
    </button>
  </nav>
</template>
