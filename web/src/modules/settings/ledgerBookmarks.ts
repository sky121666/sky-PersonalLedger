export type Bookmark = { name: string, origin: string }

export function ledgerOrigin(input: string): string {
  const raw = input.trim()
  const invalid = new Error('请输入完整 HTTPS 地址，不含路径、参数或登录信息')
  const match = /^https?:\/\/(\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::\d{1,5})?\/?$/i.exec(raw)
  if (!match) throw invalid
  let url: URL
  try { url = new URL(raw) } catch { throw invalid }
  const host = url.hostname
  if (host !== match[1].toLowerCase() || url.port === '0' ||
    (!host.startsWith('[') && host.split('.').some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)))) throw invalid
  const loopback = host === 'localhost' || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host)
  if (url.protocol !== 'https:' && !loopback) throw invalid
  if (host === location.hostname.replace(/\.$/, '')) throw new Error('请使用与当前账本不同的主机名，换端口无法隔离 Cookie')
  return url.origin
}

export function bookmark(name: string, address: string, items: Bookmark[]): Bookmark {
  name = name.trim()
  if (!name || name.length > 40 || /[\p{Cc}\p{Cf}]/u.test(name)) throw new Error('请输入有效的账本名称')
  const origin = ledgerOrigin(address)
  const host = new URL(origin).hostname
  if (items.some(item => new URL(item.origin).hostname === host)) throw new Error('该主机已收藏，请使用不同的主机名')
  if (items.some(item => item.name === name)) throw new Error('请换一个账本名称')
  return { name, origin }
}
