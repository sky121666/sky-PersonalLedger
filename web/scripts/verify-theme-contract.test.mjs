import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REQUIRED_THEME_TOKENS, THEME_IDS } from '../src/design-system/themes/contract.ts'
import { THEMES } from '../src/design-system/themes/registry.ts'
import { auditThemeColorPairs, contrastRatio, parseThemeCss, resolveThemeValue, verifyNoGreenThemeColors, verifyThemeContract, verifyThemeContrast, verifyThemeMappings } from './verify-theme-contract.mjs'

function fixture() {
  return {
    themes: THEMES.map(theme => ({ ...theme })),
    css: THEMES.flatMap(theme => ['light', 'dark'].map(scheme =>
      `${theme.id === 'classic' ? (scheme === 'light' ? ':root, ' : '.dark, ') : ''}[data-ledger-theme="${theme.id}"][data-ledger-scheme="${scheme}"] {
        ${REQUIRED_THEME_TOKENS.map(token => `${token}: ${token === '--ledger-material' ? theme.material : '#232326'};`).join('\n')}
      }`)).join('\n'),
  }
}

test('validates every complete theme and both actual schemes', () => {
  assert.equal(verifyThemeContract(fixture()).length, THEME_IDS.length * 2)
})

test('rejects a missing action foreground even when other themes define it', () => {
  const input = fixture()
  input.css = input.css.replace('--ledger-text-on-action: #232326;', '')
  assert.throws(() => verifyThemeContract(input), /Missing role.*--ledger-text-on-action/)
})

test('rejects a preference mode used as an actual CSS scheme', () => {
  const input = fixture()
  input.css = input.css.replace('data-ledger-scheme="light"', 'data-ledger-scheme="system"')
  assert.throws(() => verifyThemeContract(input), /Unknown scheme.*system/)
})

test('rejects CSS identities that are absent from the registry', () => {
  const input = fixture()
  input.css = input.css.replaceAll('data-ledger-theme="mist-blue"', 'data-ledger-theme="unregistered"')
  assert.throws(() => verifyThemeContract(input), /Unknown CSS theme.*unregistered/)
})

test('rejects root-only selectors that cannot render a local preview', () => {
  const input = fixture()
  input.css = input.css.replace('[data-ledger-theme="pearl-lilac"]', ':root[data-ledger-theme="pearl-lilac"]')
  assert.throws(() => verifyThemeContract(input), /Local theme selector required/)
})

test('rejects metadata that omits a required theme', () => {
  const input = fixture()
  input.themes = input.themes.filter(theme => theme.id !== 'mist-blue')
  assert.throws(() => verifyThemeContract(input), /Missing metadata.*mist-blue/)
})

test('rejects duplicate metadata and incomplete display metadata', () => {
  const input = fixture()
  input.themes.push({ ...input.themes[0] })
  assert.throws(() => verifyThemeContract(input), /Duplicate metadata.*classic/)
  input.themes.pop()
  input.themes[0].name = ''
  assert.throws(() => verifyThemeContract(input), /Invalid metadata.*classic/)
})

test('rejects material metadata that disagrees with CSS', () => {
  const input = fixture()
  input.css = input.css.replace('--ledger-material: pearl;', '--ledger-material: satin;')
  assert.throws(() => verifyThemeContract(input), /Material mismatch.*pearl-lilac/)
})

test('rejects a missing dark definition instead of borrowing light tokens', () => {
  const input = fixture()
  input.css = input.css.replace(/\[data-ledger-theme="smoky-rose"\]\[data-ledger-scheme="dark"\][^{]*\{[^}]*\}/, '')
  assert.throws(() => verifyThemeContract(input), /Missing scheme.*smoky-rose.*dark/)
})

test('rejects a missing class-only classic fallback', () => {
  const input = fixture()
  input.css = input.css.replace('.dark, ', '')
  assert.throws(() => verifyThemeContract(input), /Missing classic fallback.*dark/)
})

test('rejects unresolved references and cycles in a required role', () => {
  const input = fixture()
  input.css = input.css.replace('--ledger-action: #232326;', '--ledger-action: var(--missing-action);')
  assert.throws(() => verifyThemeContract(input), /Unresolved.*--missing-action/)
  input.css = fixture().css.replace('--ledger-action: #232326;', '--ledger-action: var(--ledger-action-hover);')
    .replace('--ledger-action-hover: #232326;', '--ledger-action-hover: var(--ledger-action);')
  assert.throws(() => verifyThemeContract(input), /Cyclic.*--ledger-action/)
})

test('the shipped CLI validates the published presets instead of a test-only fixture', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./verify-theme-contract.mjs', import.meta.url))], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /4 themes, 8 schemes/)
})

test('sRGB contrast distinguishes black/white from a borderline normal-text failure without rounding', () => {
  assert.equal(contrastRatio('#000', '#fff'), 21)
  assert.equal(contrastRatio('#232326', '#232326'), 1)
  assert.ok(contrastRatio('#777777', '#ffffff') < 4.5)
  assert.ok(contrastRatio('#767676', '#ffffff') >= 4.5)
  assert.throws(() => contrastRatio('rgb(0 0 0 / 50%)', '#fff'), /opaque/)
})

