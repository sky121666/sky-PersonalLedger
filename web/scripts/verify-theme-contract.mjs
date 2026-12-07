import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REQUIRED_THEME_TOKENS, THEME_IDS } from '../src/design-system/themes/contract.ts'
import { THEMES } from '../src/design-system/themes/registry.ts'

function splitOutsideFunctions(source, delimiter) {
  const parts = []
  let start = 0
  let depth = 0
  let quote = ''
  for (let index = 0; index < source.length; index++) {
    const character = source[index]
    if (quote) {
      if (character === '\\') index++
      else if (character === quote) quote = ''
    } else if (character === '"' || character === "'") quote = character
    else if (character === '(' || character === '[') depth++
    else if (character === ')' || character === ']') depth--
    else if (character === delimiter && depth === 0) {
      parts.push(source.slice(start, index).trim())
      start = index + 1
    }
    if (depth < 0) throw new Error('Invalid CSS: unbalanced expression')
  }
  if (quote || depth) throw new Error('Invalid CSS: unclosed expression')
  parts.push(source.slice(start).trim())
  return parts.filter(Boolean)
}

export function parseThemeCss(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = []
  let cursor = 0
  while (cursor < source.length) {
    if (!source.slice(cursor).trim()) break
    const opening = source.indexOf('{', cursor)
    if (opening < 0) throw new Error('Invalid CSS: missing block')
    let closing = opening
    let depth = 1
    let quote = ''
    while (++closing < source.length && depth) {
      const character = source[closing]
      if (quote) {
        if (character === '\\') closing++
        else if (character === quote) quote = ''
      } else if (character === '"' || character === "'") quote = character
      else if (character === '{') depth++
      else if (character === '}') depth--
    }
    if (depth || quote) throw new Error('Invalid CSS: unclosed block')
    closing--
    const selectors = splitOutsideFunctions(source.slice(cursor, opening), ',')
    if (!selectors.length) throw new Error('Invalid CSS: missing selector')
    const body = source.slice(opening + 1, closing)
    if (/^@(layer|media|supports)\b/.test(selectors[0])) {
      rules.push(...parseThemeCss(body))
      cursor = closing + 1
      continue
    }
    if (selectors.some(selector => selector.startsWith('@') && !/^@theme(?:\s+inline)?$/.test(selector))) {
      throw new Error('Invalid CSS: presets require explicit selectors')
    }
    const tokens = new Map()
    for (const declaration of splitOutsideFunctions(body, ';')) {
      const separator = declaration.indexOf(':')
      const name = declaration.slice(0, separator).trim()
      const value = declaration.slice(separator + 1).trim()
      if (separator < 1 || !/^[\w-]+$/.test(name) || !value) {
        throw new Error(`Invalid CSS declaration: ${declaration}`)
      }
      if (tokens.has(name)) throw new Error(`Duplicate CSS role: ${name}`)
      tokens.set(name, value)
    }
    rules.push({ selectors, tokens })
    cursor = closing + 1
  }
  return rules
}

export function resolveThemeValue(name, tokens, globals = new Map(), ancestors = []) {
  if (ancestors.includes(name)) throw new Error(`Cyclic role: ${[...ancestors, name].join(' -> ')}`)
  const value = tokens.get(name) ?? globals.get(name)
  if (!value) throw new Error(`Unresolved role: ${name}`)
  const resolved = value.replace(/var\(\s*(--[\w-]+)\s*\)/g,
    (_match, dependency) => resolveThemeValue(dependency, tokens, globals, [...ancestors, name]))
  if (resolved.includes('var(')) throw new Error(`Unsupported role reference: ${name}`)
  return resolved
}

