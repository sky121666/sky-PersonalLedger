import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const execute = promisify(execFile)
const webRoot = fileURLToPath(new URL('../', import.meta.url))
const marker = 'export const value = 1\nexport interface Marker { value: number }\n'
const baseFiles = {
  'src/app/assembly.ts': marker,
  'src/router/index.ts': marker,
  'src/views/Legacy.ts': marker,
  'src/components/Legacy.ts': marker,
  'src/stores/legacy.ts': marker,
  'src/api/legacy.ts': marker,
  'src/App.vue': '<script setup lang="ts">const value = 1</script><template><div>{{ value }}</div></template>',
  'src/main.ts': marker,
  'src/modules/alpha/index.ts': "export { value } from './internal'\n",
  'src/modules/alpha/internal.ts': marker,
  'src/modules/alpha/components/local.ts': marker,
  'src/modules/beta/index.ts': "export { value, type Marker } from './private'\n",
  'src/modules/beta/private.ts': marker,
  'src/modules/beta/pages/ReportPage.vue': '<template><div>Report</div></template>',
  'src/modules/beta/pages/annual/index.vue': '<template><div>Annual report</div></template>',
  'src/modules/beta/components/PrivatePage.vue': '<template><div>Private component</div></template>',
  'src/modules/transactions/TransactionsPage.vue': '<template><div>Transactions</div></template>',
  'src/modules/transactions/TemplatesPage.vue': '<template><div>Templates</div></template>',
  'src/platform/http/probe.ts': marker,
  'src/platform/query/probe.ts': marker,
  'src/platform/session/probe.ts': marker,
  'src/shared/format.ts': marker,
  'src/utils/format.ts': marker,
}

const illegalImports = [
  ...['app/assembly', 'router/index', 'views/Legacy', 'components/Legacy'].flatMap((target, index) => [
    {
      file: `src/modules/alpha/alias-${index}.ts`,
      code: `export { value } from '@/${target}'`,
      target: `src/${target}.ts`,
      rule: 'no-modules-to-composition',
    },
    {
      file: `src/modules/alpha/relative-${index}.ts`,
      code: `export { value } from '../../${target}'`,
      target: `src/${target}.ts`,
      rule: 'no-modules-to-composition',
    },
  ]),
  {
    file: 'src/modules/alpha/dynamic.ts',
    code: "export const load = () => import('@/app/assembly')",
    target: 'src/app/assembly.ts',
    rule: 'no-modules-to-composition',
  },
  {
    file: 'src/modules/alpha/require.ts',
    code: "export const load = () => require('../../router')",
    target: 'src/router/index.ts',
    rule: 'no-modules-to-composition',
  },
  {
    file: 'src/modules/alpha/Composition.vue',
    code: '<script setup lang="ts">import { value } from "@/components/Legacy"</script><template><div>{{ value }}</div></template>',
    target: 'src/components/Legacy.ts',
    rule: 'no-modules-to-composition',
  },
  ...['App.vue', 'main.ts'].map((target, index) => ({
    file: `src/modules/alpha/root-${index}.ts`,
    code: `export const load = () => import('@/${target}')`,
    target: `src/${target}`,
    rule: 'no-modules-to-composition',
  })),
  ...['@/modules/beta/private', '../beta/private', '@/modules/beta/../beta/private', '@/modules/alpha/../beta/private'].map((specifier, index) => ({
    file: `src/modules/alpha/private-${index}.ts`,
    code: `export { value } from '${specifier}'`,
    target: 'src/modules/beta/private.ts',
    rule: 'public-module-alpha',
  })),
  {
    file: 'src/modules/alpha/private-dynamic.ts',
    code: "export const load = () => import('../beta/private')",
    target: 'src/modules/beta/private.ts',
    rule: 'public-module-alpha',
  },
  {
    file: 'src/modules/alpha/private-type.ts',
    code: "import type { Marker } from '@/modules/beta/private'\nexport type Result = Marker",
    target: 'src/modules/beta/private.ts',
    rule: 'public-module-alpha',
  },
  {
    file: 'src/modules/alpha/private-import-type.ts',
    code: "export type Result = import('../beta/private').Marker",
    target: 'src/modules/beta/private.ts',
    rule: 'public-module-alpha',
  },
  ...['platform', 'contracts', 'shared', 'design-system'].map(layer => ({
    file: `src/${layer}/legacy-component.ts`,
    code: "export { value } from '@/components/Legacy'",
    target: 'src/components/Legacy.ts',
    rule: 'no-foundation-to-business',
  })),
  {
    file: 'src/platform/relative-business.ts',
    code: "export { value } from '../modules/beta'",
    target: 'src/modules/beta/index.ts',
    rule: 'no-foundation-to-business',
  },
  {
    file: 'src/contracts/dynamic-business.ts',
    code: "export const load = () => import('../app/assembly')",
    target: 'src/app/assembly.ts',
    rule: 'no-foundation-to-business',
  },
  {
    file: 'src/shared/indirect-business.ts',
    code: "export { value } from '@/utils/business-bridge'",
    target: 'src/app/assembly.ts',
    directTarget: 'src/utils/business-bridge.ts',
    rule: 'no-foundation-to-business',
    eslint: false,
  },
  ...['http', 'query', 'session'].map(resource => ({
    file: `src/design-system/${resource}.ts`,
    code: `export { value } from '../platform/${resource}/probe'`,
    target: `src/platform/${resource}/probe.ts`,
    rule: 'no-ui-business-io',
  })),
  {
    file: 'src/design-system/dynamic-axios.ts',
    code: "export const load = () => import('axios')",
    rule: 'no-ui-business-io',
  },
]

