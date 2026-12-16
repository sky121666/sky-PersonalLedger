import { createPinia, setActivePinia, disposePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useThemeStore } from './theme'

describe('appearance preferences', () => {
  let dark = false
  let change: (() => void) | undefined
  let stored: Map<string, string>
  let classes: Set<string>
  let pinia: ReturnType<typeof createPinia>
  let storageChange: ((event: StorageEvent) => void) | undefined

  beforeEach(() => {
    dark = false
    stored = new Map()
    classes = new Set()
    storageChange = undefined
    pinia = createPinia()
    setActivePinia(pinia)
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    })
    vi.stubGlobal('document', {
      querySelector: vi.fn(() => null),
      documentElement: {
        classList: {
          add: (key: string) => classes.add(key),
          remove: (key: string) => classes.delete(key),
          toggle: (key: string, enabled: boolean) => enabled ? classes.add(key) : classes.delete(key),
        },
        style: {},
        setAttribute: vi.fn(),
      },
    })
    vi.stubGlobal('window', {
      matchMedia: () => ({
        get matches() { return dark },
        addEventListener: (_: string, listener: () => void) => { change = listener },
        removeEventListener: vi.fn(),
      }),
      addEventListener: (name: string, listener: (event: StorageEvent) => void) => {
        if (name === 'storage') storageChange = listener
      },
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('navigator', {
      locks: { request: async (_key: string, _options: unknown, operation: () => unknown) => operation() },
    })
  })
  afterEach(() => { disposePinia(pinia); vi.unstubAllGlobals() })

  it.each(['light', 'dark'] as const)('keeps legacy %s selection instead of adopting the system', preference => {
    stored.set('theme', preference)
    dark = preference === 'light'
    const theme = useThemeStore()
    theme.init()
    expect(theme.preference).toBe(preference)
    expect(theme.isDark).toBe(preference === 'dark')
    expect(classes.has('dark')).toBe(preference === 'dark')
  })

  it('浏览器顶栏跟随实际画布，浅色与深色同步切换', () => {
    const chrome = { content: '' }
    vi.mocked(document.querySelector).mockImplementation(
      selector => selector === 'meta[name="theme-color"]' ? chrome as HTMLMetaElement : null,
    )
    vi.stubGlobal('getComputedStyle', () => ({
      getPropertyValue: (name: string) => name === '--ledger-canvas'
        ? (classes.has('dark') ? '#101817' : '#f5f5f0') : '',
    }))
    useThemeStore().init()
    expect(chrome.content).toBe('#f5f5f0')
    dark = true
    change?.()
    expect(chrome.content).toBe('#101817')
  })

  it('新外观记录优先，初始化不写回或覆盖旧键', () => {
    const raw = JSON.stringify({ version: 1, revision: 'saved', value: { themeId: 'pearl-lilac', mode: 'dark' } })
    stored.set('personal-ledger:appearance:v1', raw)
    stored.set('theme', 'light')
    const before = [...stored]
    const theme = useThemeStore()
    theme.init()
    expect(theme.preference).toBe('dark')
    expect(theme.themeId).toBe('pearl-lilac')
    expect(theme.appearanceRevision).toBe('saved')
    expect(document.documentElement.setAttribute).toHaveBeenCalledWith('data-ledger-theme', 'pearl-lilac')
    expect([...stored]).toEqual(before)
  })

  it('persists system selection and reacts to subsequent system changes', async () => {
    const theme = useThemeStore()
    theme.init()
    expect((await theme.setPreference('system')).status).toBe('saved')
    expect(stored.has('theme')).toBe(false)
    expect(JSON.parse(stored.get('personal-ledger:appearance:v1')!).value.mode).toBe('system')
    dark = true
    change?.()
    expect(theme.isDark).toBe(true)
    expect(classes.has('dark')).toBe(true)
    theme.init()
    expect(theme.preference).toBe('system')
    expect(theme.isDark).toBe(true)
  })

  it('a manual toggle exits system following', async () => {
    const theme = useThemeStore()
    theme.init()
    await theme.toggle()
    expect(theme.preference).toBe('dark')
    dark = true
    change?.()
    dark = false
    change?.()
    expect(theme.isDark).toBe(true)
    expect(JSON.parse(stored.get('personal-ledger:appearance:v1')!).value.mode).toBe('dark')
  })

  it('keeps the previous preference when persistence is unavailable', async () => {
    const theme = useThemeStore()
    theme.init()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw Error('blocked') } })
    expect((await theme.setPreference('dark')).status).toBe('failed')
    expect(theme.preference).toBe('system')
    expect(theme.isDark).toBe(false)
  })

  function captureTransitions() {
    const snapshots: { update: () => void; finish: () => void }[] = []
    Object.assign(document, {
      visibilityState: 'visible',
      startViewTransition(update: () => void) {
        let finish!: () => void
        const finished = new Promise<void>(resolve => { finish = resolve })
        snapshots.push({ update, finish })
        return { ready: Promise.resolve(), finished, skipTransition() {} }
      },
    })
    return snapshots
  }

  it('persists a manual selection immediately but paints it in one native snapshot update', async () => {
    const snapshots = captureTransitions()
    const theme = useThemeStore()
    theme.init()
    expect((await theme.setPreference('dark')).status).toBe('saved')
    expect(theme.preference).toBe('dark')
    expect(JSON.parse(stored.get('personal-ledger:appearance:v1')!).value.mode).toBe('dark')
    expect(classes.has('dark')).toBe(false)
    snapshots[0]!.update()
    expect(classes.has('dark')).toBe(true)
    snapshots[0]!.finish()
    await vi.waitFor(() => expect(classes.has('theme-switching')).toBe(false))
  })

  it('a skipped older snapshot cannot overwrite the latest selection or end its transition', async () => {
    const snapshots = captureTransitions()
    const theme = useThemeStore()
    theme.init()
    await theme.toggle()
    await theme.toggle()
    await theme.toggle()
    expect(classes.has('dark')).toBe(false)
    snapshots[2]!.update()
    snapshots[0]!.update()
    snapshots[1]!.update()
    snapshots[0]!.finish()
    await Promise.resolve()
    await Promise.resolve()
    expect(theme.preference).toBe('dark')
    expect(classes.has('dark')).toBe(true)
    expect(classes.has('theme-switching')).toBe(true)
    snapshots[2]!.finish()
    await vi.waitFor(() => expect(classes.has('theme-switching')).toBe(false))
    snapshots[1]!.finish()
  })

  it('reduced motion applies the selected theme without waiting for a snapshot', async () => {
    captureTransitions()
    const originalMatchMedia = window.matchMedia
    window.matchMedia = query => query.includes('reduced-motion')
      ? { matches: true } as MediaQueryList
      : originalMatchMedia(query)
    const theme = useThemeStore()
    theme.init()
    await theme.toggle()
    expect(classes.has('dark')).toBe(true)
    expect(classes.has('theme-switching')).toBe(false)
  })

  it('明暗快捷入口保留配色 ID 和旧键，保存失败不改变当前显示', async () => {
    const raw = JSON.stringify({ version: 1, revision: 'saved', value: { themeId: 'pearl-lilac', mode: 'light' } })
    stored.set('personal-ledger:appearance:v1', raw)
    stored.set('theme', 'system')
    const theme = useThemeStore()
    theme.init()
    expect((await theme.toggle()).status).toBe('saved')
    expect(theme.themeId).toBe('pearl-lilac')
    expect(theme.preference).toBe('dark')
    expect(stored.get('theme')).toBe('system')
    expect(document.documentElement.setAttribute).toHaveBeenCalledWith('data-ledger-theme', 'pearl-lilac')
  })

  it('同一保存进行中阻止重复写入，不在保存前改变生效外观', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    vi.stubGlobal('navigator', { locks: { request: async (_key: string, _options: unknown, operation: () => unknown) => {
      await gate
      return operation()
    } } })
    const theme = useThemeStore()
    theme.init()
    const pending = theme.applyAppearance({ themeId: 'mist-blue', mode: 'dark' }, null)
    expect(theme.saving).toBe(true)
    expect(theme.themeId).toBe('classic')
    expect(theme.preference).toBe('system')
    expect((await theme.toggle()).status).toBe('failed')
    release()
    expect((await pending).status).toBe('saved')
    expect(theme.saving).toBe(false)
    expect(theme.themeId).toBe('mist-blue')
  })

  it('合作标签页更新后，旧 revision 应用被拒绝，显示最新已保存值', async () => {
    const theme = useThemeStore()
    theme.init()
    const raw = JSON.stringify({ version: 1, revision: 'other-tab', value: { themeId: 'smoky-rose', mode: 'dark' } })
    stored.set('personal-ledger:appearance:v1', raw)
    storageChange?.({ key: 'personal-ledger:appearance:v1', newValue: raw } as StorageEvent)
    expect(theme.themeId).toBe('smoky-rose')
    expect(await theme.applyAppearance({ themeId: 'pearl-lilac', mode: 'light' }, null)).toEqual({
      status: 'conflict', revision: 'other-tab', reason: 'stale',
    })
    expect(stored.get('personal-ledger:appearance:v1')).toBe(raw)
    expect(theme.themeId).toBe('smoky-rose')
  })

  it('旧 theme 的 storage 事件不能覆盖新格式', () => {
    const raw = JSON.stringify({ version: 1, revision: 'saved', value: { themeId: 'mist-blue', mode: 'dark' } })
    stored.set('personal-ledger:appearance:v1', raw)
    const theme = useThemeStore()
    theme.init()
    stored.set('theme', 'light')
    storageChange?.({ key: 'theme', newValue: 'light' } as StorageEvent)
    expect(theme.themeId).toBe('mist-blue')
    expect(theme.preference).toBe('dark')
  })

  it('未知主题只能通过明确选择有效配色替换，快捷切换不覆盖原记录', async () => {
    const raw = JSON.stringify({ version: 1, revision: 'saved', value: { themeId: 'future-theme', mode: 'dark' } })
    stored.set('personal-ledger:appearance:v1', raw)
    const theme = useThemeStore()
    theme.init()
    expect(theme.themeId).toBe('future-theme')
    expect(theme.appearanceIssue).toBe('unknown-theme')
    expect((await theme.toggle()).status).toBe('failed')
    expect(stored.get('personal-ledger:appearance:v1')).toBe(raw)
    expect((await theme.applyAppearance({ themeId: 'pearl-lilac', mode: 'dark' }, 'saved')).status).toBe('saved')
  })
})
