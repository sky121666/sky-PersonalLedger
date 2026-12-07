const { readdirSync } = require('node:fs')
const { join } = require('node:path')

const modules = readdirSync(join(__dirname, 'src/modules'), { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name)
const compositionPath = '^src/(app|router|views|components)/|^src/(App\\.vue|main\\.[jt]s)$'
const businessPath = '^src/(app|modules|views|router|stores|api|components)/|^src/(App\\.vue|main\\.[jt]s)$'
const publicModulePath = '^src/modules/[^/]+/index\\.ts$'
const routePagePath = '^src/modules/([^/]+/pages/.+|transactions/(Transactions|Templates)Page)\\.vue$'

module.exports = {
  forbidden: [
    {
      name: 'no-source-cycles',
      severity: 'error',
      from: { path: '^src/', pathNot: ['\\.test\\.ts$', '^src/test/'] },
      to: { circular: true },
    },
    {
      name: 'no-modules-to-composition',
      severity: 'error',
      from: { path: '^src/modules/', pathNot: ['\\.test\\.ts$'] },
      to: { path: compositionPath, reachable: true },
    },
    {
      name: 'no-shared-to-module-private',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/(modules|app|router)/', '\\.test\\.ts$', '^src/test/'] },
      to: { path: '^src/modules/', pathNot: publicModulePath },
    },
    {
      name: 'no-composition-to-module-private',
      severity: 'error',
      from: { path: '^src/(app|router)/', pathNot: ['\\.test\\.ts$'] },
      to: { path: '^src/modules/', pathNot: [publicModulePath, routePagePath] },
    },
    {
      name: 'no-eager-module-pages',
      severity: 'error',
      from: { path: '^src/(app|router)/', pathNot: ['\\.test\\.ts$'] },
      to: { path: routePagePath, dynamic: false },
    },
    {
      name: 'no-foundation-to-business',
      severity: 'error',
      from: { path: '^src/(platform|contracts|shared|design-system)/', pathNot: ['\\.test\\.ts$'] },
      to: { path: businessPath, reachable: true },
    },
    {
      name: 'no-ui-business-io',
      severity: 'error',
      from: { path: '^src/design-system/', pathNot: ['\\.test\\.ts$'] },
      to: {
        path: '^src/platform/(http|query|session)/|^src/utils/request\\.ts$|(^|/)node_modules/(axios|vue-router|@tanstack/vue-query)/',
        reachable: true,
      },
    },
    ...modules.map(name => ({
      name: `public-module-${name}`,
      severity: 'error',
      from: { path: `^src/modules/${name}/`, pathNot: ['\\.test\\.ts$'] },
      to: { path: '^src/modules/', pathNot: [`^src/modules/${name}/`, publicModulePath] },
    })),
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.test\\.ts$|^src/test/' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { extensions: ['.ts', '.vue', '.js', '.mjs', '.json'] },
  },
}
