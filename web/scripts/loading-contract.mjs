import ts from 'typescript'
import { posix } from 'node:path'

export function routeSources(routerSource, routerFile = 'src/router/index.ts') {
  const routes = new Set()
  const source = ts.createSourceFile('router.ts', routerSource, ts.ScriptTarget.Latest, true)
  if (source.parseDiagnostics.length) throw new Error('Cannot parse router source')
  const isImport = node => ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
  function visit(node) {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly
      && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.endsWith('.vue')) {
      throw new Error(`Route view must be loaded on demand: ${node.moduleSpecifier.text}`)
    }
    if (ts.isPropertyAssignment(node) && node.name.getText(source).replace(/['"]/g, '') === 'component'
      && (!ts.isArrowFunction(node.initializer) || !isImport(node.initializer.body))) {
      throw new Error('Route component must use a lazy import')
    }
    if (isImport(node)) {
      if (node.arguments.length !== 1 || !ts.isStringLiteral(node.arguments[0])) {
        throw new Error('Route import must use a static string literal')
      }
      const loader = node.parent
      if (!ts.isArrowFunction(loader) || loader.body !== node
        || !ts.isPropertyAssignment(loader.parent) || loader.parent.name.getText(source).replace(/['"]/g, '') !== 'component') {
        throw new Error('Route import must be deferred inside a component loader')
      }
      const name = node.arguments[0].text
      const path = name.startsWith('@/') ? `src/${name.slice(2)}`
        : name.startsWith('.') ? posix.normalize(posix.join(posix.dirname(routerFile), name)) : ''
      if (!path.startsWith('src/') || !path.endsWith('.vue')) throw new Error(`Unsupported route import: ${name}`)
      routes.add(path)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  if (!routes.size) throw new Error('No route views discovered; cannot verify loading')
  return [...routes]
}

export function staticResources(manifest, entry, seen = new Set()) {
  if (seen.has(entry)) return new Set()
  const chunk = manifest[entry]
  if (!chunk) throw new Error(`Missing manifest dependency: ${entry}`)
  seen.add(entry)
  return new Set([
    chunk.file, ...(chunk.css || []), ...(chunk.assets || []),
    ...(chunk.imports || []).flatMap(key => [...staticResources(manifest, key, seen)]),
  ])
}

export function verifyLoadingGraph(manifest, routes, files) {
  const entries = Object.entries(manifest).filter(([, chunk]) => chunk.isEntry)
  if (!entries.length) throw new Error('Missing production entry')
  for (const [key, chunk] of Object.entries(manifest)) {
    for (const dependency of [...(chunk.imports || []), ...(chunk.dynamicImports || [])]) {
      if (!manifest[dependency]) throw new Error(`Missing manifest dependency: ${dependency} from ${key}`)
    }
    for (const file of [chunk.file, ...(chunk.css || []), ...(chunk.assets || [])]) {
      if (typeof file !== 'string' || file.startsWith('/') || file.split('/').includes('..') || !files.has(file)) {
        throw new Error(`Missing or invalid production resource: ${file}`)
      }
      // JS/CSS filenames must change with their content for long-lived caching.
      if (/\.(js|css)$/.test(file) && !/^assets\/.+-[A-Za-z0-9_-]{8,}\.(js|css)$/.test(file)) {
        throw new Error(`Production resource needs a content fingerprint: ${file}`)
      }
    }
  }
  for (const source of routes) {
    if (!manifest[source]?.isDynamicEntry) throw new Error(`Route has no lazy production entry: ${source}`)
  }
  for (const [key] of entries) {
    const initial = staticResources(manifest, key)
    for (const source of routes) {
      if (initial.has(manifest[source].file)) throw new Error(`Initial entry eagerly loads route: ${source}`)
    }
  }
  const reachable = new Set()
  function follow(key) {
    if (reachable.has(key)) return
    reachable.add(key)
    for (const dependency of [...(manifest[key].imports || []), ...(manifest[key].dynamicImports || [])]) follow(dependency)
  }
  entries.forEach(([key]) => follow(key))
  for (const source of routes) {
    if (!reachable.has(source)) throw new Error(`Route is unreachable from the production entry: ${source}`)
  }
  for (const source of routes) {
    const resources = staticResources(manifest, source)
    for (const other of routes) {
      if (source !== other && resources.has(manifest[other].file)) {
        throw new Error(`Route ${source} eagerly loads unrelated route ${other}`)
      }
    }
  }
}

export function productionDocumentUrl(base, appUrl) {
  // A CDN base relocates assets, not the application's document.
  return new URL(base.startsWith('/') && !base.startsWith('//') ? base : './', appUrl)
}

export function isApplicationApi(reference, appUrl) {
  const url = new URL(reference, appUrl)
  return url.origin === new URL(appUrl).origin && url.pathname.startsWith('/api/')
}

export function buildResourcePath(reference, base, documentUrl) {
  const root = new URL(base || './', documentUrl)
  const resource = new URL(reference, documentUrl)
  if (root.origin !== resource.origin || !resource.pathname.startsWith(root.pathname)) return null
  let file
  try { file = decodeURIComponent(resource.pathname.slice(root.pathname.length)) } catch { return null }
  if (!file || file.startsWith('/') || file.includes('\\') || file.split('/').some(part => part === '.' || part === '..')) return null
  return file
}

export function acceptResourceResponse(received, file, status, mime) {
  if (status === 304) return received.has(file) ? null : `${file}: 304 without a validated cached entity`
  if (status < 200 || status >= 300) return `${file}: HTTP ${status}`
  const validMime = file.endsWith('.css') ? mime === 'text/css' : /^(text|application)\/(javascript|ecmascript)$/.test(mime)
  if (!validMime) return `${file}: MIME ${mime}`
  received.set(file, mime)
  return null
}

export function verifyHtmlEntry(manifest, files, html, base = '/') {
  if (!files.has('index.html')) throw new Error('Missing index.html')
  const references = new Set(), scripts = new Set(), styles = new Set()
  const markup = html.replace(/<!--[\s\S]*?-->/g, '')
  const documentUrl = productionDocumentUrl(base, 'https://build.invalid/')
  for (const match of markup.matchAll(/<(script|link)\b([^>]*)>/gi)) {
    const tag = match[1].toLowerCase()
    const attributes = Object.fromEntries([...match[2].matchAll(/([-\w]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
      .map(attribute => [attribute[1].toLowerCase(), attribute[2] ?? attribute[3] ?? attribute[4]]))
    const module = tag === 'script' && attributes.type?.toLowerCase() === 'module'
    const style = tag === 'link' && attributes.rel?.toLowerCase() === 'stylesheet'
    const preload = tag === 'link' && attributes.rel?.toLowerCase() === 'modulepreload'
    if (!module && !style && !preload) continue
    const reference = module ? attributes.src : attributes.href
    if (!reference) continue
    const resource = buildResourcePath(reference, base, documentUrl)
    if (!resource || !files.has(resource)) throw new Error(`Missing HTML resource: ${reference}`)
    references.add(resource)
    if (module) scripts.add(resource)
    if (style) styles.add(resource)
  }
  const entries = Object.entries(manifest).filter(([, chunk]) => chunk.isEntry)
  for (const [key, chunk] of entries) {
    if (!scripts.has(chunk.file)) throw new Error(`Missing HTML entry script: ${chunk.file}`)
    for (const file of staticResources(manifest, key)) {
      if (file.endsWith('.css') && !styles.has(file)) throw new Error(`Missing HTML stylesheet: ${file}`)
    }
  }
  return references
}