const legalFiles = {
  'src/modules/alpha/legal.ts': `
    export { value as local } from './internal'
    export { value as localComponent } from './components/local'
    export { value as other } from '@/modules/beta'
    export { value as explicit } from '@/modules/beta/index'
    export { value as extension } from '@/modules/beta/index.ts'
    export { value as relative } from '../beta'
    export const load = () => import('../beta/index')
    export const format = () => import('@/shared/format')
  `,
  'src/modules/alpha/Legal.vue': '<script setup lang="ts">import { value } from "@/modules/beta"</script><template><div>{{ value }}</div></template>',
  'src/platform/legal.ts': "export { value } from '@/utils/format'",
  'src/contracts/legal.ts': "export { value } from '@/platform/http/probe'",
  'src/shared/legal.ts': "export { value } from './format'",
  'src/design-system/legal.ts': "export { value } from '@/shared/format'",
  'src/app/composition.ts': "export { value } from '@/modules/alpha'",
  'src/app/workspace/routes.ts': `
    export const report = () => import('@/modules/beta/pages/ReportPage.vue')
    export const annual = () => import('@/modules/beta/pages/annual/index.vue')
    export const transactions = () => import('@/modules/transactions/TransactionsPage.vue')
  `,
  'src/router/routes.ts': `
    export const report = () => import('../modules/beta/pages/ReportPage.vue')
    export const templates = () => import('@/modules/transactions/TemplatesPage.vue')
  `,
  'src/composables/public.ts': "export { value } from '@/modules/beta'",
  'src/utils/public.ts': "export { value } from '../modules/beta/index.ts'",
  'src/components/Public.vue': '<script setup lang="ts">import { value } from "@/modules/beta/index"</script><template><div>{{ value }}</div></template>',
  'src/composables/private.test.ts': "export { value } from '@/modules/beta/private'",
  'src/test/private.ts': "export { value } from '@/modules/beta/private'",
}

