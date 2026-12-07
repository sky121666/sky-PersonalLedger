import { describe, expect, it } from 'vitest'
import { optionIndex } from './optionNavigation'

describe('selection keyboard navigation', () => {
  it('wraps in either direction and accepts search-input entry', () => {
    expect(optionIndex('ArrowRight', 2, 3)).toBe(0)
    expect(optionIndex('ArrowUp', 0, 3)).toBe(2)
    expect(optionIndex('ArrowDown', -1, 3)).toBe(0)
  })
  it('supports boundary keys and empty lists', () => {
    expect(optionIndex('Home', 1, 3)).toBe(0)
    expect(optionIndex('End', 1, 3)).toBe(2)
    expect(optionIndex('End', 0, 0)).toBeUndefined()
  })
})
