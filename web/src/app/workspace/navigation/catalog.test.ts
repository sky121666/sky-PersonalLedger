import { describe, expect, it } from 'vitest'
import {
  NAVIGATION_IDS,
  getNavigationItem,
  getNavigationItems,
  getNavigationItemForRoute,
  normalizePinnedIds,
  projectNavigation,
  movePinnedId,
  placePinnedId,
} from './catalog'

describe('navigation catalog', () => {
  it('contains every existing business destination and keeps fixed entries unremovable', () => {
    expect(NAVIGATION_IDS).toEqual([
      'home', 'transactions', 'statistics', 'budgets', 'accounts', 'reminders', 'lendings', 'account-logs',
      'family', 'inventory', 'ai', 'report', 'categories', 'tags', 'templates', 'settings', 'more',
    ])
    expect(getNavigationItem('home')).toMatchObject({ path: '/', pinnedByDefault: true, canUnpin: false })
    expect(getNavigationItem('more')).toMatchObject({ path: null, pinnedByDefault: true, canUnpin: false })
    expect(getNavigationItem('settings')).toMatchObject({ path: '/settings', pinnedByDefault: false })
    expect(getNavigationItems().map(item => item.id)).toEqual(NAVIGATION_IDS)
  })

  it('assigns all-account logs and account-specific logs to distinct destinations', () => {
    expect(getNavigationItemForRoute('account-logs')).toMatchObject({ id: 'account-logs', path: '/account-logs' })
    expect(getNavigationItemForRoute('account-log-detail')).toMatchObject({ id: 'accounts', path: '/accounts' })
    expect(getNavigationItemForRoute('debt')).toMatchObject({ id: 'reminders', path: '/reminders' })
  })

  it('drops unknown, duplicate and unpinnable entries while keeping fixed entries once', () => {
    expect(normalizePinnedIds(['statistics', 'ghost', 'statistics', 'home', 'more', 'settings'])).toEqual([
      'home', 'statistics', 'more',
    ])
  })

  it('keeps default pins and enforces stable ordering', () => {
    expect(normalizePinnedIds(undefined)).toEqual(['home', 'transactions', 'statistics', 'budgets', 'more'])
    expect(normalizePinnedIds([])).toEqual(['home', 'more'])
  })

  it('does not misclassify unsupported navigation names', () => {
    expect(getNavigationItems().every(item => item.path === null || item.path.startsWith('/'))).toBe(true)
  })
})

it('new inventory navigation does not insert itself into existing pins', () => {
  expect(normalizePinnedIds(['accounts', 'settings'])).toEqual(['home', 'accounts', 'more'])
  expect(normalizePinnedIds(['inventory'])).toEqual(['home', 'inventory', 'more'])
  expect(getNavigationItemForRoute('inventory')?.id).toBe('inventory')
})

it('preserves requested order and keeps settings a fixed utility', () => {
  expect(normalizePinnedIds(['inventory', 'accounts', 'inventory', 'transactions', 'settings'])).toEqual(['home', 'inventory', 'accounts', 'transactions', 'more'])
  expect(getNavigationItem('settings').canUnpin).toBe(false)
})

it('exposes overflow without dropping pins and identifies the current overflow page', () => {
  const pinned = ['home', 'transactions', 'statistics', 'budgets', 'inventory', 'report', 'more']
  expect(projectNavigation(pinned, 'mobile', 'inventory')).toMatchObject({
    visible: ['home', 'transactions', 'statistics', 'budgets'], overflow: ['inventory', 'report'], activeInMore: true,
  })
  expect(projectNavigation(pinned, 'top', 'report')).toMatchObject({
    visible: ['home', 'transactions', 'statistics', 'budgets', 'inventory'], overflow: ['report'], activeInMore: true,
  })
  expect(projectNavigation(pinned, 'rail', 'report')).toMatchObject({
    visible: ['home', 'transactions', 'statistics', 'budgets', 'inventory', 'report'], overflow: [], activeInMore: false,
  })
  expect(projectNavigation(pinned, 'top', 'settings').activeInMore).toBe(false)
  expect(projectNavigation(pinned, 'top', 'accounts').activeInMore).toBe(true)
  expect(projectNavigation(pinned, 'top', null).activeInMore).toBe(false)
})

it('moves a pin across the visible boundary without displacing fixed entries or losing neighbors', () => {
  const pins = ['home', 'transactions', 'statistics', 'budgets', 'inventory', 'more']
  expect(movePinnedId(pins, 'inventory', -1)).toEqual(['home', 'transactions', 'statistics', 'inventory', 'budgets', 'more'])
  expect(movePinnedId(pins, 'transactions', -1)).toEqual(pins)
  expect(movePinnedId(pins, 'home', 1)).toEqual(pins)
  expect(movePinnedId(pins, 'inventory', 1)).toEqual(pins)
  expect(movePinnedId(pins, 'settings', -1)).toEqual(pins)
})

it('never gives two destinations ownership of the same route', () => {
  const routes = getNavigationItems().flatMap(item => item.activeFor)
  expect(new Set(routes).size).toBe(routes.length)
})

describe('placing a pin at a chosen destination', () => {
  const pins = ['home', 'transactions', 'statistics', 'budgets', 'inventory', 'report', 'more']

  it('moves in either direction across the visible boundary and retains all neighbors', () => {
    expect(placePinnedId(pins, 'report', 'transactions')).toEqual(['home', 'report', 'transactions', 'statistics', 'budgets', 'inventory', 'more'])
    expect(placePinnedId(pins, 'transactions', 'report')).toEqual(['home', 'statistics', 'budgets', 'inventory', 'transactions', 'report', 'more'])
    expect(placePinnedId(pins, 'statistics', 'more')).toEqual(['home', 'transactions', 'budgets', 'inventory', 'report', 'statistics', 'more'])
    expect(pins).toEqual(['home', 'transactions', 'statistics', 'budgets', 'inventory', 'report', 'more'])
  })

  it('resolves the front against the latest order without discarding newly pinned entries', () => {
    expect(placePinnedId(['home', 'inventory', 'transactions', 'report', 'more'], 'report', 'front')).toEqual([
      'home', 'report', 'inventory', 'transactions', 'more',
    ])
    expect(placePinnedId(['home', 'report', 'more'], 'report', 'front')).toEqual(['home', 'report', 'more'])
    expect(placePinnedId(['home', 'transactions', 'more'], 'report', 'front')).toEqual(['home', 'transactions', 'more'])
  })

  it('keeps fixed entries and ignores missing or obsolete destinations', () => {
    expect(placePinnedId(pins, 'home', 'statistics')).toEqual(pins)
    expect(placePinnedId(pins, 'more', 'statistics')).toEqual(pins)
    expect(placePinnedId(pins, 'settings', 'statistics')).toEqual(pins)
    expect(placePinnedId(pins, 'inventory', 'home')).toEqual(pins)
    expect(placePinnedId(pins, 'accounts', 'statistics')).toEqual(pins)
    expect(placePinnedId(pins, 'inventory', 'accounts')).toEqual(pins)
    expect(placePinnedId(pins, 'inventory', 'inventory')).toEqual(pins)
  })
})
