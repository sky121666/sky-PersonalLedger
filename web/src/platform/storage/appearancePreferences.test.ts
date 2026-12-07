import { describe, expect, it, vi } from 'vitest'
import { APPEARANCE_KEY, commitAppearancePreferences, readAppearancePreferences, type AppearanceStorage } from './appearancePreferences'

function memoryStorage(entries: [string, string][] = []) {
  const values = new Map(entries)
  const writes: [string, string][] = []
  const storage: AppearanceStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { writes.push([key, value]); values.set(key, value) },
  }
  return { storage, values, writes }
}

function envelope(themeId = 'pearl-lilac', mode = 'dark', revision = 'existing') {
  return JSON.stringify({ version: 1, revision, value: { themeId, mode } })
}

describe('外观兼容读取不写回', () => {
  it.each(['light', 'dark', 'system'] as const)('只读导入旧 %s，保留旧记录原字节', mode => {
    const { storage, values, writes } = memoryStorage([['theme', mode]])
    expect(readAppearancePreferences(storage)).toMatchObject({
      status: 'missing', preference: { themeId: 'classic', mode }, revision: null,
    })
    expect(values.get('theme')).toBe(mode)
    expect(writes).toEqual([])
  })

  it('新记录优先于旧主题，不镜像双写', () => {
    const raw = envelope()
    const { storage, writes } = memoryStorage([['theme', 'light'], [APPEARANCE_KEY, raw]])
    expect(readAppearancePreferences(storage)).toMatchObject({
      status: 'valid', preference: { themeId: 'pearl-lilac', mode: 'dark' }, revision: 'existing', raw,
    })
    expect(writes).toEqual([])
  })

  it.each([
    ['{broken', 'invalid'],
    ['null', 'invalid'],
    [JSON.stringify({ version: 2, revision: 'future', value: { themeId: 'mist-blue', mode: 'light' } }), 'unsupported'],
    [envelope('mist-blue', 'sepia'), 'invalid'],
    [JSON.stringify({ version: 1, revision: 'r1', value: { themeId: 'mist-blue', mode: ['dark'] } }), 'invalid'],
    [envelope('mist-blue', 'light', ''), 'invalid'],
  ])('损坏或未知版本记录原样保留：%s', (raw, status) => {
    const { storage, values, writes } = memoryStorage([[APPEARANCE_KEY, raw]])
    expect(readAppearancePreferences(storage)).toMatchObject({
      status, preference: { themeId: 'classic', mode: 'system' }, raw,
    })
    expect(values.get(APPEARANCE_KEY)).toBe(raw)
    expect(writes).toEqual([])
  })

  it('已知格式中的未知主题 ID 不被归一化抹掉', () => {
    const raw = envelope('future-theme', 'dark')
    const { storage, writes } = memoryStorage([[APPEARANCE_KEY, raw]])
    expect(readAppearancePreferences(storage)).toMatchObject({
      status: 'valid', preference: { themeId: 'future-theme', mode: 'dark' }, revision: 'existing', raw,
    })
    expect(writes).toEqual([])
  })

  it('读取被浏览器阻止时返回不可用，不伪装成首次使用', () => {
    const storage = { getItem: () => { throw new Error('blocked') }, setItem: vi.fn() }
    expect(readAppearancePreferences(storage).status).toBe('unavailable')
    expect(storage.setItem).not.toHaveBeenCalled()
  })
})

