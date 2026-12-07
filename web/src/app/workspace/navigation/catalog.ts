export const NAVIGATION_IDS = [
  'home', 'transactions', 'statistics', 'budgets', 'accounts', 'reminders', 'lendings', 'account-logs',
  'family', 'inventory', 'ai', 'report', 'categories', 'tags', 'templates', 'settings', 'more',
] as const

export type NavigationId = typeof NAVIGATION_IDS[number]
export type NavigationDestination = NavigationId | 'front'

export interface NavigationItem {
  id: NavigationId
  path: string | null
  label: string
  pinnedByDefault: boolean
  canUnpin: boolean
  activeFor: readonly string[]
}

const ITEMS: Record<NavigationId, NavigationItem> = {
  home: { id: 'home', path: '/', label: '首页', pinnedByDefault: true, canUnpin: false, activeFor: ['home'] },
  'account-logs': { id: 'account-logs', path: '/account-logs', label: '账户流水', pinnedByDefault: false, canUnpin: true, activeFor: ['account-logs'] },
  transactions: { id: 'transactions', path: '/transactions', label: '明细', pinnedByDefault: true, canUnpin: true, activeFor: ['transactions'] },
  statistics: { id: 'statistics', path: '/statistics', label: '统计', pinnedByDefault: true, canUnpin: true, activeFor: ['statistics'] },
  budgets: { id: 'budgets', path: '/budgets', label: '预算', pinnedByDefault: true, canUnpin: true, activeFor: ['budgets'] },
  accounts: { id: 'accounts', path: '/accounts', label: '账户', pinnedByDefault: false, canUnpin: true, activeFor: ['accounts', 'account-log-detail'] },
  reminders: { id: 'reminders', path: '/reminders', label: '负债', pinnedByDefault: false, canUnpin: true, activeFor: ['reminders', 'debt'] },
  lendings: { id: 'lendings', path: '/lendings', label: '借贷', pinnedByDefault: false, canUnpin: true, activeFor: ['lendings'] },
  inventory: { id: 'inventory', path: '/inventory', label: '物品', pinnedByDefault: false, canUnpin: true, activeFor: ['inventory'] },
  family: { id: 'family', path: '/family', label: '家庭', pinnedByDefault: false, canUnpin: true, activeFor: ['family'] },
  ai: { id: 'ai', path: '/ai', label: 'AI 分析', pinnedByDefault: false, canUnpin: true, activeFor: ['ai', 'ai-settings'] },
  report: { id: 'report', path: '/report', label: '报告', pinnedByDefault: false, canUnpin: true, activeFor: ['report'] },
  categories: { id: 'categories', path: '/categories', label: '分类', pinnedByDefault: false, canUnpin: true, activeFor: ['categories'] },
  tags: { id: 'tags', path: '/tags', label: '标签', pinnedByDefault: false, canUnpin: true, activeFor: ['tags'] },
  templates: { id: 'templates', path: '/templates', label: '模板', pinnedByDefault: false, canUnpin: true, activeFor: ['templates'] },
  settings: { id: 'settings', path: '/settings', label: '设置', pinnedByDefault: false, canUnpin: false, activeFor: ['settings', 'appearance'] },
  more: { id: 'more', path: null, label: '更多', pinnedByDefault: true, canUnpin: false, activeFor: [] },
}

export function getNavigationItem(id: NavigationId): NavigationItem {
  return ITEMS[id]
}

export function getNavigationItems(): readonly NavigationItem[] {
  return NAVIGATION_IDS.map(getNavigationItem)
}

export function normalizePinnedIds(input: readonly string[] | undefined): NavigationId[] {
  const requested = new Set(input ?? ['home', 'transactions', 'statistics', 'budgets', 'more'])
  const pinned: NavigationId[] = ['home']
  for (const id of requested) {
    const item = getNavigationItems().find(item => item.id === id)
    if (item?.canUnpin) pinned.push(item.id)
  }
  pinned.push('more')
  return pinned
}

export type NavigationProjection = 'top' | 'rail' | 'mobile'

export function projectNavigation(input: readonly string[], projection: NavigationProjection, activeId: NavigationId | null) {
  const pinned: NavigationId[] = normalizePinnedIds(input).filter(id => id !== 'more')
  const capacity = projection === 'mobile' ? 4 : projection === 'top' ? 5 : pinned.length
  const visible = pinned.slice(0, capacity)
  const overflow = pinned.slice(capacity)
  return {
    visible, overflow, capacity,
    activeInMore: activeId !== null && activeId !== 'settings' && activeId !== 'more' && !visible.includes(activeId),
  }
}

export function movePinnedId(input: readonly string[], id: NavigationId, offset: -1 | 1): NavigationId[] {
  const pinned = normalizePinnedIds(input)
  const index = pinned.indexOf(id)
  const target = index + offset
  if (index <= 0 || index >= pinned.length - 1 || target <= 0 || target >= pinned.length - 1) return pinned
  ;[pinned[index], pinned[target]] = [pinned[target]!, pinned[index]!]
  return pinned
}

export function placePinnedId(input: readonly string[], id: NavigationId, destination: NavigationDestination): NavigationId[] {
  const pinned = normalizePinnedIds(input)
  if (!ITEMS[id].canUnpin || !pinned.includes(id)) return pinned
  const without = pinned.filter(item => item !== id)
  const beforeId = destination === 'front' ? without[1]! : destination
  if (id === beforeId || beforeId === 'home' || !without.includes(beforeId)) return pinned
  without.splice(without.indexOf(beforeId), 0, id)
  return without
}

export function getNavigationItemForRoute(routeName: string | null | undefined): NavigationItem | null {
  if (!routeName) return null
  return getNavigationItems().find(item => item.activeFor.includes(routeName)) ?? null
}

export function getActiveNavigationId(routeName: string | null | undefined): NavigationId | null {
  if (!routeName) return null
  return getNavigationItems().find(item => item.activeFor.includes(routeName))?.id ?? null
}

// Groups are presentation only: persistent navigation IDs and user pin order stay unchanged.
export function getNavigationGroups(): { label: string; items: NavigationItem[] }[] {
  const groups: { label: string; ids: NavigationId[] }[] = [
    { label: '日常财务', ids: ['home', 'transactions', 'statistics', 'budgets', 'accounts', 'reminders', 'lendings', 'family'] },
    { label: '生活', ids: ['inventory'] },
    { label: '分析', ids: ['ai', 'report'] },
    { label: '整理', ids: ['categories', 'tags', 'templates', 'account-logs'] },
    { label: '工具', ids: ['settings'] },
  ]
  return groups.map(group => ({ label: group.label, items: group.ids.map(getNavigationItem) }))
}
