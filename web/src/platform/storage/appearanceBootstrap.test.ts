import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { defaultPalette } from '@/design-system/themes/customPalette'
import { describe, expect, it } from 'vitest'
import { APPEARANCE_KEY, readAppearancePreferences } from './appearancePreferences'

const html = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8')
const script = html.match(/<script>([\s\S]*?)<\/script>/)![1]!
const valid = (themeId: string, mode: string) => JSON.stringify({ version: 1, revision: 'saved', value: { themeId, mode } })
const records = [
  ...[{ ...defaultPalette, enabled: true }, defaultPalette, null, { ...defaultPalette, version: 2 },
    { ...defaultPalette, primary: '#oops' }, { ...defaultPalette, unused: true }].map(custom =>
    JSON.stringify({ version: 1, revision: 'custom', value: { themeId: 'smoky-rose', mode: 'dark', custom } })),
  null, '{broken', 'null', '{}', valid('pearl-lilac', 'dark'), valid('mist-blue', 'light'),
  valid('smoky-rose', 'system'), valid('future-theme', 'dark'), valid('mist-blue', 'invalid'),
  JSON.stringify({ version: 2, revision: 'next', value: { themeId: 'pearl-lilac', mode: 'light' } }),
]

describe('首帧与运行时的外观兼容规则', () => {
  for (const raw of records) {
    it.each([false, true])(`主脚本未载入时解析 ${raw}，系统深色=%s`, systemDark => {
      const values = new Map<string, string>([['theme', 'dark']])
      if (raw !== null) values.set(APPEARANCE_KEY, raw)
      const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: () => { throw new Error('首帧不得写入') } }
      const expected = readAppearancePreferences(storage).preference
      const known = ['classic', 'pearl-lilac', 'mist-blue', 'smoky-rose'].includes(expected.themeId)
      const root = {
        dataset: {} as Record<string, string>, style: {} as Record<string, string>,
        classList: { toggle: (_name: string, dark: boolean) => { paintedDark = dark } },
        setAttribute: (name: string, value: string) => { attributes[name] = value },
      }
      const attributes: Record<string, string> = {}
      let paintedDark = false
      runInNewContext(script, {
        localStorage: storage, document: { documentElement: root },
        matchMedia: () => ({ matches: systemDark }),
      })
      const scheme = expected.mode === 'dark' || (expected.mode === 'system' && systemDark) ? 'dark' : 'light'
      expect(root.style.colorScheme).toBe(scheme)
      expect(paintedDark).toBe(scheme === 'dark')
      expect(attributes['data-ledger-theme'] ?? root.dataset.ledgerTheme).toBe(known ? expected.themeId : 'classic')
      expect(attributes['data-ledger-scheme'] ?? root.dataset.ledgerScheme).toBe(scheme)
    })
  }

  it('存储访问本身被阻止时仍按系统首帧显示', () => {
    const root = {
      style: {} as Record<string, string>, dataset: {} as Record<string, string>,
      classList: { toggle() {} }, setAttribute() {},
    }
    runInNewContext(script, {
      get localStorage() { throw new Error('SecurityError') },
      document: { documentElement: root }, matchMedia: () => ({ matches: true }),
    })
    expect(root.style.colorScheme).toBe('dark')
  })
})
