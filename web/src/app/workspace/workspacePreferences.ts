import { computed, ref } from 'vue'
import type { HomePreset } from '@/contracts/generated/model'
import { homePresetLayout, isHomePreset } from './home/presets'
import { defineStore } from 'pinia'
import { authApi } from '@/platform/session/api'
import { useAuthStore } from '@/stores/auth'
import {
  DEFAULT_NAVIGATION,
  cloneHomeLayout,
  cloneNavigation,
  createAccountWidget,
  createPreferenceKey,
  readPreferences,
  recoverInvalidNavigation,
  recoverInvalidHome,
  writePreferences,
  type NavigationPreferences,
  type PreferenceScope,
  type PreferenceStorage,
} from './home/preferences'
import {
  createDefaultHomeLayout,
  getWidgetDefinition,
  normalizeHomeLayout,
  type HomeLayout,
  type WidgetInstance,
  type WidgetKind,
  type WidgetSize,
  type ViewportKind,
} from './home/model'
import { normalizePinnedIds } from './navigation/catalog'
import { retainDisplayWidgets } from './home/display'
import { withStorageWriteLock } from '@/platform/storage/writeLock'

type Draft = HomeLayout
type CommitResult = { status: 'saved' } | { status: 'conflict' } | { status: 'failed' }

function cloneWidgets(layout: HomeLayout): HomeLayout { return cloneHomeLayout(layout) }

function defaultLayout(): HomeLayout { return createDefaultHomeLayout() }

function normalizeDraft(layout: HomeLayout): HomeLayout {
  const result = normalizeHomeLayout(layout)
  if (!result.ok) throw new Error(`invalid home layout: ${result.issues.join(', ')}`)
  return result.value
}