const privateBridges = [
  ...['composables', 'utils', 'stores', 'api', 'components', 'views'].flatMap(directory => [
    {
      file: `src/${directory}/private-alias.ts`,
      code: "export { value } from '@/modules/beta/private'",
      target: 'src/modules/beta/private.ts',
    },
    {
      file: `src/${directory}/private-relative.ts`,
      code: "export const load = () => import('../modules/beta/private')",
      target: 'src/modules/beta/private.ts',
    },
  ]),
  {
    file: 'src/composables/private-type.ts',
    code: "import type { Marker } from '@/modules/beta/private'\nexport type Result = Marker",
    target: 'src/modules/beta/private.ts',
  },
  {
    file: 'src/utils/private-import-type.ts',
    code: "export type Result = import('../modules/beta/private').Marker",
    target: 'src/modules/beta/private.ts',
  },
  {
    file: 'src/utils/private-require.ts',
    code: "export const load = () => require('../modules/beta/private')",
    target: 'src/modules/beta/private.ts',
  },
  {
    file: 'src/components/Private.vue',
    code: '<script setup lang="ts">import { value } from "@/modules/beta/private"</script><template><div>{{ value }}</div></template>',
    target: 'src/modules/beta/private.ts',
  },
  ...['app/workspace', 'router'].flatMap(directory => [
    {
      file: `src/${directory}/private.ts`,
      code: "export const load = () => import('@/modules/beta/private')",
      target: 'src/modules/beta/private.ts',
    },
    {
      file: `src/${directory}/eager-page.ts`,
      code: "export { default as Page } from '@/modules/beta/pages/ReportPage.vue'",
      target: 'src/modules/beta/pages/ReportPage.vue',
    },
    {
      file: `src/${directory}/mixed-page.ts`,
      code: "import Page from '@/modules/beta/pages/ReportPage.vue'\nexport { Page }\nexport const load = () => import('@/modules/beta/pages/ReportPage.vue')",
      target: 'src/modules/beta/pages/ReportPage.vue',
    },
    {
      file: `src/${directory}/private-component.ts`,
      code: "export const load = () => import('@/modules/beta/components/PrivatePage.vue')",
      target: 'src/modules/beta/components/PrivatePage.vue',
    },
  ]),
  {
    file: 'src/composables/lazy-page.ts',
    code: "export const load = () => import('@/modules/beta/pages/ReportPage.vue')",
    target: 'src/modules/beta/pages/ReportPage.vue',
  },
]

const nativeRequests = [
  ...['', 'window.', 'globalThis.', 'self.'].flatMap((prefix, index) => [
    {
      file: `src/design-system/native-fetch-${index}.ts`,
      code: `export const load = () => ${prefix}fetch('/api/v1/accounts', { credentials: 'include' })`,
    },
    ...['XMLHttpRequest', 'WebSocket', 'EventSource'].map(name => ({
      file: `src/design-system/native-${name}-${index}.ts`,
      code: `export const connect = () => new ${prefix}${name}('/api/v1/events')`,
    })),
  ]),
  {
    file: 'src/design-system/computed-fetch.ts',
    code: "export const load = () => window['fetch']('/api/v1/accounts')",
  },
  {
    file: 'src/design-system/computed-socket.ts',
    code: 'export const connect = () => new globalThis[`WebSocket`]("wss://ledger.invalid")',
  },
  {
    file: 'src/design-system/optional-fetch.ts',
    code: "export const load = () => globalThis.fetch?.('/api/v1/accounts')",
  },
  {
    file: 'src/design-system/fetch-alias.ts',
    code: "const send = fetch\nexport const load = () => send('/api/v1/accounts')",
  },
  {
    file: 'src/design-system/global-alias.ts',
    code: "const send = window.fetch\nexport const load = () => send('/api/v1/accounts')",
  },
  {
    file: 'src/design-system/destructured-fetch.ts',
    code: "const { fetch: send } = globalThis\nexport const load = () => send('/api/v1/accounts')",
  },
  {
    file: 'src/design-system/Native.vue',
    code: '<script setup lang="ts">const load = () => fetch("/api/v1/accounts", { credentials: "include" })</script><template><button @click="load">Load</button></template>',
  },
  {
    file: 'src/design-system/unapproved-resource.ts',
    code: "export const load = () => fetch('https://api.iconify.design/collections', { credentials: 'omit', referrerPolicy: 'no-referrer' })",
  },
]

