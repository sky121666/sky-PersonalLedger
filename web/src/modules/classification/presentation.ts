/** Display-only identity mapping. Never normalize or persist the stored color. */
export function classificationToneStyle(kind: 'category' | 'tag', id: string, rawColor?: string): Record<'--classification-raw' | '--classification-series', string> {
  const identity = `${kind}:${id}`
  // FNV-1a over UTF-16 code units: independent of order, theme and app lifetime.
  let hash = 2166136261
  for (let index = 0; index < identity.length; index++) {
    hash = Math.imul(hash ^ identity.charCodeAt(index), 16777619)
  }
  return {
    '--classification-raw': rawColor || 'var(--ledger-text-secondary)',
    '--classification-series': `var(--ledger-series-${(hash >>> 0) % 6 + 1})`,
  }
}
