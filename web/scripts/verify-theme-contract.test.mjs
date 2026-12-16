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
        ['--ledger-control-line', '--ledger-surface-subtle'],
        ['--ledger-text-on-action', '--ledger-action'],
        ['--ledger-text-on-action', '--ledger-action-hover'],
        ['--ledger-text-on-action', '--ledger-action-pressed'],
        ['--ledger-selection-text', '--ledger-selection'],
        ['--ledger-success-text', '--ledger-success-surface'],
        ['--ledger-warning-text', '--ledger-warning-surface'],
        ['--ledger-error-text', '--ledger-error-surface'],
        ['--ledger-flow-income', '--ledger-flow-end'],
        ['--ledger-flow-expense', '--ledger-flow-start'],
        ['--ledger-flow-highlight', '--ledger-flow-end'],
        ['--ledger-info-text', '--ledger-info-surface'],
      ]) {
        assert.ok(current.some(pair => pair.foreground === foreground && pair.background === background), `${themeId}/${scheme} ${foreground} on ${background}`)
      }
    }
  }
})

test('the color audit detects a real low-contrast action state mutation', () => {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const mutated = css.replace('--ledger-action-pressed: #47345f;', '--ledger-action-pressed: #ffffff;')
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

test('the real CLI rejects a classic action contrast regression', () => {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const result = runCliWithCss(css.replace('--ledger-action: #146258;', '--ledger-action: #ffffff;'))
  assert.equal(result.status, 1, result.stdout)
  assert.match(result.stderr, /Insufficient contrast.*classic\/light.*--ledger-text-on-action.*--ledger-action/)
})

test('the real CLI rejects a classic body text regression', () => {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const result = runCliWithCss(css.replace('--ledger-text: #192e2b;', '--ledger-text: #ffffff;'))
  assert.equal(result.status, 1, result.stdout)
  assert.match(result.stderr, /Insufficient contrast.*classic\/light.*--ledger-text.*--ledger-canvas/)
})

test('every shipped color pair meets its threshold in both schemes', () => {
  const pairs = auditThemeColorPairs(shippedSources().definitions)
  assert.doesNotThrow(() => verifyThemeContrast(pairs))
  assert.ok(pairs.every(pair => pair.ratio >= pair.minimum))
})

test('the real CLI rejects the original classic placeholder and control colors on every affected surface', () => {
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const result = runCliWithCss(css
    .replace('--ledger-text-placeholder: #606d68;', '--ledger-text-placeholder: #697382;')
    .replace('--ledger-control-line: #788880;', '--ledger-control-line: #d4dae3;')
    .replace('--ledger-control-line: #7d918a;', '--ledger-control-line: #454b57;'))
  assert.equal(result.status, 1, result.stdout)
  for (const background of ['canvas', 'surface-subtle', 'finance-canvas']) {
    assert.match(result.stderr, new RegExp(`classic/light --ledger-text-placeholder on --ledger-${background}: .* < 4\\.5`))
  }
  for (const scheme of ['light', 'dark']) {
    for (const background of ['canvas', 'surface', 'surface-field', 'surface-subtle']) {
      assert.match(result.stderr, new RegExp(`classic/${scheme} --ledger-control-line on --ledger-${background}: .* < 3`))
    }
  }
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

test('new system roles reject a green success color while classic supports green', () => {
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

test('classic resolves the approved ledger colors and both main canvas values', () => {
  const { definitions, sources } = shippedSources()
  const aliases = new Map(parseThemeCss(sources.legacy).flatMap(rule => [...rule.tokens]))
  const expected = {
    light: {
      '--ledger-canvas': '#f5f5f0',
      '--ledger-bg': '#f5f5f0',
      '--ledger-surface': '#ffffff',
      '--ledger-soft': '#edf1ec',
      '--ledger-ink': '#192e2b',
      '--ledger-secondary': '#586966',
      '--ledger-line': '#e0e6df',
      '--ledger-scroll-thumb': '#b6c5bd',
      '--ledger-selection-bg': '#dceee6',
      '--ledger-selection-ink': '#114f46',
      '--ledger-control-line': '#788880',
      '--ledger-control-surface': '#f6f8f5',
      '--ledger-placeholder': '#606d68',
      '--ledger-primary-solid': '#146258',
      '--ledger-primary-hover': '#0d544c',
      '--ledger-primary-pressed': '#0b453e',
      '--ledger-link-ink': '#146258',
      '--ledger-income-ink': '#1c7059',
      '--ledger-expense-ink': '#aa493a',
      '--fp-blue-fill': '#207365',
      '--fp-green-fill': '#29816b',
      '--fp-red-fill': '#c46147',
    },
    dark: {
      '--ledger-canvas': '#101817',
      '--ledger-bg': '#101817',
      '--ledger-surface': '#1b2624',
      '--ledger-soft': '#253330',
      '--ledger-ink': '#edf5ef',
      '--ledger-secondary': '#a9bcb6',
      '--ledger-line': '#34443f',
      '--ledger-scroll-thumb': '#4c6359',
      '--ledger-selection-bg': '#274b43',
      '--ledger-selection-ink': '#d6f9ec',
      '--ledger-control-line': '#7d918a',
      '--ledger-control-surface': '#253330',
      '--ledger-placeholder': '#a4b6b2',
      '--ledger-primary-solid': '#89d5bf',
      '--ledger-primary-hover': '#a2e5d1',
      '--ledger-primary-pressed': '#72c4ac',
      '--ledger-link-ink': '#89d5bf',
      '--ledger-income-ink': '#88d8b8',
      '--ledger-expense-ink': '#f6a28b',
      '--fp-blue-fill': '#82cdb8',
      '--fp-green-fill': '#88d8b8',
      '--fp-red-fill': '#f6a28b',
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

test('自选色叠加于八套实际明暗基底后，金额、选中态、渐变与按钮均达到对比度要求', async () => {
  const { customProperties, defaultPalette } = await import('../src/design-system/themes/customPalette.ts')
  const css = readFileSync(new URL('../src/design-system/themes/presets.css', import.meta.url), 'utf8')
  const definitions = verifyThemeContract({ css })
  for (const seed of ['#000000', '#FFFFFF', '#ffff00', '#00ffff', '#777777', '#ff0080', '#1100ff', '#395b93']) {
    const colors = { ...defaultPalette, enabled: true, primary: seed, card: seed, income: seed, expense: seed }
    const combined = definitions.map(definition => {
      const tokens = new Map(definition.tokens)
      const overrides = customProperties(colors, definition.scheme)
      for (const [key, value] of Object.entries(overrides)) tokens.set(key, value)
      assert.equal(tokens.get('--ledger-series-income'), tokens.get('--ledger-income'))
      assert.equal(tokens.get('--ledger-series-expense'), tokens.get('--ledger-expense'))
      for (const surface of ['surface-raised', 'surface-subtle', 'surface-field', 'canvas', 'surface']) {
        assert.ok(contrastRatio(tokens.get('--ledger-action'), resolveThemeValue('--ledger-' + surface, tokens, definition.globals)) >= 4.5)
      }
      return { ...definition, tokens }
    })
    verifyThemeContrast(auditThemeColorPairs(combined))
  }
})