export function verifyThemeContract({ css, themes = THEMES }) {
  const metadata = new Map()
  const allowedMetadata = new Set(['id', 'name', 'description', 'material'])
  for (const theme of themes) {
    if (metadata.has(theme.id)) throw new Error(`Duplicate metadata: ${theme.id}`)
    if (!THEME_IDS.includes(theme.id) || Object.keys(theme).some(key => !allowedMetadata.has(key))
      || ['name', 'description', 'material'].some(key => typeof theme[key] !== 'string' || !theme[key].trim())) {
      throw new Error(`Invalid metadata: ${theme.id}`)
    }
    metadata.set(theme.id, theme)
  }
  for (const themeId of THEME_IDS) {
    if (!metadata.has(themeId)) throw new Error(`Missing metadata: ${themeId}`)
  }

  const rules = parseThemeCss(css)
  const globals = new Map(rules.filter(rule => rule.selectors.includes(':root')).flatMap(rule => [...rule.tokens]))
  const definitions = new Map()
  const themeAttribute = /\[\s*data-ledger-theme\s*=\s*(?:"([^"]*)"|'([^']*)'|([\w-]+))\s*\]/
  const schemeAttribute = /\[\s*data-ledger-scheme\s*=\s*(?:"([^"]*)"|'([^']*)'|([\w-]+))\s*\]/
  for (const rule of rules) {
    for (const selector of rule.selectors) {
      const themeMatch = themeAttribute.exec(selector)
      const schemeMatch = schemeAttribute.exec(selector)
      if (!themeMatch && !schemeMatch) continue
      if (!themeMatch || !schemeMatch) throw new Error(`Incomplete theme selector: ${selector}`)
      const themeId = themeMatch[1] ?? themeMatch[2] ?? themeMatch[3]
      const scheme = schemeMatch[1] ?? schemeMatch[2] ?? schemeMatch[3]
      if (!metadata.has(themeId)) throw new Error(`Unknown CSS theme: ${themeId}`)
      if (scheme !== 'light' && scheme !== 'dark') throw new Error(`Unknown scheme: ${scheme}`)
      if (selector.replace(themeAttribute, '').replace(schemeAttribute, '').trim()) {
        throw new Error(`Local theme selector required: ${selector}`)
      }
      const identity = `${themeId}/${scheme}`
      if (definitions.has(identity)) throw new Error(`Duplicate scheme: ${identity}`)
      for (const name of REQUIRED_THEME_TOKENS) {
        if (!rule.tokens.has(name)) throw new Error(`Missing role: ${identity} ${name}`)
        resolveThemeValue(name, rule.tokens, globals)
      }
      if (rule.tokens.get('--ledger-material') !== metadata.get(themeId).material) {
        throw new Error(`Material mismatch: ${identity}`)
      }
      if (rule.tokens.has('color-scheme') && rule.tokens.get('color-scheme') !== scheme) {
        throw new Error(`Color scheme mismatch: ${identity}`)
      }
      definitions.set(identity, { themeId, scheme, tokens: rule.tokens, globals })
    }
  }
  for (const themeId of THEME_IDS) {
    for (const scheme of ['light', 'dark']) {
      if (!definitions.has(`${themeId}/${scheme}`)) throw new Error(`Missing scheme: ${themeId}/${scheme}`)
    }
  }
  for (const [selector, scheme] of [[':root', 'light'], ['.dark', 'dark']]) {
    const fallback = new Map(rules.filter(rule => rule.selectors.includes(selector)).flatMap(rule => [...rule.tokens]))
    const definition = definitions.get(`classic/${scheme}`)
    for (const name of REQUIRED_THEME_TOKENS) {
      if (!fallback.has(name)) throw new Error(`Missing classic fallback: ${scheme} ${name}`)
      if (resolveThemeValue(name, fallback, globals) !== resolveThemeValue(name, definition.tokens, globals)) {
        throw new Error(`Classic fallback mismatch: ${scheme} ${name}`)
      }
    }
  }
  return [...definitions.values()]
}

function srgbChannels(color, requireOpaque = true) {
  const hexadecimal = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(color.trim())
  if (hexadecimal) {
    const expanded = hexadecimal[1].length === 3 ? [...hexadecimal[1]].map(digit => digit + digit).join('') : hexadecimal[1]
    return [0, 2, 4].map(index => Number.parseInt(expanded.slice(index, index + 2), 16) / 255)
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%)?)?\s*\)$/i.exec(color)
  if (!rgb || requireOpaque && rgb[4] && Number(rgb[4]) !== (rgb[5] ? 100 : 1)
    || rgb?.[4] && Number(rgb[4]) > (rgb[5] ? 100 : 1)
    || rgb.slice(1, 4).some(value => Number(value) > 255)) {
    throw new Error(`Expected opaque sRGB color: ${color}`)
  }
  return rgb.slice(1, 4).map(value => Number(value) / 255)
}

