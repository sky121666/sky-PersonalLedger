<script setup lang="ts">
import {
  uiFinanceCard
} from '@/design-system/uiClasses'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Check, ChevronRight, House, PanelLeft, Wallet } from '@lucide/vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import HomePresetPicker from './home/HomePresetPicker.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import { useThemeStore, type ThemePreference } from '@/stores/theme'
import { useWorkspacePreferencesStore } from './workspacePreferences'
import { toast } from '@/composables/useToast'
import { THEMES, getTheme, isThemeId } from '@/design-system/themes/registry'
import { resolveAppearance } from '@/design-system/themes/resolve'
import CustomPaletteEditor from './CustomPaletteEditor.vue'
import { customProperties, samePalette, type CustomPalette } from '@/design-system/themes/customPalette'
import type { AppearancePreference } from '@/design-system/themes/contract'

const router = useRouter()
const route = useRoute()
const emit = defineEmits<{ customizeNavigation: [event: MouseEvent] }>()
const theme = useThemeStore()
const preferences = useWorkspacePreferencesStore()
const homeDisplayEntry = ref<HTMLButtonElement | null>(null)
const openingHome = ref(false)
const canCustomize = computed(() => preferences.ready && !preferences.navigationIssue)
const modes: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: '浅色' }, { value: 'dark', label: '深色' }, { value: 'system', label: '跟随系统' },
]
const currentValue = (): AppearancePreference => ({ themeId: theme.themeId, mode: theme.preference, custom: theme.custom })
const baseline = ref<AppearancePreference>(currentValue())
const draft = ref<AppearancePreference>(currentValue())
const baselineRevision = ref(theme.appearanceRevision)
const saveError = ref('')
const externalChange = ref(false)
const editorKey = ref(0)
const invalidColor = ref(false)
const dirty = computed(() => invalidColor.value || draft.value.themeId !== baseline.value.themeId ||
  draft.value.mode !== baseline.value.mode || !samePalette(draft.value.custom, baseline.value.custom))
const preview = computed(() => resolveAppearance(draft.value, theme.systemDark))
const previewColors = computed(() => customProperties(draft.value.custom, preview.value.scheme))
const previewName = computed(() => getTheme(preview.value.themeId)?.name)
const canApply = computed(() => dirty.value && !invalidColor.value && isThemeId(draft.value.themeId) && theme.canSave && !externalChange.value && !theme.saving)
const issueMessage = computed(() => {
  if (theme.appearanceIssue === 'invalid') return '外观记录无法读取，原记录已保留。当前显示兼容外观，暂不能覆盖保存。'
  if (theme.appearanceIssue === 'unsupported') return '外观记录来自更高版本，原记录已保留。当前显示兼容外观，暂不能覆盖保存。'
  if (theme.appearanceIssue === 'unavailable') return '浏览器存储暂不可用，原记录已保留。请恢复存储权限后重新读取。'
  if (theme.appearanceIssue === 'unknown-theme') return '当前配色来自其他版本，原主题 ID 已保留。请选择一种受支持的配色后应用。'
  return ''
})
function selectColors(custom: CustomPalette) {
  draft.value = { ...draft.value, custom }
  saveError.value = ''
}
function resetPreview() {
  editorKey.value++
  invalidColor.value = false
  baseline.value = currentValue()
  draft.value = { ...baseline.value }
  baselineRevision.value = theme.appearanceRevision
  externalChange.value = false
  saveError.value = ''
}
function selectTheme(themeId: string) {
  draft.value = { ...draft.value, themeId }
  saveError.value = ''
}
function selectMode(mode: string) {
  if (mode !== 'light' && mode !== 'dark' && mode !== 'system') return
  draft.value = { ...draft.value, mode }
  saveError.value = ''
}
async function applyPreview() {
  if (!canApply.value) return
  saveError.value = ''
  const result = await theme.applyAppearance({ ...draft.value }, baselineRevision.value)
  if (result.status === 'saved') {
    resetPreview()
    toast.success('外观已应用')
  } else if (result.status === 'conflict') {
    externalChange.value = true
    saveError.value = result.reason === 'stale'
      ? '外观配置已更新，当前预览已保留。载入最新外观后再选择并应用。'
      : '存储记录已变化且暂不可覆盖，原记录和当前预览已保留。'
  } else saveError.value = result.message
}
function reloadAppearance() {
  theme.reload()
  if (!dirty.value) resetPreview()
}
watch(() => [theme.appearanceRevision, theme.themeId, theme.preference, theme.custom, theme.appearanceIssue, theme.saving], () => {
  if (theme.saving) return
  if (!dirty.value) resetPreview()
  else if (baselineRevision.value !== theme.appearanceRevision) externalChange.value = true
}, { flush: 'sync' })
async function selectNavigation(value: string) {
  if (!canCustomize.value || (value !== 'rail' && value !== 'top')) return
  try { await preferences.setNavigationMode(value) } catch { toast.error('导航偏好未保存，请重新加载后重试') }
}
async function openHomeDisplay() {
  if (!preferences.ready || openingHome.value) return
  openingHome.value = true
  try {
    // Keep one appearance entry in history and restore focus when returning.
    await router.replace({ query: { ...route.query, focus: 'home-display' }, hash: route.hash })
    if (route.path === '/appearance') await router.push({ path: '/', query: { edit: 'display', from: 'appearance' } })
  } finally { openingHome.value = false }
}
onMounted(async () => {
  if (route.query.focus !== 'home-display') return
  const query = { ...route.query }
  delete query.focus
  await router.replace({ query, hash: route.hash })
  await nextTick()
  homeDisplayEntry.value?.focus({ preventScroll: true })
})
</script>

