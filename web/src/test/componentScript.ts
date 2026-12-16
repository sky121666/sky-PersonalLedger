import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createLedgerQueryClient } from '@/platform/query/client'

const localRequire = createRequire(import.meta.url)

// Execute the actual <script setup> with Vue reactivity. Only browser lifecycle,
// DOM focus and API boundaries are supplied by the test; no business logic is copied.
export function componentScript(file: string, exposed: string[], mocks: Record<string, unknown>, props = {}, globals: Record<string, unknown> = {}) {
  const scope = vue.effectScope()
  const unmount: (() => void)[] = []
  const mounted: (() => void)[] = []
  const emitted: unknown[][] = []
  const reactiveProps = vue.reactive(props)
  const queryClient = createLedgerQueryClient()
  const testApp = vue.createApp({})
  testApp.use(VueQueryPlugin, { queryClient })
  const session = {
    accessToken: 'component-script-fixture',
    userId: 1,
    get sessionGeneration() {
      return (mocks['@/stores/auth'] as { useAuthStore?: () => { sessionGeneration?: number } } | undefined)?.useAuthStore?.().sessionGeneration ?? 0
    },
    refresh: async () => false,
    clearSession() {},
    onExpired() {},
  }
  const sourceRoot = resolve(process.cwd(), 'src')
  // Legacy script fixtures supply public module API doubles. Keep real query
  // composition and subscribe lifecycles, intercepting only the transport API.
  const publicApiFiles: Record<string, Record<string, string>> = {
    '@/modules/accounts': { accountApi: 'modules/accounts/api.ts' },
    '@/modules/classification': { categoryApi: 'modules/classification/categoryApi.ts', tagApi: 'modules/classification/tagApi.ts' },
    '@/modules/family': { familyApi: 'modules/family/api.ts' },
  }
  const apiMocks = new Map<string, Record<string, unknown>>()
  for (const [name, exports] of Object.entries(publicApiFiles)) {
    for (const [symbol, file] of Object.entries(exports)) {
      const mock = mocks[name] as Record<string, unknown> | undefined
      if (mock?.[symbol]) apiMocks.set(resolve(sourceRoot, file), { [symbol]: mock[symbol] })
    }
  }
  const modules = new Map<string, { exports: any }>()
  function evaluate(source: string, fileName: string): any {
    if (modules.has(fileName)) return modules.get(fileName)!.exports
    const module = { exports: {} }
    modules.set(fileName, module)
    const require = (name: string): any => {
      if (name in mocks && !(name in publicApiFiles)) return mocks[name]
      if (name === '@/platform/session/port') return { getSessionPort: () => session, hasSessionPort: () => true }
      if (name === 'vue') return { ...vue, onMounted: (fn: () => void) => mounted.push(fn), onBeforeUnmount: (fn: () => void) => unmount.push(fn) }
      if (name === 'vue-router') return { useRoute: () => ({ path: '/', query: {}, hash: '' }), useRouter: () => ({ push() {}, replace() {} }) }
      if (name === '@lucide/vue' || name.endsWith('.vue')) return {}
      if (name.startsWith('@/') || name.startsWith('.')) {
        const path = name.startsWith('@/') ? resolve(sourceRoot, name.slice(2)) : resolve(dirname(fileName), name)
        const dependency = [path.endsWith('.ts') ? path : path + '.ts', resolve(path, 'index.ts')].find(candidate => existsSync(candidate))
        if (dependency) {
          if (apiMocks.has(dependency)) return apiMocks.get(dependency)
          const actual = evaluate(readFileSync(dependency, 'utf8'), dependency)
          return name in mocks ? { ...actual, ...mocks[name] as object } : actual
        }
        return localRequire(path)
      }
      return localRequire(name)
    }
    // The CommonJS fixture has no Vite transform. Mirror the active build
    // flag so production-only browser code uses the same guard as Vitest.
    const transformed = source.replace(/\bimport\.meta\.env\.PROD\b/g, String(import.meta.env.PROD))
    const compiled = ts.transpileModule(transformed, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
    runInNewContext(compiled, { require, module, exports: module.exports, console, setTimeout, clearTimeout, Date, crypto: globalThis.crypto, document: { activeElement: null }, HTMLElement: class {}, defineProps: () => reactiveProps, defineEmits: () => (...args: unknown[]) => emitted.push(args), defineExpose: () => {}, ...globals })
    return module.exports
  }
  const entryFile = resolve(sourceRoot, file)
  const raw = readFileSync(entryFile, 'utf8').split('<script setup lang="ts">')[1]!.split('</script>')[0]!
  const entry = testApp.runWithContext(() => scope.run(() => evaluate(raw + `\nexports.entry = {${exposed.join(',')}};`, entryFile).entry))
  return { entry, props: reactiveProps as any, emitted, queryClient, mount: () => mounted.forEach(fn => fn()), unmount: () => { unmount.forEach(fn => fn()); scope.stop(); queryClient.clear(); queryClient.unmount() } }
}

export function deferred<T = any>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

export async function flushWork(turns = 16) {
  for (let i = 0; i < turns; i++) await vue.nextTick()
}
