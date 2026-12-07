/** Return the next item for an already accepted navigation key. */
export function optionIndex(key: string, index: number, count: number): number | undefined {
  if (!count) return undefined
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1
  return (index + step + count) % count
}