export function contrastRatio(foreground, background) {
  const luminance = color => {
    const linear = srgbChannels(color).map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
  }
  const foregroundLuminance = luminance(foreground)
  const backgroundLuminance = luminance(background)
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05)
}

export function auditThemeColorPairs(definitions) {
  const pairs = []
  const textSurfaces = ['canvas', 'surface', 'surface-subtle', 'surface-raised', 'surface-overlay', 'surface-field', 'finance-canvas']
  const textRoles = ['text', 'text-secondary', 'text-placeholder']
  const colorPairs = textSurfaces.flatMap(background => textRoles.map(foreground => [foreground, background, 4.5]))
  colorPairs.push(
    ['text-on-action', 'action', 4.5],
    ['text-on-action', 'action-hover', 4.5],
    ['text-on-action', 'action-pressed', 4.5],
    ['text-on-action', 'selected-control', 4.5],
    ['selection-text', 'selection', 4.5],
    ['chart-tooltip-text', 'chart-tooltip', 4.5],
    ['chart-axis', 'surface', 4.5],
    ['chart-axis', 'canvas', 4.5],
  )
  for (const status of ['success', 'warning', 'error', 'info']) {
    colorPairs.push([`${status}-text`, `${status}-surface`, 4.5], [`${status}-text`, 'surface', 4.5])
  }
  for (const financial of ['income', 'expense', 'transfer', 'neutral', 'unknown']) {
    colorPairs.push([financial, 'surface', 4.5], [financial, 'canvas', 4.5])
  }
  for (const boundary of ['control-line', 'focus-ring']) {
    for (const background of ['canvas', 'surface', 'surface-field']) colorPairs.push([boundary, background, 3])
  }
  for (const series of ['series-income', 'series-expense', 'series-1', 'series-2', 'series-3', 'series-4', 'series-5', 'series-6']) {
    colorPairs.push([series, 'surface', 3], [series, 'canvas', 3])
  }
  for (const definition of definitions) {
    for (const [foregroundRole, backgroundRole, minimum] of colorPairs) {
      const foreground = `--ledger-${foregroundRole}`
      const background = `--ledger-${backgroundRole}`
      const foregroundColor = resolveThemeValue(foreground, definition.tokens, definition.globals)
      const backgroundColor = resolveThemeValue(background, definition.tokens, definition.globals)
      const ratio = contrastRatio(foregroundColor, backgroundColor)
      pairs.push({ themeId: definition.themeId, scheme: definition.scheme, foreground, background, foregroundColor, backgroundColor, ratio, minimum, pass: ratio >= minimum })
    }
  }
  return pairs
}

export const CLASSIC_CONTRAST_BASELINE = [
  { scheme: 'light', foreground: '--ledger-text-placeholder', background: '--ledger-canvas', minimum: 4.301291536418393 },
  { scheme: 'light', foreground: '--ledger-text-placeholder', background: '--ledger-surface-subtle', minimum: 4.183863543713324 },
  { scheme: 'light', foreground: '--ledger-text-placeholder', background: '--ledger-finance-canvas', minimum: 4.358842805482658 },
  { scheme: 'light', foreground: '--ledger-control-line', background: '--ledger-canvas', minimum: 1.2599017778624118 },
  { scheme: 'light', foreground: '--ledger-control-line', background: '--ledger-surface', minimum: 1.4058877226384663 },
  { scheme: 'light', foreground: '--ledger-control-line', background: '--ledger-surface-field', minimum: 1.3345604348667144 },
  { scheme: 'dark', foreground: '--ledger-control-line', background: '--ledger-canvas', minimum: 2.3970965753282165 },
  { scheme: 'dark', foreground: '--ledger-control-line', background: '--ledger-surface', minimum: 1.8063821822581947 },
  { scheme: 'dark', foreground: '--ledger-control-line', background: '--ledger-surface-field', minimum: 1.632828750582323 },
]

