<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch, defineAsyncComponent, type ComponentPublicInstance } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { TransactionDialog, TransactionDraftShelf } from '@/modules/transactions'
import WorkspaceHeader from './navigation/WorkspaceHeader.vue'
import PinnedRail from './navigation/PinnedRail.vue'
import MobileNavigation from './navigation/MobileNavigation.vue'
import FunctionMenu from './navigation/FunctionMenu.vue'
import { getActiveNavigationId, getNavigationItem, getNavigationItems, type NavigationId } from './navigation/catalog'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore } from '@/stores/theme'
import { useWorkspacePreferencesStore } from './workspacePreferences'
import { toast } from '@/composables/useToast'
import { provideStatisticsReadingPosition } from '@/modules/statistics'
import { provideOverlayViewportBottom } from '@/design-system/overlayViewport'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const theme = useThemeStore()
const preferences = useWorkspacePreferencesStore()
const clearReadingPosition = provideStatisticsReadingPosition()
const showQuickAdd = ref(false)
const showSmartEntry = ref(false)
const QuickEntryDialog = defineAsyncComponent(() => import('@/modules/ai').then(module => module.QuickEntryDialog))

function openSmartEntry() {
  showQuickAdd.value = false
  showSmartEntry.value = true
}

const quickEditId = ref<string | null>(null)
const content = ref<HTMLElement | null>(null)
const isMobile = ref(window.innerWidth < 768)
const mobileNavigation = ref<ComponentPublicInstance | null>(null)
provideOverlayViewportBottom(() => {
  const navigation = mobileNavigation.value?.$el
  return isMobile.value && navigation instanceof HTMLElement && navigation.getClientRects().length
    ? Math.max(12, window.innerHeight - navigation.getBoundingClientRect().top + 8) : 12
})
const menuOpen = ref(false)
const showNavigationSettings = ref(false)
const NavigationDisplayDialog = defineAsyncComponent(() => import('./navigation/NavigationDisplayDialog.vue'))
const navigationProjection = computed(() => isMobile.value ? 'mobile' as const : preferences.navigation.mode)
const preferenceFailed = ref(false)
let menuTrigger: HTMLElement | null = null
let navigationSettingsTrigger: HTMLElement | null = null
let disposed = false
const activeId = computed(() => getActiveNavigationId(typeof route.name === 'string' ? route.name : null))
const pageTransitionName = ref('page-continuity-forward')
let previousNavigationId = activeId.value
const canCustomize = computed(() => preferences.ready && !preferences.navigationIssue)
const preferenceMessage = computed(() => {
  if (preferences.navigationIssue === 'unsupported') return '导航偏好来自更高版本，原配置已保留，当前使用默认导航。'
  if (preferences.navigationIssue === 'invalid') return '导航偏好已损坏，当前使用默认导航。'
  return '导航偏好暂不可用，账本功能仍可使用。'
})

async function changeTheme() {
  if (theme.saving) return
  const result = await theme.toggle()
  if (result.status === 'conflict') toast.warning('其他标签页已更新外观，本次切换未覆盖新配置，请重试')
  else if (result.status === 'failed') toast.error(result.message)
}

watch(() => route.path, () => {
  const nextNavigationId = activeId.value
  const fromIndex = getNavigationItems().findIndex(item => item.id === previousNavigationId)
  const toIndex = getNavigationItems().findIndex(item => item.id === nextNavigationId)
  pageTransitionName.value = fromIndex >= 0 && toIndex >= 0 && toIndex < fromIndex
    ? 'page-continuity-back'
    : 'page-continuity-forward'
  previousNavigationId = nextNavigationId
  closeMenu(false)
  showNavigationSettings.value = false
  content.value?.scrollTo({ top: 0, left: 0, behavior: 'instant' })
}, { flush: 'post' })

async function loadPreferences() {
  const generation = auth.sessionGeneration
  preferenceFailed.value = false
  if (preferences.ready) {
    preferenceFailed.value = !preferences.reloadNavigation()
    return
  }
  try {
    preferences.attachStorage(localStorage)
    const loaded = await preferences.resolveOwner(generation)
    if (!disposed && auth.sessionGeneration === generation) preferenceFailed.value = !loaded || !!preferences.navigationIssue
  } catch {
    if (!disposed && auth.sessionGeneration === generation) preferenceFailed.value = true
  }
}

