import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import type { AppearancePreference, ResolvedScheme, ThemeDefinition, ThemeMode } from './contract'
import { THEME_IDS } from './contract'
import { getTheme, isThemeId, THEMES } from './registry'
import { resolveAppearance } from './resolve'

describe('theme identity and appearance resolution', () => {
  it.each(THEME_IDS)('recognizes the registered theme %s', themeId => {
    expect(isThemeId(themeId)).toBe(true)
    expect(getTheme(themeId)?.id).toBe(themeId)
  })

  it.each(['', 'future-theme', 'toString', '__proto__', null, 42])('does not accept an unknown identity: %s', themeId => {
    expect(isThemeId(themeId)).toBe(false)
  })

  it('does not silently turn an unknown metadata lookup into classic', () => {
    expect(getTheme('future-theme')).toBeUndefined()
  })

  const modes: { mode: ThemeMode; systemDark: boolean; scheme: ResolvedScheme }[] = [
    { mode: 'light', systemDark: false, scheme: 'light' },
    { mode: 'light', systemDark: true, scheme: 'light' },
    { mode: 'dark', systemDark: false, scheme: 'dark' },
    { mode: 'dark', systemDark: true, scheme: 'dark' },
    { mode: 'system', systemDark: false, scheme: 'light' },
    { mode: 'system', systemDark: true, scheme: 'dark' },
  ]

  for (const themeId of THEME_IDS) {
    it.each(modes)(`${themeId}: $mode with systemDark=$systemDark resolves to $scheme`, ({ mode, systemDark, scheme }) => {
      expect(resolveAppearance({ themeId, mode }, systemDark)).toEqual({ themeId, scheme, issue: null })
    })
  }

  it.each(modes)('preserves an unknown saved ID while resolving $mode to $scheme', ({ mode, systemDark, scheme }) => {
    const preference: AppearancePreference = Object.freeze({ themeId: 'future-theme', mode })
    expect(resolveAppearance(preference, systemDark)).toEqual({ themeId: 'classic', scheme, issue: 'unknown-theme' })
    expect(preference).toEqual({ themeId: 'future-theme', mode })
  })
})

describe('shipped theme contract', () => {
  const css = readFileSync(new URL('./presets.css', import.meta.url), 'utf8')
  const checker = new URL('../../../scripts/verify-theme-contract.mjs', import.meta.url).href

  function verify(source: string, themes: readonly ThemeDefinition[] = THEMES) {
    return spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { readFileSync } from 'node:fs'
      const { verifyThemeContract } = await import(${JSON.stringify(checker)})
      const definitions = verifyThemeContract(JSON.parse(readFileSync(0, 'utf8')))
      console.log(definitions.length)
    `], { encoding: 'utf8', input: JSON.stringify({ css: source, themes }) })
  }

  it('validates all eight actual schemes through the production checker', () => {
    const result = verify(css)
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout.trim()).toBe('8')
  })

  it('rejects a missing role through the production checker', () => {
    const result = verify(css.replace('--ledger-text-on-action: #ffffff;', ''))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Missing role: classic/light --ledger-text-on-action')
  })

  it('rejects system as an actual CSS scheme through the production checker', () => {
    const result = verify(css.replace('data-ledger-scheme="light"', 'data-ledger-scheme="system"'))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Unknown scheme: system')
  })

  it('rejects CSS and registry identity disagreement through the production checker', () => {
    const result = verify(css, THEMES.filter(theme => theme.id !== 'mist-blue'))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Missing metadata: mist-blue')
  })
})
