import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'eslint/config'
import vue from 'eslint-plugin-vue'
import typescript from 'typescript-eslint'

const sourceRoot = fileURLToPath(new URL('./src/', import.meta.url))
const foundationPath = /^(platform|contracts|shared|design-system)\//
const compositionPath = /^(app|router|views|components)(\/|$)|^(App(?:\.vue)?|main(?:\.[jt]s)?)$/
const businessPath = /^(app|modules|views|router|stores|api|components)(\/|$)|^(App(?:\.vue)?|main(?:\.[jt]s)?)$/
const uiTransportPath = /^platform\/(http|query|session)(\/|$)|^utils\/request(?:\.ts)?$/
const uiTransportPackage = /^(axios|vue-router|@tanstack\/vue-query)(\/|$)/
const publicModulePath = /^modules\/[^/]+(?:\/index(?:\.ts)?)?$/
const applicationDirectory = /^(app|router)\//
const routePagePath = /^modules\/([^/]+\/pages\/.+|transactions\/(Transactions|Templates)Page)\.vue$/
const nativeNetworkNames = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'])
const browserGlobalNames = new Set(['window', 'globalThis', 'self'])
const iconResourcePath = /^design-system\/icons\/(iconLibrary|iconImages)\.ts$/

function sourcePath(filename) {
  return relative(sourceRoot, filename).split(sep).join('/')
}

function importPath(filename, specifier) {
  const path = specifier.split(/[?#]/)[0]
  if (path.startsWith('@/')) return sourcePath(resolve(sourceRoot, path.slice(2))).replace(/\/$/, '')
  if (path.startsWith('.')) return sourcePath(resolve(dirname(filename), path)).replace(/\/$/, '')
  return ''
}

function literalValue(node) {
  if (typeof node?.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  if (node?.type === 'TSLiteralType') return literalValue(node.literal)
}

function memberName(node) {
  return node.computed ? literalValue(node.property) : node.property.name
}

const dependencyBoundaries = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      foundation: '基础层不可反向依赖应用装配、业务模块或旧页面与组件。',
      composition: '业务模块不可依赖 app、Router 或旧页面与组件；跨业务装配由应用层负责。',
      public: '共享代码与跨模块协作必须通过模块公开入口；仅 app/router 可直接懒加载模块路由页。',
      ui: '公共 UI 只接收属性和事件，不读取业务、路由、会话或服务端状态。',
      network: '公共 UI 不可直接使用原生网络 API；仅现有图标适配器允许固定 Iconify 源的无凭据 GET 资源请求。',
    },
  },
  create(context) {
    const filename = context.filename
    const source = sourcePath(filename)
    const sourceModule = /^modules\/([^/]+)\//.exec(source)?.[1]
    const publicUI = source.startsWith('design-system/')
    function check(node, dynamic = false) {
      const specifier = literalValue(node)
      if (typeof specifier !== 'string') return
      const target = importPath(filename, specifier)
      const targetModule = /^modules\/([^/]+)(\/|$)/.exec(target)?.[1]
      let messageId
      if (foundationPath.test(source) && businessPath.test(target)) messageId = 'foundation'
      else if (source.startsWith('design-system/') && (uiTransportPath.test(target) || uiTransportPackage.test(specifier))) messageId = 'ui'
      else if (sourceModule && compositionPath.test(target)) messageId = 'composition'
      else if (targetModule && sourceModule !== targetModule && !publicModulePath.test(target)
        && !(applicationDirectory.test(source) && dynamic && routePagePath.test(target))) messageId = 'public'
      if (messageId) context.report({ node, messageId })
    }
    function globalReference(node) {
      if (node.type !== 'Identifier') return false
      const reference = context.sourceCode.getScope(node).references.find(entry => entry.identifier === node)
      return reference && reference.isValueReference !== false && !reference.resolved?.defs.length
    }
    function browserGlobal(node) {
      if (node.type === 'Identifier') return browserGlobalNames.has(node.name) && globalReference(node)
      return node.type === 'MemberExpression' && browserGlobalNames.has(memberName(node)) && browserGlobal(node.object)
    }
    function anonymousIconFetch(node) {
      const call = node.parent
      if (!iconResourcePath.test(source) || call?.type !== 'CallExpression' || call.callee !== node || call.arguments.length !== 2) return false
      const [url, options] = call.arguments
      const prefix = url.type === 'TemplateLiteral' ? url.quasis[0].value.cooked : literalValue(url)
      if (!prefix?.startsWith('https://api.iconify.design/') || options.type !== 'ObjectExpression') return false
      const settings = new Map()
      for (const property of options.properties) {
        if (property.type !== 'Property' || property.kind !== 'init' || property.method) return false
        const key = property.computed ? literalValue(property.key) : property.key.name ?? literalValue(property.key)
        if (!['signal', 'credentials', 'referrerPolicy', 'method'].includes(key) || settings.has(key)) return false
        settings.set(key, property.value)
      }
      return literalValue(settings.get('credentials')) === 'omit'
        && literalValue(settings.get('referrerPolicy')) === 'no-referrer'
        && (!settings.has('method') || literalValue(settings.get('method')) === 'GET')
    }
    function checkNetwork(node, name) {
      if (name !== 'fetch' || !anonymousIconFetch(node)) context.report({ node, messageId: 'network' })
    }
    function checkDestructuring(pattern, target) {
      if (!publicUI || pattern?.type !== 'ObjectPattern' || !target || !browserGlobal(target)) return
      for (const property of pattern.properties) {
        if (property.type !== 'Property') continue
        const name = property.computed ? literalValue(property.key) : property.key.name ?? literalValue(property.key)
        if (nativeNetworkNames.has(name)) checkNetwork(property, name)
      }
    }
    return {
      ImportDeclaration: node => check(node.source),
      ExportNamedDeclaration: node => check(node.source),
      ExportAllDeclaration: node => check(node.source),
      ImportExpression: node => check(node.source, true),
      TSImportType: node => check(node.argument),
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') check(node.arguments[0])
      },
      Identifier(node) {
        if (publicUI && nativeNetworkNames.has(node.name) && globalReference(node)) checkNetwork(node, node.name)
      },
      MemberExpression(node) {
        if (!publicUI || !nativeNetworkNames.has(memberName(node)) || !browserGlobal(node.object)) return
        checkNetwork(node, memberName(node))
      },
      VariableDeclarator: node => checkDestructuring(node.id, node.init),
      AssignmentExpression: node => checkDestructuring(node.left, node.right),
    }
  },
}

export default defineConfig([
  { ignores: ['src/contracts/generated/**', '**/*.test.ts', 'src/test/**'] },
  ...vue.configs['flat/base'],
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { parser: typescript.parser },
  },
  {
    files: ['src/**/*.vue'],
    languageOptions: { parserOptions: { parser: typescript.parser } },
  },
  {
    files: ['src/**/*.{ts,tsx,vue,js,mjs,cjs}'],
    plugins: { architecture: { rules: { boundaries: dependencyBoundaries } } },
    rules: {
      'architecture/boundaries': 'error',
    },
  },
])
