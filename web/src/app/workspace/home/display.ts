import { getWidgetDefinition, type HomeLayout, type ViewportKind, type WidgetInstance, type WidgetKind } from './model'
import { cloneHomeLayout, createAccountWidget } from './preferences'

export function moveHomeDisplayWidget(layout: HomeLayout, viewport: ViewportKind, id: string, offset: number): HomeLayout {
  const order = [...layout.orders[viewport]]
  const from = order.indexOf(id)
  if (from < 0 || !Number.isInteger(offset)) throw new Error('invalid display move')
  const to = Math.max(0, Math.min(order.length - 1, from + offset))
  order.splice(from, 1)
  order.splice(to, 0, id)
  const next = cloneHomeLayout(layout)
  next.orders = { desktop: [...order], mobile: [...order] }
  return next
}

export function addHomeDisplayWidget(layout: HomeLayout, remembered: HomeLayout | null, viewport: ViewportKind, kind: WidgetKind, accountId?: string): HomeLayout {
  const definition = getWidgetDefinition(kind)
  const account = accountId?.trim()
  if (definition.requiresAccount && !account) throw new Error('account required')
  if (layout.widgets.some(widget => widget.kind === kind && (widget.kind !== 'account' || widget.config.accountId === account))) throw new Error('card already added')
  const hidden = remembered?.widgets.find(widget => widget.kind === kind && (widget.kind !== 'account' || widget.config.accountId === account))
  const widget = hidden ?? (kind === 'account' ? createAccountWidget(account!) : {
    id: kind, kind, config: {},
    sizes: { desktop: definition.supportedSizes[0], mobile: definition.supportedSizes[0] },
  } as WidgetInstance)
  const next = cloneHomeLayout(layout)
  next.widgets.push({ ...widget, config: { ...widget.config }, sizes: { ...widget.sizes } } as WidgetInstance)
  const order = [...layout.orders[viewport], widget.id]
  next.orders = { desktop: [...order], mobile: [...order] }
  return next
}

// Restore a hidden row around its remembered neighbors without sorting either
// live order. Sizes and account configuration stay part of the same instance.
export function restoreDisplayWidget(layout: HomeLayout, remembered: HomeLayout, id: string): HomeLayout {
  const next = cloneHomeLayout(layout)
  if (next.widgets.some(widget => widget.id === id)) return next
  const widget = cloneHomeLayout(remembered).widgets.find(item => item.id === id)
  if (!widget) throw new Error('hidden widget not found')
  if (next.widgets.some(item => item.kind === widget.kind && (item.kind !== 'account' || (widget.kind === 'account' && item.config.accountId === widget.config.accountId)))) {
    throw new Error('widget already exists')
  }
  next.widgets.push(widget)
  for (const viewport of ['desktop', 'mobile'] as const) {
    const order = next.orders[viewport]
    const reference = remembered.orders[viewport]
    const position = reference.indexOf(id)
    const following = reference.slice(position + 1).find(key => order.includes(key))
    const preceding = reference.slice(0, position).reverse().find(key => order.includes(key))
    const insert = following ? order.indexOf(following) : preceding ? order.indexOf(preceding) + 1 : order.length
    order.splice(insert, 0, id)
  }
  return next
}

// Refresh visible instances while retaining earlier hidden rows and their slots.
export function retainDisplayWidgets(layout: HomeLayout, remembered: HomeLayout | null): HomeLayout {
  let next = cloneHomeLayout(layout)
  if (!remembered) return next
  for (const id of remembered.orders.desktop) {
    if (!next.widgets.some(widget => widget.id === id)) next = restoreDisplayWidget(next, remembered, id)
  }
  return next
}
