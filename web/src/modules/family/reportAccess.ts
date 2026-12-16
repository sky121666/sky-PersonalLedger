export function reportOrigin() {
  if (typeof location === 'undefined') return ''
  const { protocol, hostname, origin } = location
  const local = hostname === 'localhost' || hostname === '[::1]' || /^127(?:\.\d+){3}$/.test(hostname)
  return protocol === 'https:' || (protocol === 'http:' && local) ? origin : ''
}

export interface ReportTarget {
  id: string
  name: string
  month: string
}