test('the color audit checks secondary, placeholder, action states, selection and status roles from real presets', () => {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const pairs = auditThemeColorPairs(verifyThemeContract({ css }))
  for (const themeId of THEME_IDS) {
    for (const scheme of ['light', 'dark']) {
      const current = pairs.filter(pair => pair.themeId === themeId && pair.scheme === scheme)
      for (const [foreground, background] of [
        ['--ledger-text', '--ledger-canvas'],
        ['--ledger-text-secondary', '--ledger-surface-overlay'],
        ['--ledger-text-placeholder', '--ledger-surface-field'],
        ['--ledger-text-on-action', '--ledger-action'],
        ['--ledger-text-on-action', '--ledger-action-hover'],
        ['--ledger-text-on-action', '--ledger-action-pressed'],
        ['--ledger-selection-text', '--ledger-selection'],
        ['--ledger-success-text', '--ledger-success-surface'],
        ['--ledger-warning-text', '--ledger-warning-surface'],
        ['--ledger-error-text', '--ledger-error-surface'],
        ['--ledger-info-text', '--ledger-info-surface'],
      ]) {
        assert.ok(current.some(pair => pair.foreground === foreground && pair.background === background), `${themeId}/${scheme} ${foreground} on ${background}`)
      }
    }
  }
})

test('the color audit detects a real low-contrast action state mutation', () => {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const mutated = css.replace('--ledger-action-pressed: #594969;', '--ledger-action-pressed: #ffffff;')
  const pairs = auditThemeColorPairs(verifyThemeContract({ css: mutated }))
  assert.ok(pairs.some(pair => pair.themeId === 'pearl-lilac' && pair.scheme === 'light'
    && pair.foreground === '--ledger-text-on-action' && pair.background === '--ledger-action-pressed' && !pair.pass))
})

