import { describe, expect, it } from 'vitest'
import { Banknote, CreditCard, Home, Tag } from '@lucide/vue'
import { localIcons as accountIcons, defaultEmojiOptions as accountEmojiOptions, iconLabel, matchingIcons, resolveIcon as resolveAccountIcon } from './iconCatalog'

describe('account icon catalog', () => {
  it('keeps all existing icon values and legacy aliases renderable', () => {
    const ids = 'banknote landmark credit-card circle-dot message-circle message-square shopping-bag smartphone flower-2 scroll building-2 home car trending-up pie-chart bar-chart-2 bitcoin ticket clipboard-list file-text wallet repeat receipt calendar star label'.split(' ')
    expect(accountIcons.map(icon => icon.value)).toEqual(ids)
    for (const value of ids) expect(resolveAccountIcon(value)).toBeTruthy()
    expect(resolveAccountIcon('banknot')).toBe(Banknote)
    expect(resolveAccountIcon('credit_card')).toBe(CreditCard)
    expect(resolveAccountIcon('house')).toBe(Home)
    expect(resolveAccountIcon('tag')).toBe(Tag)
    expect(resolveAccountIcon('💰')).toBeNull()
    expect(resolveAccountIcon('old-custom-value')).toBeNull()
  })
  it('searches Chinese synonyms, English names, IDs and normalized text', () => {
    for (const query of ['银行卡', '银行', 'bank', ' ＬＡＮＤＭＡＲＫ ']) {
      expect(matchingIcons(accountIcons, query).map(i => i.value)).toContain('landmark')
    }
    expect(matchingIcons(accountIcons, '信用卡')[0]?.value).toBe('credit-card')
    expect(matchingIcons(accountIcons, '微信')[0]?.value).toBe('message-circle')
    expect(matchingIcons(accountIcons, '完全不存在')).toEqual([])
    expect(matchingIcons(accountIcons, '  ')).toHaveLength(accountIcons.length)
  })
  it('reuses existing finance emoji defaults without duplicate options', () => {
    expect(matchingIcons(accountEmojiOptions, '工资')[0]?.value).toBe('💰')
    expect(matchingIcons(accountEmojiOptions, '奖金')[0]?.value).toBe('🎁')
    expect(matchingIcons(accountEmojiOptions, '礼物')[0]?.value).toBe('🎁')
    expect(new Set(accountEmojiOptions.map(i => i.value)).size).toBe(accountEmojiOptions.length)
  })
  it('labels legacy and custom values without requiring users to enter an ID', () => {
    expect(iconLabel('credit_card')).toBe('信用卡')
    expect(iconLabel('💰')).toBe('工资')
    expect(iconLabel('🦊')).toBe('当前表情')
    expect(iconLabel('old-custom-value')).toBe('当前图标')
  })
})