watch(() => auth.sessionGeneration, () => {
  clearReadingPosition()
  showNavigationSettings.value = false
  preferences.invalidateOwner()
  closeMenu(false)
  showQuickAdd.value = false
  showSmartEntry.value = false
  if (auth.isLoggedIn) void loadPreferences()
})

function checkMobile() {
  const mobile = window.innerWidth < 768
  if (mobile !== isMobile.value) closeMenu()
  isMobile.value = mobile
}

function handleStorage(event: StorageEvent) { preferences.handleStorage(event) }

function openMenu(event: MouseEvent) {
  if (menuOpen.value) return closeMenu()
  menuTrigger = event.currentTarget as HTMLElement
  menuOpen.value = true
}

function closeMenu(restoreFocus = true) {
  if (!menuOpen.value) return
  menuOpen.value = false
  if (restoreFocus) {
    void nextTick(() => {
      const trigger = menuTrigger?.isConnected ? menuTrigger : document.querySelector<HTMLElement>('[aria-controls="workspace-functions"]')
      trigger?.focus({ preventScroll: true })
    })
  }
}

async function restoreNavigation() {
  preferenceFailed.value = !await preferences.restoreNavigationDefaults()
  if (preferenceFailed.value) toast.error('默认导航恢复失败，原配置已保留，请重试')
}

async function handleFocus(event: FocusEvent) {
  const target = event.target as HTMLElement | null
  if (menuOpen.value && target && !target.closest('.workspace-function-layer') && target !== menuTrigger) closeMenu(false)
  if (!isMobile.value || !target || !content.value?.contains(target)) return
  // WebKit can focus a tabindex ancestor when clicking a button. Scrolling that
  // whole region moves the button between pointerdown and pointerup.
  if (!target.matches('button, a[href], input, select, textarea, summary, [role="button"], [role="combobox"], [role="menuitem"], [role="tab"]')) return
  await nextTick()
  if (document.activeElement !== target || !content.value?.contains(target)) return
  const nav = document.querySelector<HTMLElement>('.workspace-mobile-nav')
  if (!nav || !nav.getClientRects().length) return
  const bounds = target.getBoundingClientRect()
  const navBounds = nav.getBoundingClientRect()
  if (!navBounds.height || navBounds.top <= 0) return
  const limit = navBounds.top - 12
  // Keep focused controls clear of the bottom edge of the scrolling region.
  if (bounds.bottom > limit) {
    content.value.scrollBy({ top: bounds.bottom - limit, behavior: 'instant' })
  }
}

function handleMenuKey(event: KeyboardEvent) {
  if (!menuOpen.value || event.key !== 'Escape') return
  event.preventDefault()
  closeMenu()
}

function navigate(id: NavigationId) {
  const item = getNavigationItem(id)
  const changingPage = !!item.path && route.path !== item.path
  if (!changingPage && isMobile.value && !menuOpen.value && activeId.value === id) {
    // Reselect the active tab without replacing its query, filters or focus.
    content.value?.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    return
  }
  closeMenu(!changingPage)
  if (changingPage) void router.push(item.path!)
}

function customizeNavigation(event?: MouseEvent) {
  navigationSettingsTrigger = event?.currentTarget instanceof HTMLElement ? event.currentTarget : menuTrigger
  closeMenu(false)
  showNavigationSettings.value = true
}

function closeNavigationSettings() {
  showNavigationSettings.value = false
  void nextTick(() => {
    const trigger = navigationSettingsTrigger?.isConnected ? navigationSettingsTrigger : document.querySelector<HTMLElement>('[aria-controls="workspace-functions"]')
    trigger?.focus({ preventScroll: true })
  })
}

function openQuickAdd(editId: string | null = null) {
  quickEditId.value = editId
  showQuickAdd.value = true
}

