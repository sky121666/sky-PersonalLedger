import { customProperties } from '@/design-system/themes/customPalette'
import { computed, onScopeDispose, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  APPEARANCE_KEY, commitAppearancePreferences, readAppearancePreferences,
  type AppearanceReadResult, type AppearanceWriteResult,
} from '@/platform/storage/appearancePreferences'
import type { AppearancePreference, ThemeMode } from '@/design-system/themes/contract'
import { isThemeId } from '@/design-system/themes/registry'
import { resolveAppearance } from '@/design-system/themes/resolve'

export type ThemePreference = ThemeMode

export const useThemeStore = defineStore('theme', () => {
  const appearance = ref<AppearancePreference>({ themeId: 'classic', mode: 'system' })
  const custom = computed(() => appearance.value.custom)
  let overrides: Record<string, string> = {}
  const preference = computed(() => appearance.value.mode)
  const themeId = computed(() => appearance.value.themeId)
  const appearanceRevision = ref<string | null>(null)
  const appearanceStatus = ref<AppearanceReadResult['status']>('missing')
  const systemDark = ref(false)
  const saving = ref(false)
  const resolved = computed(() => resolveAppearance(appearance.value, systemDark.value))
  const isDark = computed(() => resolved.value.scheme === 'dark')
  const appearanceIssue = computed(() => appearanceStatus.value === 'valid' || appearanceStatus.value === 'missing'
    ? resolved.value.issue : appearanceStatus.value)
  const canSave = computed(() => appearanceStatus.value === 'valid' || appearanceStatus.value === 'missing')
  let media: MediaQueryList | null = null
  let listening = false
  let disposed = false, revision = 0
  let transition: ViewTransition | null = null

  function applyTheme(manual = false) {
    const root = document.documentElement, ticket = ++revision, dark = isDark.value, selectedTheme = resolved.value.themeId
    const update = () => {
      // A skipped transition can still invoke its callback after a newer choice.
      if (ticket !== revision) return
      root.classList.toggle('dark', dark)
      root.style.colorScheme = dark ? 'dark' : 'light'
      root.setAttribute('data-ledger-theme', selectedTheme)
      root.setAttribute('data-ledger-scheme', dark ? 'dark' : 'light')
      const next = customProperties(custom.value, dark ? 'dark' : 'light')
      for (const key of Object.keys(overrides)) {
        if (!(key in next)) root.style.removeProperty(key)
      }
      for (const [key, color] of Object.entries(next)) root.style.setProperty(key, color)
      overrides = next
      const chrome = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
      if (chrome) {
        const canvas = getComputedStyle(root).getPropertyValue('--ledger-canvas').trim()
        if (canvas) chrome.content = canvas
      }
    }
    transition?.skipTransition()
    root.classList.add('theme-switching')
    if (manual && document.startViewTransition && document.visibilityState !== 'hidden' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      try {
        const current = document.startViewTransition(update)
        transition = current
        void current.ready.catch(() => {})
        void current.finished.catch(() => {}).then(() => {
          if (transition === current) {
            transition = null
            root.classList.remove('theme-switching')
          }
        })
        return
      } catch { /* Keep theme selection usable when snapshots are unavailable. */ }
    }
    transition = null
    update()
    // Resolve all colors while component transitions are disabled.
    void root.offsetWidth
    root.classList.remove('theme-switching')
  }

  function systemChanged() {
    systemDark.value = media?.matches ?? false
    if (preference.value === 'system') applyTheme()
  }
  function acceptRead(read: AppearanceReadResult, manual = false) {
    appearanceRevision.value = read.revision
    appearanceStatus.value = read.status
    appearance.value = { ...read.preference }
    applyTheme(manual)
  }
  function loadAppearance() {
    let read: AppearanceReadResult
    try { read = readAppearancePreferences(localStorage) }
    catch { read = { status: 'unavailable', preference: { themeId: 'classic', mode: 'system' }, revision: null, raw: null } }
    acceptRead(read)
  }
  function storageChanged(event: StorageEvent) {
    if (event.key !== 'theme' && event.key !== APPEARANCE_KEY && event.key !== null) return
    try { if (event.storageArea && event.storageArea !== localStorage) return }
    catch { return }
    loadAppearance()
  }

  function init() {
    media?.removeEventListener('change', systemChanged)
    media = window.matchMedia('(prefers-color-scheme: dark)')
    systemDark.value = media.matches
    media.addEventListener('change', systemChanged)
    if (!listening) {
      window.addEventListener('storage', storageChanged)
      listening = true
    }
    loadAppearance()
  }

  async function applyAppearance(value: AppearancePreference, expectedRevision: string | null): Promise<AppearanceWriteResult> {
    if (saving.value) return { status: 'failed', message: '正在保存外观，请稍候' }
    saving.value = true
    try {
      const storage = localStorage
      const result = await commitAppearancePreferences(storage, value, expectedRevision)
      if (disposed) return result
      if (result.status === 'saved') {
        const latest = readAppearancePreferences(storage)
        acceptRead(latest, true)
        if (latest.status !== 'valid' || latest.revision !== result.envelope.revision) {
          return { status: 'conflict', revision: latest.revision, reason: 'stale' }
        }
      } else if (result.status === 'conflict') loadAppearance()
      return result
    } catch {
      return { status: 'failed', message: '浏览器存储暂不可用，原配置和当前预览已保留' }
    } finally {
      saving.value = false
    }
  }
  async function setPreference(value: ThemePreference): Promise<AppearanceWriteResult> {
    if (!isThemeId(themeId.value)) {
      return { status: 'failed', message: '当前配色来自其他版本，请先在外观设置中明确选择配色' }
    }
    return applyAppearance({ ...appearance.value, mode: value }, appearanceRevision.value)
  }
  function toggle() { return setPreference(isDark.value ? 'light' : 'dark') }

  onScopeDispose(() => {
    disposed = true
    revision++
    transition?.skipTransition()
    document.documentElement.classList.remove('theme-switching')
    for (const key of Object.keys(overrides)) document.documentElement.style.removeProperty(key)
    media?.removeEventListener('change', systemChanged)
    if (listening) window.removeEventListener('storage', storageChanged)
  })

  return {
    isDark, preference, themeId, custom, systemDark, appearanceRevision, appearanceStatus, appearanceIssue, saving, canSave,
    init, reload: loadAppearance, setPreference, toggle, applyAppearance,
  }
})