function runCliWithCss(css) {
  const directory = mkdtempSync(join(tmpdir(), 'ledger-theme-contract-'))
  try {
    const cssFile = join(directory, 'presets.css')
    writeFileSync(cssFile, css)
    return spawnSync(process.execPath, [fileURLToPath(new URL('./verify-theme-contract.mjs', import.meta.url)), '--css', cssFile], { encoding: 'utf8' })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test('the real CLI rejects a classic action contrast regression outside the legacy baseline', () => {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const result = runCliWithCss(css.replace('--ledger-action: #0066d6;', '--ledger-action: #ffffff;'))
  assert.equal(result.status, 1, result.stdout)
  assert.match(result.stderr, /Insufficient contrast.*classic\/light.*--ledger-text-on-action.*--ledger-action/)
})

test('the real CLI rejects a classic body text regression outside the legacy baseline', () => {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const result = runCliWithCss(css.replace('--ledger-text: #1d2b3d;', '--ledger-text: #ffffff;'))
  assert.equal(result.status, 1, result.stdout)
  assert.match(result.stderr, /Insufficient contrast.*classic\/light.*--ledger-text.*--ledger-canvas/)
})

test('the real CLI rejects a legacy placeholder pair that becomes worse than its old ratio', () => {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const result = runCliWithCss(css.replace('--ledger-text-placeholder: #697382;', '--ledger-text-placeholder: #8e98a6;'))
  assert.equal(result.status, 1, result.stdout)
  assert.match(result.stderr, /Insufficient contrast.*classic\/light.*--ledger-text-placeholder/)
})

test('classic compatibility permits only the nine named old pairs without lowering their old ratios', () => {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const { exceptions } = verifyThemeContrast(auditThemeColorPairs(verifyThemeContract({ css })))
  assert.deepEqual(exceptions.map(pair => `${pair.scheme} ${pair.foreground} ${pair.background}`).sort(), [
    'light --ledger-text-placeholder --ledger-canvas',
    'light --ledger-text-placeholder --ledger-surface-subtle',
    'light --ledger-text-placeholder --ledger-finance-canvas',
    'light --ledger-control-line --ledger-canvas',
    'light --ledger-control-line --ledger-surface',
    'light --ledger-control-line --ledger-surface-field',
    'dark --ledger-control-line --ledger-canvas',
    'dark --ledger-control-line --ledger-surface',
    'dark --ledger-control-line --ledger-surface-field',
  ].sort())
  assert.ok(exceptions.every(pair => pair.ratio >= pair.legacyFloor))
})

function shippedSources() {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  return {
    definitions: verifyThemeContract({ css }),
    sources: {
      legacy: readFileSync(new URL('../src/assets/design-tokens.css', import.meta.url), 'utf8'),
      tailwind: readFileSync(new URL('../src/assets/theme.css', import.meta.url), 'utf8'),
      nuxt: readFileSync(new URL('../src/design-system/theme.css', import.meta.url), 'utf8'),
    },
  }
}

test('new system roles reject a green success color while classic retains its legacy colors', () => {
  const { definitions } = shippedSources()
  assert.ok(verifyNoGreenThemeColors(definitions) > 0)
  const pearl = definitions.find(definition => definition.themeId === 'pearl-lilac' && definition.scheme === 'light')
  pearl.tokens.set('--ledger-success-text', '#149450')
  assert.throws(() => verifyNoGreenThemeColors(definitions), /Green.*pearl-lilac.*--ledger-success-text/)
})

test('all shipped mappings resolve from presets for each theme without owning literal colors', () => {
  assert.ok(verifyThemeMappings(shippedSources()) > 0)
})

test('mapping validation rejects missing on-action and a color literal copied into an adapter', () => {
  const input = shippedSources()
  input.sources.nuxt = input.sources.nuxt.replace('--ui-text-inverted: var(--ledger-text-on-action);', '')
  assert.throws(() => verifyThemeMappings(input), /Missing mapping.*--ui-text-inverted/)
  input.sources.nuxt = shippedSources().sources.nuxt.replace('var(--ledger-action)', '#716183')
  assert.throws(() => verifyThemeMappings(input), /Color source.*nuxt/)
})

test('mapping validation rejects reversed aliases and an unresolved semantic role', () => {
  const input = shippedSources()
  input.sources.legacy = input.sources.legacy.replace('--ledger-bg: var(--ledger-finance-canvas);', '--ledger-canvas: var(--ledger-bg);')
  assert.throws(() => verifyThemeMappings(input), /Canonical role.*--ledger-canvas/)
  input.sources.legacy = shippedSources().sources.legacy.replace('var(--ledger-finance-canvas)', 'var(--ledger-missing-canvas)')
  assert.throws(() => verifyThemeMappings(input), /Mapping mismatch|Unresolved/)
})

test('classic keeps every old ledger value and both main canvas values', () => {
  const { definitions, sources } = shippedSources()
  const aliases = new Map(parseThemeCss(sources.legacy).flatMap(rule => [...rule.tokens]))
  const expected = {
    light: {
      '--ledger-canvas': '#f2f2f7',
      '--ledger-bg': '#f2f4f8',
      '--ledger-surface': '#ffffff',
      '--ledger-soft': '#eaf0f7',
      '--ledger-ink': '#1d2b3d',
      '--ledger-secondary': '#5c6b80',
      '--ledger-line': '#dfe5ef',
      '--ledger-scroll-thumb': '#b8c5d7',
      '--ledger-selection-bg': '#d5e5ff',
      '--ledger-selection-ink': '#173b6b',
      '--ledger-control-line': '#d4dae3',
      '--ledger-control-surface': '#f8f9fb',
      '--ledger-placeholder': '#697382',
      '--ledger-primary-solid': '#0066d6',
      '--ledger-primary-hover': '#005bbf',
      '--ledger-primary-pressed': '#004fa8',
      '--ledger-link-ink': '#0066d6',
      '--ledger-income-ink': '#167649',
      '--ledger-expense-ink': '#c33b43',
      '--fp-blue-fill': '#007aff',
      '--fp-green-fill': '#159b67',
      '--fp-red-fill': '#dc4c50',
    },
    dark: {
      '--ledger-canvas': '#000000',
      '--ledger-bg': '#101620',
      '--ledger-surface': '#1a2330',
      '--ledger-soft': '#243145',
      '--ledger-ink': '#eef3fa',
      '--ledger-secondary': '#b1bfd3',
      '--ledger-line': '#303e52',
      '--ledger-scroll-thumb': '#465a76',
      '--ledger-selection-bg': '#294e7e',
      '--ledger-selection-ink': '#f1f6ff',
      '--ledger-control-line': '#454b57',
      '--ledger-control-surface': '#202b3a',
      '--ledger-placeholder': '#abb3c0',
      '--ledger-primary-solid': '#0066d6',
      '--ledger-primary-hover': '#005bbf',
      '--ledger-primary-pressed': '#004fa8',
      '--ledger-link-ink': '#409cff',
      '--ledger-income-ink': '#45cc97',
      '--ledger-expense-ink': '#ff7b81',
      '--fp-blue-fill': '#409cff',
      '--fp-green-fill': '#45cc97',
      '--fp-red-fill': '#ff7b81',
    },
  }
  for (const scheme of ['light', 'dark']) {
    const definition = definitions.find(value => value.themeId === 'classic' && value.scheme === scheme)
    const tokens = new Map([...definition.tokens, ...aliases])
    for (const [name, value] of Object.entries(expected[scheme])) {
      assert.equal(resolveThemeValue(name, tokens, definition.globals), value, `${scheme} ${name}`)
    }
    for (const [name, value] of Object.entries({
      '--ledger-content-width': '816px', '--ledger-wide-width': '1280px', '--ledger-card-radius': '16px',
      '--ledger-control-radius': '10px', '--ledger-control-height': '44px',
    })) assert.equal(resolveThemeValue(name, tokens, definition.globals), value, `${scheme} ${name}`)
  }
})
