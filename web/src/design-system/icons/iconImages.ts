import { validIcon } from './iconLibrary'

// Iconify's CSS endpoint bundles complete SVG images (including aliases/transforms).
// Extract only data images: never insert a provider stylesheet or SVG markup into the DOM.
const cache = new Map<string, string>()
const pending = new Map<string, Promise<string>>()
type Request = { id: string; resolve: (url: string) => void; reject: (error: unknown) => void }
let queue: Request[] = [], timer: ReturnType<typeof setTimeout> | undefined
let retryAt = 0
const unavailable = () => Error('图标服务繁忙，请稍后重试')

export function loadIconImage(id: string): Promise<string> {
  if (!validIcon(id)) return Promise.reject(Error('无效的图标'))
  if (cache.has(id)) return Promise.resolve(cache.get(id)!)
  if (pending.has(id)) return pending.get(id)!
  if (Date.now() < retryAt) return Promise.reject(unavailable())
  const request = new Promise<string>((resolve, reject) => { queue.push({ id, resolve, reject }) })
    .finally(() => pending.delete(id))
  pending.set(id, request)
  timer ??= setTimeout(flush, 20)
  return request
}

function flush() {
  timer = undefined
  const groups = new Map<string, Request[]>()
  for (const request of queue) {
    const prefix = request.id.split(':')[0]!
    const group = groups.get(prefix) ?? []
    group.push(request); groups.set(prefix, group)
  }
  queue = []
  for (const [prefix, requests] of groups) {
    // Keep URLs bounded even for libraries with long icon names.
    for (let i = 0; i < requests.length; i += 24) void fetchImages(prefix, requests.slice(i, i + 24))
  }
}

async function fetchImages(prefix: string, requests: Request[]) {
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 8000)
  try {
    if (Date.now() < retryAt) throw unavailable()
    const names = requests.map(r => r.id.split(':')[1]!).sort().join(',')
    const response = await fetch(`https://api.iconify.design/${prefix}.css?icons=${encodeURIComponent(names)}&color=%23000000`, {
      signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer',
    })
    if (response.status === 429) {
      const value = response.headers.get('retry-after')
      const delay = value && /^\d+$/.test(value) ? Number(value) * 1000 : value ? Date.parse(value) - Date.now() : 60_000
      retryAt = Math.max(retryAt, Date.now() + Math.max(1000, Number.isFinite(delay) ? delay : 60_000))
      throw unavailable()
    }
    if (!response.ok) throw Error('图标图片加载失败')
    const css = await response.text()
    for (const request of requests) {
      const name = request.id.split(':')[1]!
      const block = css.match(new RegExp(`\\.icon--${prefix}--${name}\\s*\\{([^}]+)\\}`))?.[1]
      const source = block?.match(/url\("(data:image\/svg\+xml,[^"\r\n]+)"\)/)?.[1]
      if (!source) { request.reject(Error('图标图片暂不可用')); continue }
      // Re-encode quotes and CSS delimiters before using it as an image/mask URL.
      try {
        const svg = decodeURIComponent(source.slice('data:image/svg+xml,'.length))
        if (!svg.trimStart().startsWith('<svg')) throw Error('无效的图片')
        const url = 'data:image/svg+xml,' + encodeURIComponent(svg).replace(/'/g, '%27')
        if (cache.size >= 512) cache.delete(cache.keys().next().value!)
        cache.set(request.id, url); request.resolve(url)
      } catch { request.reject(Error('图标图片暂不可用')) }
    }
  } catch (error) { requests.forEach(request => request.reject(error)) }
  finally { clearTimeout(timeout) }
}