const unsafeIconRequests = [
  "fetch('/api/v1/accounts', { credentials: 'include' })",
  "fetch('/api/v1/accounts', { credentials: 'omit', referrerPolicy: 'no-referrer' })",
  "fetch('https://api.iconify.design/collections', { credentials: 'include', referrerPolicy: 'no-referrer' })",
  "fetch('https://api.iconify.design/collections', { credentials: 'omit' })",
  "fetch('https://api.iconify.design/collections', { credentials: 'omit', referrerPolicy: 'no-referrer', method: 'POST' })",
  "fetch('https://api.iconify.design/collections', { credentials: 'omit', referrerPolicy: 'no-referrer', headers: { Authorization: 'ledger' } })",
  "fetch('https://api.iconify.design/collections', { credentials: 'omit', referrerPolicy: 'no-referrer', body: 'ledger' })",
  "fetch('https://api.iconify.design/collections', { credentials: 'omit', referrerPolicy: 'no-referrer', ...{} })",
  "fetch('https://api.iconify.design/collections', { credentials: 'omit', referrerPolicy: 'no-referrer', credentials: 'include' })",
  "fetch('https://api.iconify.design.evil.invalid/collections', { credentials: 'omit', referrerPolicy: 'no-referrer' })",
  "fetch(`https://${'api.iconify.design'}/collections`, { credentials: 'omit', referrerPolicy: 'no-referrer' })",
  "fetch(new URL('https://api.iconify.design/collections'), { credentials: 'omit', referrerPolicy: 'no-referrer' })",
  "new XMLHttpRequest()",
  "new window.WebSocket('wss://api.iconify.design/')",
  "new globalThis.EventSource('https://api.iconify.design/events')",
]

async function fixture(context, files) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'ledger-architecture-gates-')))
  context.after(() => rm(directory, { recursive: true, force: true }))
  await symlink(join(webRoot, 'node_modules'), join(directory, 'node_modules'), 'dir')
  await Promise.all(['dependency-cruiser.config.cjs', 'eslint.config.mjs', 'tsconfig.json'].map(name =>
    copyFile(join(webRoot, name), join(directory, name)),
  ))
  await Promise.all(Object.entries({ ...baseFiles, ...files }).map(async ([name, source]) => {
    const path = join(directory, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, source)
  }))
  return directory
}

async function runCommand(directory, command) {
  try {
    const result = await execute(process.execPath, command, { cwd: directory, timeout: 30_000, maxBuffer: 10 * 1024 * 1024 })
    return { status: 0, stdout: result.stdout }
  } catch (error) {
    assert.ok(Number.isInteger(error.code) && error.code > 0, `Gate failed to run: ${error.stderr || error.message}`)
    return { status: error.code, stdout: error.stdout }
  }
}

