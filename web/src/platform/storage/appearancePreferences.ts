import { isCustomPalette } from '@/design-system/themes/customPalette'
import type { AppearancePreference } from '@/design-system/themes/contract'
import { isThemeId } from '@/design-system/themes/registry'
import { withStorageWriteLock } from './writeLock'

export const APPEARANCE_KEY = 'personal-ledger:appearance:v1'
export type AppearanceStorage = Pick<Storage, 'getItem' | 'setItem'>
export interface AppearanceEnvelope {
  version: 1
  revision: string
  value: AppearancePreference
}
export type AppearanceReadResult = {
  status: 'missing' | 'valid' | 'invalid' | 'unsupported' | 'unavailable'
  preference: AppearancePreference
  revision: string | null
  raw: string | null
  envelope?: AppearanceEnvelope
}
export type AppearanceWriteResult =
  | { status: 'saved'; envelope: AppearanceEnvelope }
  | { status: 'conflict'; revision: string | null; reason: 'stale' | 'invalid' | 'unsupported' }
  | { status: 'failed'; message: string }

export function readAppearancePreferences(storage: AppearanceStorage): AppearanceReadResult {
  const fallback: AppearancePreference = { themeId: 'classic', mode: 'system' }
  const result = (status: AppearanceReadResult['status'], raw: string | null): AppearanceReadResult =>
    ({ status, preference: fallback, revision: null, raw })
  const record = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
  let raw: string | null
  try {
    raw = storage.getItem('personal-ledger:appearance:v1')
    if (raw === null) {
      const legacy = storage.getItem('theme')
      return {
        ...result('missing', null),
        preference: { themeId: 'classic', mode: legacy === 'light' || legacy === 'dark' ? legacy : 'system' },
      }
    }
  } catch {
    return result('unavailable', null)
  }
  let parsed: unknown
  try { parsed = JSON.parse(raw) }
  catch { return result('invalid', raw) }
  if (!record(parsed) || typeof parsed.version !== 'number') return result('invalid', raw)
  if (parsed.version !== 1) return result('unsupported', raw)
  if (!record(parsed.value)) return result('invalid', raw)
  const fields = Object.keys(parsed.value).sort().join(',')
  if (fields !== 'mode,themeId' && !(fields === 'custom,mode,themeId' && isCustomPalette(parsed.value.custom))) {
    return result('invalid', raw)
  }
  if (Object.keys(parsed).sort().join(',') !== 'revision,value,version' ||
    typeof parsed.revision !== 'string' || !parsed.revision.trim() ||
    typeof parsed.value.themeId !== 'string' || !parsed.value.themeId.trim() ||
    typeof parsed.value.mode !== 'string' || !['light', 'dark', 'system'].includes(parsed.value.mode)) return result('invalid', raw)
  const envelope = parsed as unknown as AppearanceEnvelope
  return { status: 'valid', preference: { ...envelope.value }, revision: envelope.revision, raw, envelope }
}

export async function commitAppearancePreferences(
  storage: AppearanceStorage, value: AppearancePreference, expectedRevision: string | null,
): Promise<AppearanceWriteResult> {
  if (!isThemeId(value.themeId) || !['light', 'dark', 'system'].includes(value.mode)) {
    return { status: 'failed', message: '请选择当前版本支持的配色和明暗模式' }
  }
  if (value.custom !== undefined && !isCustomPalette(value.custom)) {
    return { status: 'failed', message: '请检查自定义配色' }
  }
  const preference: AppearancePreference = { themeId: value.themeId, mode: value.mode }
  if (value.custom) preference.custom = { ...value.custom }
  try {
    return await withStorageWriteLock(APPEARANCE_KEY, (): AppearanceWriteResult => {
      const current = readAppearancePreferences(storage)
      if (current.status === 'unavailable') return { status: 'failed', message: '浏览器存储暂不可用，外观尚未保存' }
      if (current.status === 'invalid' || current.status === 'unsupported') {
        return { status: 'conflict', revision: null, reason: current.status }
      }
      if (current.revision !== expectedRevision) return { status: 'conflict', revision: current.revision, reason: 'stale' }
      const revision = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
      const envelope: AppearanceEnvelope = { version: 1, revision, value: preference }
      try { storage.setItem(APPEARANCE_KEY, JSON.stringify(envelope)) }
      catch { return { status: 'failed', message: '外观偏好未保存，原配置和当前预览已保留，请重试' } }
      return { status: 'saved', envelope }
    })
  } catch {
    return { status: 'failed', message: '外观偏好未保存，原配置和当前预览已保留，请重试' }
  }
}
