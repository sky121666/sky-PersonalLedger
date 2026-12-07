import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { routeSources, verifyHtmlEntry, verifyLoadingGraph } from './loading-contract.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = resolve(root, process.argv[2] || 'dist')
async function filesWithin(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true })
  return (await Promise.all(entries.map(entry => entry.isDirectory()
    ? filesWithin(resolve(directory, entry.name), `${prefix}${entry.name}/`)
    : `${prefix}${entry.name}`))).flat()
}
try {
  const manifest = JSON.parse(await readFile(resolve(dist, '.vite/manifest.json'), 'utf8'))
  const { base } = JSON.parse(await readFile(resolve(dist, '.vite/loading.json'), 'utf8'))
  if (typeof base !== 'string') throw new Error('Missing build base metadata')
  const routes = routeSources(await readFile(resolve(root, 'src/router/index.ts'), 'utf8'))
  const files = new Set(await filesWithin(dist))
  verifyLoadingGraph(manifest, routes, files)
  verifyHtmlEntry(manifest, files, await readFile(resolve(dist, 'index.html'), 'utf8'), base)
  console.log('Production route loading and fingerprint contract passed.')
} catch (error) {
  console.error(`Production loading check failed: ${error.message}`)
  process.exitCode = 1
}
