import { describe, expect, it } from 'vitest'
import { customProperties, defaultPalette, isCustomPalette, samePalette } from './customPalette'
import { APPEARANCE_KEY, commitAppearancePreferences, readAppearancePreferences } from '@/platform/storage/appearancePreferences'

const enabled = { ...defaultPalette, enabled: true }
const preference = { mode: 'system', themeId: 'pearl-lilac', custom: enabled } as const

describe('自定义配色', () => {
  it('关闭后保留原色，恢复时与手机端颜色完全一致', () => {
    expect(customProperties(undefined, 'light')).toEqual({})
    expect(customProperties(defaultPalette, 'dark')).toEqual({})
    expect(samePalette(undefined, defaultPalette)).toBe(true)
    expect(samePalette(enabled, defaultPalette)).toBe(false)
    expect(customProperties(enabled, 'light')).toMatchObject({
      '--ledger-action': '#395b93', '--ledger-expense': '#ab483c',
      '--ledger-flow-start': '#18263f', '--ledger-flow-end': '#23385c',
    })
    expect(customProperties(enabled, 'dark')).toMatchObject({
      '--ledger-action': '#9eafca', '--ledger-income': '#88b8ab',
      '--ledger-flow-income': '#b4d3cb', '--ledger-flow-expense': '#e5c5c1',
    })
  })

  it('极端色仍可读，保存时使用原值，按版本防止覆盖', async () => {
    const records = new Map<string, string>()
    const storage = { getItem: (k: string) => records.get(k) ?? null, setItem: (k: string, v: string) => records.set(k,v) }
    const custom = { ...enabled, primary: '#ffffff', card: '#FFFF00', income: '#000000', expense: '#ffffff' }
    const draft = { ...preference, custom }
    expect((await commitAppearancePreferences(storage, draft, null)).status).toBe('saved')
    expect(readAppearancePreferences(storage).preference).toEqual(draft)
    expect((await commitAppearancePreferences(storage, preference, null)).status).toBe('conflict')
    expect(customProperties(custom, 'light')['--ledger-action']).not.toBe(custom.primary)
    expect(customProperties(custom, 'dark')['--ledger-income']).not.toBe(custom.income)
    expect(readAppearancePreferences(storage).preference).toEqual(draft)
  })

  it.each([
    { card: '#fff' }, { income: '#11aaqq' }, { primary: 'var(--ledger-text)' }, { version: 2 },
    { expense: '#12223344' }, { expense: [1] }, { enabled: 1 }, { extra: true },
  ])('拒绝非法形态，不将输入写进页面或破坏记录 %j', async patch => {
    const custom = { ...enabled, ...patch } as typeof enabled
    expect(isCustomPalette(custom)).toBe(false)
    expect(customProperties(custom, 'light')).toEqual({})
    const value = { ...preference, custom }
    const raw = JSON.stringify({ version: 1, revision: 'original', value })
    const storage = { getItem: (k: string) => k === APPEARANCE_KEY ? raw : null, setItem: () => { throw Error('不应写入') } }
    expect(readAppearancePreferences(storage)).toMatchObject({ status: 'invalid', raw })
    expect((await commitAppearancePreferences(storage, preference, null)).status).toBe('conflict')
    expect((await commitAppearancePreferences(storage, value, null)).status).toBe('failed')
  })
})