async function runGate(directory, tool) {
  if (tool === 'depcruise') {
    const command = [join(webRoot, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'), '--config', 'dependency-cruiser.config.cjs']
    const [diagnostics, gate] = await Promise.all([
      runCommand(directory, [...command, '--output-type', 'json', 'src']),
      runCommand(directory, [...command, 'src']),
    ])
    assert.equal(diagnostics.status, 0, 'dependency-cruiser could not produce dependency diagnostics')
    return { status: gate.status, report: JSON.parse(diagnostics.stdout) }
  }
  const result = await runCommand(directory, [join(webRoot, 'node_modules/eslint/bin/eslint.js'), '--format', 'json', '--max-warnings', '0', 'src'])
  return { status: result.status, report: JSON.parse(result.stdout) }
}

test('dependency-cruiser rejects resolved illegal boundaries including foundation bridges', async context => {
  const directory = await fixture(context, {
    ...Object.fromEntries(illegalImports.map(({ file, code }) => [file, code])),
    'src/utils/business-bridge.ts': "export { value } from '@/app/assembly'",
  })
  const { status, report } = await runGate(directory, 'depcruise')
  assert.notEqual(status, 0)
  for (const entry of illegalImports.filter(entry => entry.target)) {
    const source = report.modules.find(module => module.source === entry.file)
    assert.ok(source?.dependencies.some(dependency => dependency.resolved === (entry.directTarget || entry.target) && !dependency.couldNotResolve),
      `Import was not resolved: ${entry.file}`)
  }
  const missed = illegalImports.filter(entry => !report.summary.violations.some(violation =>
    violation.from === entry.file && violation.rule.name === entry.rule && violation.rule.severity === 'error'
      && (!entry.target || violation.to === entry.target),
  ))
  assert.deepEqual(missed.map(entry => entry.file), [], 'Illegal dependency edges were accepted')
})

test('ESLint rejects literal imports, reexports, types, requires and Vue scripts without losing public boundaries', async context => {
  const directory = await fixture(context, {
    ...Object.fromEntries(illegalImports.map(({ file, code }) => [file, code])),
    'src/utils/business-bridge.ts': "export { value } from '@/app/assembly'",
  })
  const { status, report } = await runGate(directory, 'eslint')
  assert.equal(status, 1)
  const rejected = new Set(report.filter(result => result.messages.some(message =>
    message.ruleId === 'architecture/boundaries' && message.severity === 2,
  )).map(result => relative(directory, result.filePath)))
  assert.deepEqual(illegalImports.filter(entry => entry.eslint !== false && !rejected.has(entry.file)).map(entry => entry.file),
    [], 'Illegal imports were accepted')
})

test('both tools allow module public entries, module-local components and lower-layer dependencies', async context => {
  const directory = await fixture(context, legalFiles)
  const results = await Promise.all(['depcruise', 'eslint'].map(async tool => ({ tool, ...await runGate(directory, tool) })))
  for (const result of results) {
    const errors = result.tool === 'depcruise' ? result.report.summary.violations : result.report.filter(entry => entry.errorCount > 0)
    assert.equal(result.status, 0, `${result.tool} rejected legal dependencies: ${JSON.stringify(errors)}`)
  }
})

test('dependency-cruiser still rejects source cycles', async context => {
  const directory = await fixture(context, {
    'src/shared/cycle-first.ts': "export { value } from './cycle-second'",
    'src/shared/cycle-second.ts': "export { value } from './cycle-first'",
  })
  const { status, report } = await runGate(directory, 'depcruise')
  assert.notEqual(status, 0)
  assert.ok(report.summary.violations.some(violation => violation.rule.name === 'no-source-cycles'))
})

test('dependency-cruiser rejects module relays through composables and utils into application composition', async context => {
  const relays = ['composables', 'utils'].flatMap(directory => ['app/assembly', 'router/index'].map((target, index) => ({
    file: `src/modules/alpha/${directory}-relay-${index}.ts`,
    bridge: `src/${directory}/application-relay-${index}.ts`,
    target: `src/${target}.ts`,
    code: `export { value } from '@/${directory}/application-relay-${index}'`,
    bridgeCode: `export { value } from '@/${target}'`,
  })))
  const directory = await fixture(context, Object.fromEntries(relays.flatMap(entry => [
    [entry.file, entry.code],
    [entry.bridge, entry.bridgeCode],
  ])))
  const { status, report } = await runGate(directory, 'depcruise')
  assert.notEqual(status, 0, 'dependency-cruiser accepted modules reaching app/router through shared relays')
  for (const entry of relays) {
    assert.ok(report.summary.violations.some(violation =>
      violation.from === entry.file && violation.to === entry.target
        && violation.rule.name === 'no-modules-to-composition' && violation.rule.severity === 'error',
    ), `Application relay was accepted: ${entry.file}`)
  }
})

for (const tool of ['depcruise', 'eslint']) {
  test(`${tool} rejects shared private bridges and limits application exceptions to lazy route pages`, async context => {
    const directory = await fixture(context, {
      ...Object.fromEntries(privateBridges.map(({ file, code }) => [file, code])),
      'src/modules/alpha/indirect-private.ts': "export { value } from '@/composables/private-alias'",
    })
    const { status, report } = await runGate(directory, tool)
    if (tool === 'depcruise') {
      for (const entry of privateBridges) {
        const source = report.modules.find(module => module.source === entry.file)
        assert.ok(source?.dependencies.some(dependency => dependency.resolved === entry.target && !dependency.couldNotResolve),
          `Import was not resolved: ${entry.file}`)
      }
    }
    const rejected = tool === 'depcruise'
      ? new Set(report.summary.violations.filter(entry => entry.rule.severity === 'error').map(entry => entry.from))
      : new Set(report.filter(entry => entry.messages.some(message =>
        message.ruleId === 'architecture/boundaries' && message.severity === 2,
      )).map(entry => relative(directory, entry.filePath)))
    const missed = privateBridges.filter(entry => !rejected.has(entry.file)).map(entry => entry.file)
    assert.notEqual(status, 0, `${tool} accepted private module bridges: ${missed.join(', ')}`)
    assert.deepEqual(missed, [], 'Private module bridges were accepted')
  })
}

test('ESLint rejects native business networking in public UI including global members and aliases', async context => {
  const directory = await fixture(context, Object.fromEntries(nativeRequests.map(({ file, code }) => [file, code])))
  const { status, report } = await runGate(directory, 'eslint')
  const rejected = new Set(report.filter(entry => entry.messages.some(message =>
    message.ruleId === 'architecture/boundaries' && message.messageId === 'network' && message.severity === 2,
  )).map(entry => relative(directory, entry.filePath)))
  const missed = nativeRequests.filter(entry => !rejected.has(entry.file)).map(entry => entry.file)
  assert.equal(status, 1, `ESLint accepted native UI networking: ${missed.join(', ')}`)
  assert.deepEqual(missed, [], 'Native UI networking was accepted')
})

test('ESLint bounds existing Iconify capability by file, fixed origin, read method and anonymous options', async context => {
  const code = unsafeIconRequests.map(expression => `void ${expression}`).join('\n')
  const directory = await fixture(context, {
    'src/design-system/icons/iconLibrary.ts': code,
    'src/design-system/icons/iconImages.ts': code,
  })
  const { status, report } = await runGate(directory, 'eslint')
  assert.equal(status, 1, 'ESLint accepted unsafe requests in icon resource adapters')
  for (const filename of ['iconLibrary.ts', 'iconImages.ts']) {
    const result = report.find(entry => entry.filePath === join(directory, 'src/design-system/icons', filename))
    const rejectedLines = new Set(result?.messages.filter(message =>
      message.ruleId === 'architecture/boundaries' && message.messageId === 'network' && message.severity === 2,
    ).map(message => message.line))
    assert.deepEqual(unsafeIconRequests.filter((_, index) => !rejectedLines.has(index + 1)), [],
      `${filename} accepted unsafe requests`)
  }
})

test('ESLint preserves anonymous Iconify resources, image rendering, local names and platform transports', async context => {
  const directory = await fixture(context, {
    'src/design-system/icons/iconLibrary.ts': `
      export const load = (path: string, signal: AbortSignal) => fetch(\`https://api.iconify.design/\${path}\`, {
        signal, credentials: 'omit', referrerPolicy: 'no-referrer',
      })
    `,
    'src/design-system/icons/iconImages.ts': `
      export const load = (prefix: string) => window.fetch(\`https://api.iconify.design/\${prefix}.css?icons=test\`, {
        method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer',
      })
    `,
    'src/design-system/Image.vue': '<script setup lang="ts">defineProps<{ url: string }>()</script><template><img :src="url" referrerpolicy="no-referrer" crossorigin="anonymous" alt="" /></template>',
    'src/design-system/local.ts': `
      const fetch = () => 'local'
      const window = { fetch: () => 'local' }
      export const value = fetch() + window.fetch()
      export const preview = (blob: Blob) => URL.createObjectURL(blob)
    `,
    'src/platform/http/native.ts': "export const load = () => fetch('/api/v1/accounts', { credentials: 'include' })",
  })
  const { status, report } = await runGate(directory, 'eslint')
  assert.equal(status, 0, `ESLint rejected supported UI resources: ${JSON.stringify(report.filter(entry => entry.errorCount > 0))}`)
})

test('core Vue views delegate browser storage to their module owners', async context => {
  const cases = {
    accounts: "localStorage.getItem('key')",
    transactions: "window['sessionStorage'].clear()",
    budgets: "const { indexedDB: db } = globalThis",
    classification: "self.localStorage.removeItem('key')",
  }
  const view = code => '<script setup lang="ts">' + code + '</script><template><div /></template>'
  const directory = await fixture(context, {
    ...Object.fromEntries(Object.entries(cases).map(([name, code]) => [`src/modules/${name}/Page.vue`, view(code)])),
    'src/modules/transactions/journal.ts': 'export const owner = () => sessionStorage',
    'src/modules/accounts/Local.vue': view("const localStorage = 'label'; void localStorage"),
  })
  const { status, report } = await runGate(directory, 'eslint')
  assert.equal(status, 1)
  const rejected = report.filter(entry => entry.errorCount).map(entry => {
    assert.ok(entry.messages.every(message => message.messageId === 'storage'))
    return relative(directory, entry.filePath)
  })
  assert.deepEqual(rejected.sort(), Object.keys(cases).map(name => `src/modules/${name}/Page.vue`).sort())
})