async function changeMode() {
  const scrollTop = content.value?.scrollTop ?? 0
  try {
    await preferences.setNavigationMode(preferences.navigation.mode === 'top' ? 'rail' : 'top')
    closeMenu(false)
    await nextTick()
    content.value?.scrollTo({ top: scrollTop, behavior: 'instant' })
    document.querySelector<HTMLButtonElement>('.workspace-mode-toggle')?.focus({ preventScroll: true })
  } catch {
    toast.error('导航偏好未保存，请重试加载；其他标签可能已更新')
    preferenceFailed.value = true
  }
}

onMounted(() => {
  void loadPreferences()
  window.addEventListener('resize', checkMobile)
  window.addEventListener('storage', handleStorage)
  document.addEventListener('focusin', handleFocus)
  document.addEventListener('keydown', handleMenuKey)
})
onUnmounted(() => {
  disposed = true
  window.removeEventListener('resize', checkMobile)
  window.removeEventListener('storage', handleStorage)
  document.removeEventListener('focusin', handleFocus)
  document.removeEventListener('keydown', handleMenuKey)
  preferences.invalidateOwner()
})
</script>

<template>
  <div class="ledger-workspace" :aria-busy="!preferences.ready && !preferenceFailed" :inert="!preferences.ready && !preferenceFailed" :data-mode="isMobile ? 'mobile' : preferences.navigation.mode">
    <WorkspaceHeader
      v-if="!isMobile && preferences.navigation.mode === 'top'"
      :pinned="preferences.navigation.pinned" :active-id="activeId" :dark="theme.isDark" :menu-open="menuOpen" :can-customize="canCustomize"
      :theme-busy="theme.saving" @navigate="navigate" @more="openMenu" @mode="changeMode" @quick-add="openQuickAdd()" @theme="changeTheme"
    />
    <div class="workspace-body">
      <PinnedRail
        v-if="!isMobile && preferences.navigation.mode === 'rail'"
        :pinned="preferences.navigation.pinned" :active-id="activeId" :dark="theme.isDark" :menu-open="menuOpen" :can-customize="canCustomize"
        :theme-busy="theme.saving" @navigate="navigate" @more="openMenu" @mode="changeMode" @quick-add="openQuickAdd()" @theme="changeTheme"
      />
      <main ref="content" class="workspace-content scrollbar-hide" :class="{ 'mobile-content-safe': isMobile }">
        <div v-if="preferenceFailed" role="status" class="workspace-preference-notice">
          {{ preferenceMessage }}<button type="button" @click="loadPreferences">重试加载偏好</button>
          <button v-if="preferences.navigationIssue === 'invalid'" type="button" @click="restoreNavigation">恢复默认导航</button>
        </div>
        <TransactionDraftShelf v-if="preferences.ready" @resume="openQuickAdd" />
        <router-view v-slot="{ Component }">
          <Transition :name="pageTransitionName" mode="out-in">
            <component :is="Component" :key="route.path" v-on="route.name === 'appearance' ? { customizeNavigation } : {}" />
          </Transition>
        </router-view>
      </main>
    </div>
    <MobileNavigation
      ref="mobileNavigation" @quick-add="openQuickAdd()"
      v-if="isMobile" :inert="menuOpen" :pinned="preferences.navigation.pinned" :active-id="activeId" :menu-open="menuOpen"
      @navigate="navigate" @more="openMenu"
    />
    <FunctionMenu v-if="menuOpen" :mobile="isMobile" :dark="theme.isDark" :theme-busy="theme.saving" @theme="changeTheme" :active-id="activeId" :can-customize="canCustomize" @navigate="navigate" @customize="customizeNavigation" @close="closeMenu()" />
    <NavigationDisplayDialog v-if="showNavigationSettings" :projection="navigationProjection" :return-focus="navigationSettingsTrigger" @close="closeNavigationSettings" />
    <TransactionDialog v-model:visible="showQuickAdd" :edit-id="quickEditId" @success="showQuickAdd = false" @smart="openSmartEntry" />
    <QuickEntryDialog v-if="showSmartEntry" v-model:open="showSmartEntry" />
  </div>
  <p v-if="!preferences.ready && !preferenceFailed" class="workspace-loading" role="status">正在载入界面…</p>
</template>