<template>
  <FinancePage title="外观设置" back-label="返回设置" @back="router.push('/settings')">
    <form :class="uiFinanceCard" class="appearance-form" :aria-busy="theme.saving" @submit.prevent="applyPreview">
      <h2 id="appearance-theme-title" class="text-sm font-semibold">配色与明暗</h2>
      <p class="appearance-description">先预览，应用后生效。</p>
      <div class="appearance-theme-options" role="group" aria-label="配色主题">
        <button v-for="option in THEMES" :key="option.id" type="button" class="appearance-theme-option"
          :aria-label="option.name" :aria-pressed="draft.themeId === option.id" :disabled="theme.saving" @click="selectTheme(option.id)">
          <span class="appearance-theme-thumb" :data-ledger-theme="option.id" :data-ledger-scheme="preview.scheme" aria-hidden="true">
            <i class="mini-sidebar"></i><i class="mini-heading"></i><i class="mini-panel"></i><i class="mini-lines"></i>
          </span>
          <span v-if="draft.themeId === option.id" class="appearance-check" aria-hidden="true"><Check :size="13" /></span>
          <span class="appearance-theme-label">{{ option.name }}</span>
        </button>
      </div>
      <div class="appearance-setting">
        <span class="appearance-setting-label">明暗模式</span>
        <SelectionControl :model-value="draft.mode" :disabled="theme.saving" :options="modes" label="明暗模式" @update:model-value="selectMode" />
      </div>
      <CustomPaletteEditor :key="editorKey" :palette="draft.custom" :disabled="theme.saving"
        @change="selectColors" @invalid="invalidColor = $event" />
      <div class="appearance-preview" :style="previewColors" :data-ledger-theme="preview.themeId" :data-ledger-scheme="preview.scheme" aria-label="外观局部预览">
        <div class="appearance-preview-header"><Wallet :size="17" aria-hidden="true" /><strong role="status">{{ draft.custom?.enabled ? '自定义配色' : previewName }} · {{ preview.scheme === 'dark' ? '深色' : '浅色' }}</strong><span>示意数据</span></div>
        <div class="appearance-preview-main">
          <span>本月结余</span><strong class="font-nums">¥2,180.00</strong>
          <div class="appearance-preview-amounts font-nums"><span>收入 +¥8,400</span><span>支出 −¥6,220</span></div>
        </div>
        <div class="appearance-preview-footer">
          <div class="appearance-preview-recent font-nums"><span>薪资 +¥8,400</span><span>餐饮 −¥68</span></div>
          <span class="appearance-preview-action">记一笔</span>
        </div>
      </div>
      <div v-if="issueMessage" role="status" class="appearance-notice">
        <p>{{ issueMessage }}</p>
        <button v-if="theme.appearanceIssue === 'unavailable'" type="button" class="finance-button is-subtle" @click="reloadAppearance">重新读取外观</button>
      </div>
      <div v-if="externalChange || saveError" role="alert" class="appearance-error">
        <p>{{ saveError || '外观配置已更新，当前预览已保留。请载入最新外观后再应用。' }}</p>
        <button v-if="externalChange" type="button" class="finance-button is-subtle" :disabled="theme.saving" @click="resetPreview">载入最新外观</button>
      </div>
      <div class="appearance-actions">
        <button type="button" class="finance-button is-subtle" :disabled="!dirty || theme.saving" @click="resetPreview">取消预览</button>
        <button :aria-busy="theme.saving" type="submit" class="finance-button is-primary" :disabled="!canApply">{{ theme.saving ? '正在应用…' : '应用外观' }}</button>
      </div>
    </form>
    <section :class="uiFinanceCard" aria-labelledby="appearance-display-title">
      <h2 id="appearance-display-title" class="text-sm font-semibold">首页与导航</h2>
      <HomePresetPicker v-if="preferences.ready && preferences.homePreset" />
      <button ref="homeDisplayEntry" type="button" class="appearance-entry" aria-label="首页卡片" :disabled="!preferences.ready || openingHome" @click="openHomeDisplay">
        <House :size="18" aria-hidden="true" /><span><strong>首页卡片</strong><small>选择卡片，调整顺序和大小</small></span><ChevronRight :size="16" aria-hidden="true" />
      </button>
      <button type="button" class="appearance-entry" aria-label="常用导航" :disabled="!canCustomize" @click="emit('customizeNavigation', $event)">
        <PanelLeft :size="18" aria-hidden="true" /><span><strong>常用导航</strong><small>选择常用入口，调整显示顺序</small></span><ChevronRight :size="16" aria-hidden="true" />
      </button>
      <div class="appearance-setting">
        <span class="appearance-setting-label"><PanelLeft :size="18" />桌面导航</span>
        <SelectionControl :model-value="preferences.navigation.mode" :disabled="!canCustomize" label="桌面导航方式"
          :options="[{ value: 'rail', label: '侧栏' }, { value: 'top', label: '顶部' }]" @update:model-value="selectNavigation" />
      </div>
      <p v-if="!canCustomize" role="status" class="finance-muted mt-2">导航偏好尚不可用，请使用页面顶部的偏好重试入口。</p>
      <p class="appearance-display-note">手机使用底部导航；卡片大小和顺序可分别调整。</p>
    </section>
  </FinancePage>