function moveId(ids: string[], id: string, offset: number): string[] {
  const from = ids.indexOf(id)
  if (from < 0) throw new Error('widget not found')
  const to = Math.max(0, Math.min(ids.length - 1, from + offset))
  if (from === to) return [...ids]
  const next = [...ids]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

function syncOrders(layout: HomeLayout): HomeLayout {
  for (const viewport of ['desktop', 'mobile'] as const) {
    const known = new Set(layout.widgets.map(widget => widget.id))
    const kept = layout.orders[viewport].filter(id => known.has(id))
    for (const widget of layout.widgets) if (!kept.includes(widget.id)) kept.push(widget.id)
    layout.orders[viewport] = kept
  }
  return layout
}

export const useWorkspacePreferencesStore = defineStore('workspacePreferences', () => {
  const storage = ref<PreferenceStorage | null>(null)
  const owner = ref<number | null>(null)
  const scope = ref<PreferenceScope | null>(null)
  const ready = ref(false)
  const committed = ref<HomeLayout | null>(null)
  const draft = ref<Draft | null>(null)
  const homeEditOrigin = ref<'appearance' | null>(null)
  const undoStack = ref<Draft[]>([])
  const displayMemory = ref<HomeLayout | null>(null)
  const displayUndoStack = ref<(HomeLayout | null)[]>([])
  const homeIssue = ref<'invalid' | 'unsupported' | 'unavailable' | null>(null)
  const recoverHomeOnCommit = ref(false)
  const recoveryUndoStack = ref<boolean[]>([])
  const homeRevision = ref<string | null>(null)
  const navigation = ref<NavigationPreferences>(cloneNavigation(DEFAULT_NAVIGATION))
  const navigationRevision = ref<string | null>(null)
  const navigationIssue = ref<'invalid' | 'unsupported' | 'unavailable' | null>(null)
  const viewport = ref<ViewportKind>('desktop')
  const ownerRequest = ref(0)
  const homePreset = ref<HomePreset | null>(null)
  const savingPreset = ref(false)
  const overriddenRevision = ref<string | null>(null)
  const usesCustomHome = computed(() => homeRevision.value !== null &&
    (!homePreset.value || overriddenRevision.value !== homeRevision.value))
  const activeHome = computed(() => usesCustomHome.value && committed.value
    ? committed.value : homePresetLayout(homePreset.value ?? 'overview'))
  const editing = computed(() => draft.value !== null)
  const dirty = computed(() => editing.value)
  const home = computed<HomeLayout>(() => draft.value ?? activeHome.value)

  function attachStorage(value: PreferenceStorage) { storage.value = value }
  function setViewport(value: ViewportKind) { viewport.value = value }
  function clearDisplayMemory() { displayMemory.value = null; displayUndoStack.value = [] }

  function clearMemory() {
    owner.value = null
    scope.value = null
    ready.value = false
    committed.value = null
    homePreset.value = null
    savingPreset.value = false
    overriddenRevision.value = null
    draft.value = null
    homeEditOrigin.value = null
    undoStack.value = []
    clearDisplayMemory()
    homeIssue.value = null; recoverHomeOnCommit.value = false; recoveryUndoStack.value = []
    homeRevision.value = null
    navigation.value = cloneNavigation(DEFAULT_NAVIGATION)
    navigationRevision.value = null
    navigationIssue.value = null
  }

  function invalidateOwner() {
    ownerRequest.value += 1
    clearMemory()
  }

  async function resolveOwner(sessionGeneration: number) {
    const request = ++ownerRequest.value
    const auth = useAuthStore()
    if (auth.sessionGeneration !== sessionGeneration) return false
    let profile: Awaited<ReturnType<typeof authApi.getProfile>>
    try { profile = await authApi.getProfile() } catch { return false }
    if (request !== ownerRequest.value || auth.sessionGeneration !== sessionGeneration) return false
    if (!Number.isSafeInteger(profile.id) || profile.id <= 0) return false
    const targetStorage = storage.value ?? localStorage
    const nextScope: PreferenceScope = { apiBase: '/api/v1', userId: profile.id }
    const homeRead = readPreferences(targetStorage, nextScope, 'home')
    const navRead = readPreferences(targetStorage, nextScope, 'navigation')
    homePreset.value = isHomePreset(profile.home_preset) ? profile.home_preset : null
    savingPreset.value = false
    overriddenRevision.value = null
    if (homePreset.value && homeRead.status === 'valid') {
      try { overriddenRevision.value = targetStorage.getItem(accountLayoutKey(nextScope)) }
      catch { /* Keep the custom layout if storage becomes unavailable. */ }
    }
    owner.value = profile.id
    scope.value = nextScope
    committed.value = homeRead.status === 'valid' ? cloneHomeLayout(homeRead.envelope.value) : defaultLayout()
    homeRevision.value = homeRead.status === 'valid' ? homeRead.envelope.revision : null
    homeIssue.value = homeRead.status === 'valid' || homeRead.status === 'missing' ? null : homeRead.status
    navigation.value = navRead.status === 'valid' ? cloneNavigation(navRead.envelope.value) : cloneNavigation(DEFAULT_NAVIGATION)
    navigationRevision.value = navRead.status === 'valid' ? navRead.envelope.revision : null
    navigationIssue.value = navRead.status === 'valid' || navRead.status === 'missing' ? null : navRead.status
    ready.value = true
    return true
  }

  // Opting into the account preset temporarily hides only this revision of
  // the local layout. A later manual edit automatically takes precedence.
  function accountLayoutKey(target: PreferenceScope) {
    return createPreferenceKey(target, 'home') + ':use-account'
  }

  async function chooseHomePreset(
    preset: HomePreset,
    save: (preset: HomePreset) => Promise<{ id: number; home_preset?: HomePreset }>,
  ) {
    if (!ready.value || !scope.value || !homePreset.value || !isHomePreset(preset) || savingPreset.value || editing.value) return 'busy'
    const request = ownerRequest.value
    const generation = useAuthStore().sessionGeneration
    const target = scope.value
    const revision = homeRevision.value
    const current = () => request === ownerRequest.value && generation === useAuthStore().sessionGeneration
    savingPreset.value = true
    try {
      const result = await save(preset)
      if (!current()) return 'stale'
      if (result.id !== target.userId || result.home_preset !== preset) return 'failed'
      homePreset.value = preset
      if (editing.value || revision !== homeRevision.value) return 'custom'
      if (revision) {
        try { (storage.value ?? localStorage).setItem(accountLayoutKey(target), revision) }
        catch { return 'custom' }
        overriddenRevision.value = revision
      }
      return 'saved'
    } catch { return current() ? 'failed' : 'stale' }
    finally { if (request === ownerRequest.value) savingPreset.value = false }
  }

  function useCustomHome() {
    if (!scope.value || savingPreset.value || editing.value || !homeRevision.value) return false
    try { (storage.value ?? localStorage).removeItem(accountLayoutKey(scope.value)) }
    catch { return false }
    overriddenRevision.value = null
    return true
  }

  function beginEdit() {
    if (!ready.value) throw new Error('owner not resolved')
    draft.value = cloneWidgets(activeHome.value)
    homeEditOrigin.value = null
    undoStack.value = []; recoveryUndoStack.value = []; recoverHomeOnCommit.value = false
    clearDisplayMemory()
  }

  function setHomeEditOrigin(origin: 'appearance') {
    if (!draft.value) throw new Error('not editing')
    homeEditOrigin.value = origin
  }

  function remember() {
    if (!draft.value) throw new Error('not editing')
    undoStack.value.push(cloneWidgets(draft.value)); recoveryUndoStack.value.push(recoverHomeOnCommit.value)
    displayUndoStack.value.push(displayMemory.value ? cloneWidgets(displayMemory.value) : null)
  }

  function cancelEdit() {
    draft.value = null
    homeEditOrigin.value = null
    undoStack.value = []; recoveryUndoStack.value = []; recoverHomeOnCommit.value = false
    clearDisplayMemory()
  }

  function replaceDraft(layout: HomeLayout) {
    if (!draft.value) throw new Error('not editing')
    const next = normalizeDraft(layout)
    remember()
    draft.value = next
  }

  function undoEdit() {
    const previous = undoStack.value.pop()
    if (previous) {
      draft.value = previous; recoverHomeOnCommit.value = recoveryUndoStack.value.pop() ?? false
      displayMemory.value = displayUndoStack.value.pop() ?? null
    }
  }

  function addWidget(kind: WidgetKind, config: { accountId?: string } = {}, size?: WidgetSize) {
    if (!draft.value) throw new Error('not editing')
    const definition = getWidgetDefinition(kind)
    let widget: WidgetInstance
    if (definition.requiresAccount) {
      const accountId = config.accountId?.trim()
      if (!accountId) throw new Error('accountId required')
      if (draft.value.widgets.some(item => item.kind === 'account' && item.config.accountId === accountId)) throw new Error('account widget already exists')
      widget = createAccountWidget(accountId)
    } else {
      if (draft.value.widgets.some(item => item.kind === kind)) throw new Error('widget already exists')
      widget = {
        id: kind,
        kind,
        config: {},
        sizes: { desktop: definition.supportedSizes[0], mobile: definition.supportedSizes[0] },
      } as WidgetInstance
    }
    if (size) {
      if (!definition.supportedSizes.includes(size)) throw new Error('unsupported widget size')
      widget.sizes[viewport.value] = size
    }
    remember()
    draft.value.widgets.push(widget)
    syncOrders(draft.value)
  }

  function configureAccount(id: string, accountId: string) {
    if (!draft.value) throw new Error('not editing')
    const widget = draft.value.widgets.find(w => w.id === id)
    if (!widget || widget.kind !== 'account' || !accountId.trim()) throw new Error('invalid account')
    if (draft.value.widgets.some(w => w.id !== id && w.kind === 'account' && w.config.accountId === accountId)) throw new Error('duplicate account')
    remember()
    const replacement = createAccountWidget(accountId)
    replacement.sizes = { ...widget.sizes }
    draft.value.widgets = draft.value.widgets.map(w => w.id === id ? replacement : w)
    for (const viewport of ['desktop', 'mobile'] as const) draft.value.orders[viewport] = draft.value.orders[viewport].map(key => key === id ? replacement.id : key)
    if (displayMemory.value) {
      displayMemory.value.widgets = displayMemory.value.widgets.filter(widget => widget.id !== id)
      for (const viewport of ['desktop', 'mobile'] as const) displayMemory.value.orders[viewport] = displayMemory.value.orders[viewport].filter(key => key !== id)
    }
  }

  function reloadHome() {
    if (!scope.value || !storage.value) return false
    const read = readPreferences(storage.value, scope.value, 'home')
    if (read.status !== 'valid' && read.status !== 'missing') return false
    committed.value = read.status === 'valid' ? cloneHomeLayout(read.envelope.value) : defaultLayout()
    homeRevision.value = read.status === 'valid' ? read.envelope.revision : null
    draft.value = cloneHomeLayout(activeHome.value); undoStack.value = []; recoveryUndoStack.value = []; recoverHomeOnCommit.value = false; homeIssue.value = null
    clearDisplayMemory()
    return true
  }

  function removeWidget(id: string) {
    if (!draft.value) throw new Error('not editing')
    remember()
    displayMemory.value = retainDisplayWidgets(draft.value, displayMemory.value)
    draft.value.widgets = draft.value.widgets.filter(widget => widget.id !== id)
    syncOrders(draft.value)
  }

  function moveWidget(id: string, offset: number) {
    if (!draft.value) throw new Error('not editing')
    remember()
    draft.value.orders[viewport.value] = moveId(draft.value.orders[viewport.value], id, offset)
  }

  function resizeWidget(id: string, size: WidgetSize) {
    if (!draft.value) throw new Error('not editing')
    const widget = draft.value.widgets.find(item => item.id === id)
    if (!widget) throw new Error('widget not found')
    const definition = getWidgetDefinition(widget.kind)
    if (!definition.supportedSizes.includes(size)) throw new Error('unsupported widget size')
    remember()
    widget.sizes[viewport.value] = size
  }

  function restoreDefault() {
    if (!draft.value) throw new Error('not editing')
    remember()
    draft.value = defaultLayout(); recoverHomeOnCommit.value = true
    displayMemory.value = null
  }

  async function persistNavigation(next: NavigationPreferences) {
    if (!ready.value || !scope.value || !storage.value) throw new Error('owner not resolved')
    const targetScope = scope.value
    const targetStorage = storage.value
    const targetOwnerRequest = ownerRequest.value
    const expectedRevision = navigationRevision.value
    const generation = useAuthStore().sessionGeneration
    await withStorageWriteLock(createPreferenceKey(targetScope, 'navigation'), () => {
      if (!ready.value || ownerRequest.value !== targetOwnerRequest || useAuthStore().sessionGeneration !== generation) throw new Error('owner changed')
      const result = writePreferences(targetStorage, targetScope, 'navigation', next, expectedRevision)
      if (result.status !== 'saved') throw new Error(`navigation ${result.status}`)
      navigation.value = cloneNavigation(next)
      navigationRevision.value = result.revision
    })
  }

  function setPinned(pinned: readonly string[]) {
    return persistNavigation({ mode: navigation.value.mode, pinned: normalizePinnedIds(pinned) })
  }

  function setNavigationMode(mode: 'top' | 'rail') {
    return persistNavigation({ mode, pinned: [...navigation.value.pinned] })
  }

  function reloadNavigation() {
    if (!ready.value || !scope.value || !storage.value) return false
    const read = readPreferences(storage.value, scope.value, 'navigation')
    navigationIssue.value = read.status === 'valid' || read.status === 'missing' ? null : read.status
    if (read.status === 'valid') {
      navigation.value = cloneNavigation(read.envelope.value)
      navigationRevision.value = read.envelope.revision
      return true
    }
    if (read.status === 'missing') {
      navigation.value = cloneNavigation(DEFAULT_NAVIGATION)
      navigationRevision.value = null
      return true
    }
    return false
  }

  async function restoreNavigationDefaults() {
    if (!ready.value || !scope.value || !storage.value) return false
    const targetScope = scope.value
    const targetStorage = storage.value
    const targetOwnerRequest = ownerRequest.value
    const generation = useAuthStore().sessionGeneration
    try {
      const key = createPreferenceKey(targetScope, 'navigation')
      const original = targetStorage.getItem(key)
      return await withStorageWriteLock(key, () => {
        if (!ready.value || ownerRequest.value !== targetOwnerRequest || useAuthStore().sessionGeneration !== generation) return false
        if (targetStorage.getItem(key) !== original || !recoverInvalidNavigation(targetStorage, targetScope)) return false
        return reloadNavigation()
      })
    } catch { return false }
  }

  async function commitEdit(): Promise<CommitResult> {
    if (!draft.value || !scope.value || !storage.value) return { status: 'failed' }
    const value = normalizeDraft(cloneWidgets(draft.value))
    const targetScope = scope.value
    const targetStorage = storage.value
    const targetOwnerRequest = ownerRequest.value
    const expectedRevision = homeRevision.value
    const targetDraft = draft.value
    const originalValue = JSON.stringify(value)
    const recover = recoverHomeOnCommit.value
    const generation = useAuthStore().sessionGeneration
    try {
      const key = createPreferenceKey(targetScope, 'home')
      const original = targetStorage.getItem(key)
      return await withStorageWriteLock(key, (): CommitResult => {
        if (!ready.value || ownerRequest.value !== targetOwnerRequest || useAuthStore().sessionGeneration !== generation
          || draft.value !== targetDraft || JSON.stringify(normalizeDraft(cloneWidgets(targetDraft))) !== originalValue) return { status: 'conflict' }
        const current = readPreferences(targetStorage, targetScope, 'home')
        homeIssue.value = current.status === 'valid' || current.status === 'missing' ? null : current.status
        if (recover && current.status === 'invalid' && targetStorage.getItem(key) !== original) return { status: 'conflict' }
        const revisionMatches = current.status === 'missing' ? expectedRevision === null
          : current.status === 'valid' && current.envelope.revision === expectedRevision
        if (!recover && revisionMatches && originalValue === JSON.stringify(activeHome.value)) {
          cancelEdit()
          return { status: 'saved' }
        }
        const result = recover && current.status === 'invalid'
          ? recoverInvalidHome(targetStorage, targetScope, value)
          : writePreferences(targetStorage, targetScope, 'home', value, expectedRevision)
        if (result.status !== 'saved') return { status: result.status === 'conflict' ? 'conflict' : 'failed' }
        committed.value = value
        homeRevision.value = result.revision; homeIssue.value = null; recoverHomeOnCommit.value = false; recoveryUndoStack.value = []
        draft.value = null
        homeEditOrigin.value = null
        undoStack.value = []
        clearDisplayMemory()
        return { status: 'saved' }
      })
    } catch { return { status: 'failed' } }
  }

  function handleStorage(event: Pick<StorageEvent, 'key' | 'newValue'>) {
    if (!scope.value || !event.key) return
    if (event.key === createPreferenceKey(scope.value, 'navigation')) {
      const read = readPreferences(storage.value ?? localStorage, scope.value, 'navigation')
      if (read.status === 'valid') {
        navigation.value = cloneNavigation(read.envelope.value)
        navigationRevision.value = read.envelope.revision
      }
      return
    }
    if (event.key === createPreferenceKey(scope.value, 'home')) {
      if (draft.value) return
      const read = readPreferences(storage.value ?? localStorage, scope.value, 'home')
      if (read.status === 'valid') {
        committed.value = cloneHomeLayout(read.envelope.value)
        homeRevision.value = read.envelope.revision
      }
    }
  }

  return {
    storage, owner, scope, ready, committed, draft, homeEditOrigin, undoStack, displayMemory, homeRevision, homeIssue, navigationRevision,
    navigation, navigationIssue, viewport, editing, dirty, home,
    homePreset, usesCustomHome, savingPreset, chooseHomePreset, useCustomHome,
    attachStorage, setViewport, resolveOwner, invalidateOwner, beginEdit, setHomeEditOrigin, cancelEdit, undoEdit, replaceDraft,
    addWidget, configureAccount, reloadHome, removeWidget, moveWidget, resizeWidget, restoreDefault,
    setPinned, setNavigationMode, reloadNavigation, restoreNavigationDefaults, commitEdit, handleStorage,
  }
})
