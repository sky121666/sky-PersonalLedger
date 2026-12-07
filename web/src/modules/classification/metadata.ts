export const CATEGORY_COLORS = [
  '#EF4444', // Red
  '#F97316', // Orange
  '#F59E0B', // Amber
  '#84CC16', // Lime
  '#10B981', // Emerald
  '#06B6D4', // Cyan
  '#3B82F6', // Blue
  '#6366F1', // Indigo
  '#8B5CF6', // Violet
  '#EC4899', // Pink
  '#64748B', // Slate
  '#71717A', // Zinc
]

import { DEFAULT_CATEGORY_MAP } from '@/design-system/icons/legacyEmoji'

export function getCategoryEmoji(name: string, icon?: string): string {
  if (icon) return icon
  return DEFAULT_CATEGORY_MAP[name] || '💳'
}