</template>

<style scoped>
.appearance-description { margin-top: 8px; font-size: 13px; line-height: 1.6; color: var(--ledger-text-secondary); }
.appearance-theme-options { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 14px; margin: 22px 0 20px; }
.appearance-theme-option { min-width: 0; position: relative; border: 1px solid var(--ledger-line); border-radius: var(--ledger-card-radius); padding: 5px; text-align: left; background: var(--ledger-surface); transition: border-color var(--ledger-motion-selection) var(--ledger-ease-standard); }
.appearance-theme-option[aria-pressed="true"] { outline: 2px solid var(--ledger-action); outline-offset: 2px; }
.appearance-theme-option:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 4px; }
.appearance-theme-option:disabled { cursor: wait; opacity: .65; }
.appearance-theme-thumb { display: block; position: relative; height: 104px; overflow: hidden; border-radius: var(--ledger-control-radius); background: var(--ledger-canvas); }
.appearance-theme-thumb i { position: absolute; display: block; border-radius: 5px; }
.mini-sidebar { left: 8%; top: 12%; bottom: 12%; width: 16%; background: var(--ledger-surface); }
.mini-heading { top: 14%; left: 30%; width: 48%; height: 5%; background: var(--ledger-text-secondary); }
.mini-panel { left: 30%; right: 8%; top: 29%; height: 39%; background: var(--ledger-surface-raised); box-shadow: var(--ledger-shadow-card); }
.mini-panel::after { content: ""; position: absolute; left: 15%; top: 33%; width: 45%; height: 8px; border-radius: 3px; background: var(--ledger-action); }
.mini-lines { top: 76%; left: 30%; width: 54%; height: 6%; background: var(--ledger-line); }
.appearance-theme-label { display: flex; min-height: 38px; align-items: center; padding: 4px 7px; font-size: 13px; }
.appearance-check { position: absolute; display: grid; place-items: center; top: 11px; right: 11px; width: 19px; height: 19px; border-radius: 50%; background: var(--ledger-action); color: var(--ledger-text-on-action); }
.appearance-preview { padding: 18px; border-radius: var(--ledger-card-radius); color: var(--ledger-text); background: var(--ledger-canvas); }
.appearance-preview-header { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 16px; }
.appearance-preview-header strong { font-size: 13px; font-weight: 600; }
.appearance-preview-header > span { margin-left: auto; font-size: 11px; color: var(--ledger-text-secondary); }
.appearance-preview-main { display: grid; gap: 9px; padding: 18px; border-radius: var(--ledger-card-radius); color: var(--ledger-palette-white); background: linear-gradient(116deg,var(--ledger-flow-start),var(--ledger-flow-end)); }
.appearance-preview-main > span { font-size: 12px; }
.appearance-preview-main > strong { font-size: clamp(24px,5vw,30px); line-height: 1.2; font-weight: 650; letter-spacing: -.025em; }
.appearance-preview-header svg { color: var(--ledger-action); }
.appearance-preview-amounts,.appearance-preview-recent,.appearance-preview-footer { display: flex; flex-wrap: wrap; gap: 6px 18px; align-items: center; font-size: 13px; font-weight: 500; }
.appearance-preview-amounts span:first-child { color: var(--ledger-flow-income); }
.appearance-preview-amounts span:last-child { color: var(--ledger-flow-expense); }
.appearance-preview-recent span:first-child { color: var(--ledger-income); }
.appearance-preview-recent span:last-child { color: var(--ledger-expense); }
.appearance-preview-footer { margin-top: 14px; justify-content: space-between; }
.appearance-preview-action { display: inline-flex; align-items: center; min-height: 34px; padding: 0 14px; border-radius: var(--ledger-control-radius); color: var(--ledger-text-on-action); background: var(--ledger-action); }
.appearance-notice,.appearance-error { margin-top: 16px; padding: 12px; border-radius: var(--ledger-control-radius); font-size: 13px; line-height: 1.7; }
.appearance-notice { background: var(--ledger-info-surface); color: var(--ledger-info-text); }
.appearance-error { background: var(--ledger-error-surface); color: var(--ledger-error-text); }
.appearance-notice button,.appearance-error button { margin-top: 8px; }
.appearance-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; margin-top: 20px; }
.appearance-setting { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 18px 0; border-top: 1px solid var(--fp-line); }
.appearance-setting-label { display: flex; align-items: center; gap: 10px; font-size: 14px; font-weight: 500; }
.appearance-setting-label svg { color: var(--fp-secondary); }
.appearance-entry { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 68px; padding: 18px 0; text-align: left; border-top: 1px solid var(--fp-line); }
.appearance-entry:first-of-type { margin-top: 18px; }
.appearance-entry > svg { flex: none; color: var(--fp-secondary); }
.appearance-entry > span { flex: 1; min-width: 0; }
.appearance-entry strong { display: block; font-size: 14px; font-weight: 500; }
.appearance-entry small { display: block; margin-top: 5px; font-size: 12px; line-height: 1.6; color: var(--fp-secondary); }
.appearance-entry:hover strong { color: var(--fp-blue); }
.appearance-entry:disabled { opacity: .5; cursor: not-allowed; }
.appearance-entry:focus-visible { outline: 2px solid var(--fp-blue); outline-offset: 4px; border-radius: 8px; }
.appearance-display-note { margin: 0; font-size: 12px; line-height: 1.7; color: var(--fp-secondary); }
@media (max-width:767px) {
  .appearance-theme-options { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; }
  .appearance-theme-thumb { height: 78px; }
  .appearance-theme-label { padding: 2px 4px; font-size: 12px; }
  .appearance-setting-label { font-size: 13px; }
  .appearance-setting { gap: 8px; }
}
@media (max-width:390px) {
  .appearance-form > .appearance-setting { flex-wrap: wrap; }
}
@media (prefers-reduced-motion:reduce) {
  .appearance-theme-option { transition: none; }
}
</style>