export function verifyThemeContrast(pairs) {
  const exceptions = []
  const failures = []
  for (const pair of pairs) {
    if (pair.pass) continue
    const baseline = pair.themeId === 'classic' && CLASSIC_CONTRAST_BASELINE.find(candidate =>
      candidate.scheme === pair.scheme && candidate.foreground === pair.foreground && candidate.background === pair.background)
    if (baseline && pair.ratio >= baseline.minimum) {
      exceptions.push({ ...pair, legacyFloor: baseline.minimum })
    } else {
      failures.push(`Insufficient contrast: ${pair.themeId}/${pair.scheme} ${pair.foreground} on ${pair.background}: ${pair.ratio.toFixed(6)} < ${baseline ? `legacy floor ${baseline.minimum}` : pair.minimum}`)
    }
  }
  if (failures.length) throw new Error(failures.join('\n'))
  return { exceptions }
}

export function verifyNoGreenThemeColors(definitions) {
  let checked = 0
  for (const definition of definitions) {
    if (definition.themeId === 'classic') continue
    for (const name of definition.tokens.keys()) {
      const value = resolveThemeValue(name, definition.tokens, definition.globals)
      for (const match of value.matchAll(/#[\da-f]{3,8}\b|rgba?\([^)]*\)/gi)) {
        const [red, green, blue] = srgbChannels(match[0], false)
        const maximum = Math.max(red, green, blue)
        const minimum = Math.min(red, green, blue)
        const delta = maximum - minimum
        checked++
        if (delta < 0.02) continue
        const hue = ((maximum === red ? (green - blue) / delta : maximum === green ? (blue - red) / delta + 2 : (red - green) / delta + 4) * 60 + 360) % 360
        const saturation = delta / (1 - Math.abs(maximum + minimum - 1))
        if (hue >= 70 && hue <= 185 && saturation >= 0.08) {
          throw new Error(`Green system color: ${definition.themeId}/${definition.scheme} ${name}: ${match[0]}`)
        }
      }
    }
  }
  return checked
}

export function verifyThemeMappings({ definitions, sources }) {
  const expected = {
    legacy: {
      '--ledger-bg': '--ledger-finance-canvas',
      '--ledger-soft': '--ledger-surface-subtle',
      '--ledger-ink': '--ledger-text',
      '--ledger-secondary': '--ledger-text-secondary',
      '--ledger-selection-bg': '--ledger-selection',
      '--ledger-selection-ink': '--ledger-selection-text',
      '--ledger-control-surface': '--ledger-surface-field',
      '--ledger-placeholder': '--ledger-text-placeholder',
      '--ledger-primary-solid': '--ledger-action',
      '--ledger-primary-hover': '--ledger-action-hover',
      '--ledger-primary-pressed': '--ledger-action-pressed',
      '--ledger-link-ink': '--ledger-link',
      '--ledger-income-ink': '--ledger-income',
      '--ledger-expense-ink': '--ledger-expense',
      '--fp-bg': '--ledger-finance-canvas',
      '--fp-surface': '--ledger-surface',
      '--fp-solid': '--ledger-surface',
      '--fp-soft': '--ledger-surface-subtle',
      '--fp-ink': '--ledger-text',
      '--fp-secondary': '--ledger-text-secondary',
      '--fp-line': '--ledger-line',
      '--fp-blue': '--ledger-link',
      '--fp-blue-soft': '--ledger-action-subtle',
      '--fp-green': '--ledger-income',
      '--fp-red': '--ledger-expense',
      '--fp-blue-fill': '--ledger-series-1',
      '--fp-green-fill': '--ledger-series-income',
      '--fp-red-fill': '--ledger-series-expense',
    },
    tailwind: {
      '--color-primary': '--ledger-action',
      '--color-primary-solid': '--ledger-action',
      '--color-primary-hover': '--ledger-action-hover',
      '--color-primary-pressed': '--ledger-action-pressed',
      '--color-on-action': '--ledger-text-on-action',
      '--color-success': '--ledger-success-text',
      '--color-warning': '--ledger-warning-text',
      '--color-danger': '--ledger-error-text',
      '--color-error': '--ledger-error-text',
      '--color-info': '--ledger-info-text',
      '--radius-xl': '--ledger-card-radius',
      '--radius-2xl': '--ledger-dialog-radius',
    },
    nuxt: {
      '--ui-primary': '--ledger-action',
      '--ui-secondary': '--ledger-transfer',
      '--ui-success': '--ledger-success-text',
      '--ui-warning': '--ledger-warning-text',
      '--ui-error': '--ledger-error-text',
      '--ui-info': '--ledger-info-text',
      '--ui-text': '--ledger-text',
      '--ui-text-highlighted': '--ledger-text',
      '--ui-text-muted': '--ledger-text-secondary',
      '--ui-text-toned': '--ledger-text-secondary',
      '--ui-text-dimmed': '--ledger-text-placeholder',
      '--ui-text-inverted': '--ledger-text-on-action',
      '--ui-bg': '--ledger-surface',
      '--ui-bg-muted': '--ledger-surface-field',
      '--ui-bg-elevated': '--ledger-surface-subtle',
      '--ui-bg-accented': '--ledger-selection',
      '--ui-bg-inverted': '--ledger-action',
      '--ui-border': '--ledger-line',
      '--ui-border-muted': '--ledger-line',
      '--ui-border-accented': '--ledger-control-line',
      '--ui-border-inverted': '--ledger-action',
      '--ui-chart-1': '--ledger-series-1',
      '--ui-chart-2': '--ledger-series-2',
      '--ui-chart-3': '--ledger-series-3',
      '--ui-chart-4': '--ledger-series-4',
      '--ui-chart-5': '--ledger-series-5',
      '--ui-chart-6': '--ledger-series-6',
      '--ui-radius': '--ledger-control-radius',
      '--ui-container': '--ledger-wide-width',
    },
  }
  let checked = 0
  for (const [sourceName, required] of Object.entries(expected)) {
    if (typeof sources[sourceName] !== 'string') throw new Error(`Missing mapping source: ${sourceName}`)
    const rules = parseThemeCss(sources[sourceName])
    const declarations = rules.flatMap(rule => [...rule.tokens])
    for (const [name, value] of declarations) {
      if (REQUIRED_THEME_TOKENS.includes(name)) throw new Error(`Canonical role must stay in presets: ${name}`)
      if (/#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|color|color-mix)\s*\(/i.test(value)) {
        throw new Error(`Color source must stay in presets: ${sourceName} ${name}`)
      }
    }
    const mappings = new Map(declarations.filter(([name]) => name.startsWith('--')))
    for (const [name, target] of Object.entries(required)) {
      if (!mappings.has(name)) throw new Error(`Missing mapping: ${sourceName} ${name}`)
      if (mappings.get(name) !== `var(${target})`) throw new Error(`Mapping mismatch: ${sourceName} ${name}`)
    }
    for (const definition of definitions) {
      const tokens = new Map([...definition.tokens, ...mappings])
      for (const name of mappings.keys()) {
        resolveThemeValue(name, tokens, definition.globals)
        checked++
      }
    }
  }
  return checked
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argumentsList = process.argv.slice(2)
    if (argumentsList.length && (argumentsList.length !== 2 || argumentsList[0] !== '--css')) {
      throw new Error('Usage: node scripts/verify-theme-contract.mjs [--css path]')
    }
    const cssFile = argumentsList[1] ?? fileURLToPath(new URL('../src/design-system/themes/presets.css', import.meta.url))
    const definitions = verifyThemeContract({ css: readFileSync(cssFile, 'utf8') })
    verifyNoGreenThemeColors(definitions)
    const mappings = verifyThemeMappings({
      definitions,
      sources: {
        legacy: readFileSync(new URL('../src/assets/design-tokens.css', import.meta.url), 'utf8'),
        tailwind: readFileSync(new URL('../src/assets/theme.css', import.meta.url), 'utf8'),
        nuxt: readFileSync(new URL('../src/design-system/theme.css', import.meta.url), 'utf8'),
      },
    })
    const pairs = auditThemeColorPairs(definitions)
    const { exceptions } = verifyThemeContrast(pairs)
    console.log(`Theme contract verified: ${THEME_IDS.length} themes, ${definitions.length} schemes, ${REQUIRED_THEME_TOKENS.length} required roles per scheme.`)
    console.log(`Theme mappings: ${mappings} resolved; new system roles contain no green.`)
    console.log(`Opaque color pairs: ${pairs.length} checked; ${pairs.filter(pair => pair.pass).length} meet thresholds; ${exceptions.length} unresolved legacy limits within their fixed baseline.`)
    for (const pair of exceptions) {
      console.log(`Legacy limit: classic/${pair.scheme} ${pair.foreground} on ${pair.background}: ${pair.ratio.toFixed(6)}; floor ${pair.legacyFloor}; target ${pair.minimum}.`)
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
