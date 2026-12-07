import { describe, expect, it } from 'vitest'
import { isEmojiIcon, matchingIcons } from './iconCatalog'
import { financeEmojiOptions } from './financeIconOptions'

describe('shared finance icon compatibility', () => {
  it('retains symbols accepted by the previous free-text icon field', () => {
    for (const value of ['★', '☆', '✓', '♫', '⌘', '⏎']) expect(isEmojiIcon(value), value).toBe(true)
  })
  it('recognizes modern, joined and flag emoji without treating icon IDs as emoji', () => {
    for (const value of ['🪮', '🩼', '🪙', '👨‍👩‍👧', '❤️‍🩹', '🇨🇳', '1️⃣', '🍽️']) expect(isEmojiIcon(value), value).toBe(true)
    for (const value of ['mdi:food', 'credit_card', 'custom-name', '1', '']) expect(isEmojiIcon(value), value).toBe(false)
  })
  it('keeps category emoji searchable, unique and compatible with the existing 50 character field', () => {
    for (const [query, value] of [['餐饮', '🍽️'], ['交通', '🚇'], ['美容', '🪮'], ['医疗', '🩼'], ['工资', '💰']]) {
      expect(matchingIcons(financeEmojiOptions, query!).map(option => option.value)).toContain(value)
    }
    const values = financeEmojiOptions.map(option => option.value)
    expect(new Set(values).size).toBe(values.length)
    expect(values.every(value => value.length <= 50)).toBe(true)
  })
})