describe('外观保存的唯一写入入口', () => {
  it('一次写入一个新 envelope，旧 theme 保持原字节', async () => {
    const { storage, values, writes } = memoryStorage([['theme', 'dark']])
    const result = await commitAppearancePreferences(storage, { themeId: 'pearl-lilac', mode: 'light' }, null)
    expect(result.status).toBe('saved')
    expect(values.get('theme')).toBe('dark')
    expect(writes).toHaveLength(1)
    expect(writes[0]![0]).toBe(APPEARANCE_KEY)
    expect(JSON.parse(values.get(APPEARANCE_KEY)!)).toMatchObject({
      version: 1, revision: expect.any(String), value: { themeId: 'pearl-lilac', mode: 'light' },
    })
  })

  it('写锁内比较 revision，合作标签页只允许一个过期草稿保存', async () => {
    const { storage, writes, values } = memoryStorage()
    const results = await Promise.all([
      commitAppearancePreferences(storage, { themeId: 'mist-blue', mode: 'dark' }, null),
      commitAppearancePreferences(storage, { themeId: 'smoky-rose', mode: 'light' }, null),
    ])
    expect(results.map(result => result.status)).toEqual(['saved', 'conflict'])
    expect(writes).toHaveLength(1)
    expect(JSON.parse(values.get(APPEARANCE_KEY)!).value).toEqual({ themeId: 'mist-blue', mode: 'dark' })
  })

  it('记录在编辑时被删除，也不能用旧 revision 无声重建', async () => {
    const { storage, writes } = memoryStorage()
    expect(await commitAppearancePreferences(storage, { themeId: 'classic', mode: 'dark' }, 'old')).toEqual({
      status: 'conflict', revision: null, reason: 'stale',
    })
    expect(writes).toEqual([])
  })

  it('保存时从存储重读，不能只信任界面缓存的 revision', async () => {
    const { storage, writes, values } = memoryStorage([[APPEARANCE_KEY, envelope('mist-blue', 'dark', 'newer')]])
    const original = values.get(APPEARANCE_KEY)
    expect(await commitAppearancePreferences(storage, { themeId: 'pearl-lilac', mode: 'light' }, 'old')).toEqual({
      status: 'conflict', revision: 'newer', reason: 'stale',
    })
    expect(values.get(APPEARANCE_KEY)).toBe(original)
    expect(writes).toEqual([])
  })

  it.each([
    ['{broken', 'invalid'],
    [JSON.stringify({ version: 9 }), 'unsupported'],
  ])('阻止覆盖无法确认的原记录：%s', async (raw, reason) => {
    const { storage, values, writes } = memoryStorage([[APPEARANCE_KEY, raw]])
    expect(await commitAppearancePreferences(storage, { themeId: 'mist-blue', mode: 'dark' }, null)).toEqual({
      status: 'conflict', revision: null, reason,
    })
    expect(values.get(APPEARANCE_KEY)).toBe(raw)
    expect(writes).toEqual([])
  })

  it('只有明确选择有效主题后才替换未知 ID，保持旧 revision 检查', async () => {
    const { storage, writes, values } = memoryStorage([[APPEARANCE_KEY, envelope('future-theme', 'dark')]])
    expect((await commitAppearancePreferences(storage, { themeId: 'pearl-lilac', mode: 'system' }, 'existing')).status).toBe('saved')
    expect(JSON.parse(values.get(APPEARANCE_KEY)!).value).toEqual({ themeId: 'pearl-lilac', mode: 'system' })
    expect(writes).toHaveLength(1)
  })

  it.each([
    { themeId: 'future-theme', mode: 'light' },
    { themeId: 'mist-blue', mode: 'sepia' },
  ])('拒绝未知的写入值，不把它存成新配置：%s', async value => {
    const { storage, writes } = memoryStorage()
    expect((await commitAppearancePreferences(storage, value as never, null)).status).toBe('failed')
    expect(writes).toEqual([])
  })

  it('存储写入失败不会返回成功，旧记录保持可读', async () => {
    const raw = envelope()
    const { storage, values } = memoryStorage([[APPEARANCE_KEY, raw]])
    storage.setItem = () => { throw new Error('quota') }
    expect((await commitAppearancePreferences(storage, { themeId: 'mist-blue', mode: 'light' }, 'existing')).status).toBe('failed')
    expect(values.get(APPEARANCE_KEY)).toBe(raw)
  })
})
