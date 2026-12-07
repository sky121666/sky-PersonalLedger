export interface IconCollection { name: string; total: number; license?: { title?: string; url?: string }; palette?: boolean }
export const commonIcons = ['lucide:package', 'mdi:carrot', 'mdi:food-apple', 'mdi:fish', 'mdi:egg', 'mdi:bottle-soda', 'lucide:pill', 'lucide:milk', 'lucide:beef', 'lucide:refrigerator', 'lucide:shirt', 'lucide:cat', 'lucide:utensils', 'lucide:wrench', 'lucide:soap-dispenser-droplet']
const aliases: Record<string, string> = {
  '餐饮': 'food', '餐厅': 'restaurant', '吃饭': 'food', '交通': 'car', '出行': 'bus', '报销': 'receipt', '标签': 'tag', '标记': 'tag', '教育': 'school', '学习': 'book', '医疗': 'medical', '娱乐': 'game', '运动': 'run', '通讯': 'phone', '办公': 'briefcase', '礼物': 'gift', '美容': 'makeup', '保险': 'shield',
  '银行': 'bank', '银行卡': 'bank', '储蓄': 'piggy-bank', '储蓄卡': 'credit-card', '信用卡': 'credit-card', '钱包': 'wallet', '现金': 'cash', '钞票': 'banknote', '零钱': 'coins', '支付': 'payment', '支付宝': 'alipay', '微信': 'wechat', '贷款': 'loan', '房贷': 'house', '房屋': 'house', '汽车': 'car', '车贷': 'car', '投资': 'chart', '理财': 'chart', '基金': 'pie-chart', '股票': 'chart-line', '比特币': 'bitcoin', '数字货币': 'bitcoin', '账单': 'receipt', '收据': 'receipt', '发票': 'receipt', '购物': 'shopping-bag', '工资': 'money', '红包': 'red-envelope', '余额': 'wallet', '家庭': 'home', '旅行': 'airplane', '手机': 'smartphone',
  '蔬菜': 'vegetable', '青菜': 'leaf', '菜叶': 'leaf', '胡萝卜': 'carrot', '番茄': 'tomato', '西红柿': 'tomato', '水果': 'fruit', '苹果': 'apple', '肉': 'meat', '肉类': 'meat', '水产': 'fish', '鱼': 'fish', '蛋': 'egg', '鸡蛋': 'egg', '牛奶': 'milk', '奶制品': 'milk', '奶粉': 'baby-bottle', '粮油': 'grain', '面包': 'bread', '零食': 'cookie', '饮料': 'bottle', '调味料': 'salt', '盐': 'salt', '冷冻': 'snowflake', '冰箱': 'fridge', '纸巾': 'paper', '纸品': 'paper', '牙刷': 'toothbrush', '洗护': 'soap', '清洁': 'broom', '洗衣': 'washing', '垃圾袋': 'trash', '尿不湿': 'baby', '辅食': 'baby-food', '药品': 'pill', '药': 'pill', '外用护理': 'bandage', '医疗器械': 'stethoscope', '消毒': 'spray', '工具': 'tool', '电器': 'plug', '厨具': 'pan', '家具': 'sofa', '数码': 'laptop', '服装': 'shirt', '文具': 'pencil', '宠物': 'paw', '物品': 'package',
}
export function validIcon(value: string): boolean { return /^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 120 }
export function iconURL(id: string, color = '#007aff'): string {
  return validIcon(id) ? `https://api.iconify.design/${id.replace(':', '/')}.svg?color=${encodeURIComponent(/^#[\da-f]{6}$/i.test(color) ? color : '#007aff')}` : ''
}
export function iconQuery(value: string): string { const q = value.normalize('NFKC').trim().toLowerCase(); return aliases[q] ?? q }
const cache = new Map<string, unknown>()
const pending = new Map<string, Promise<any>>()
async function json(path: string): Promise<any> {
  if (cache.has(path)) return cache.get(path)
  if (pending.has(path)) return pending.get(path)
  const request = fetchJSON(path)
  pending.set(path, request)
  try { return await request } finally { pending.delete(path) }
}
async function fetchJSON(path: string): Promise<any> {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(`https://api.iconify.design/${path}`, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!response.ok) throw Error('图标加载失败，可选 Emoji')
    const data = await response.json()
    if (cache.size > 80) cache.delete(cache.keys().next().value!)
    cache.set(path, data)
    return data
  } finally { clearTimeout(timer) }
}
export async function getCollections(): Promise<Record<string, IconCollection>> { return json('collections') }
export async function findIcons(query: string, prefix = '', offset = 0): Promise<{ icons: string[]; more: boolean; collections?: Record<string, IconCollection> }> {
  const q = iconQuery(query)
  if (validIcon(q)) {
    const [p, n] = q.split(':') as [string, string]
    const data = await json(`${p}.json?icons=${encodeURIComponent(n)}`)
    return { icons: data.icons?.[n] || data.aliases?.[n] ? [q] : [], more: false }
  }
  if (!q && !prefix) return { icons: commonIcons, more: false }
  if (!q) {
    const data = await json(`collection?prefix=${encodeURIComponent(prefix)}`)
    const all = [...new Set<string>([...(data.uncategorized ?? []), ...Object.values(data.categories ?? {}).flat() as string[]])].filter(n => !data.hidden?.includes(n))
    return { icons: all.slice(offset, offset + 64).map(n => `${prefix}:${n}`).filter(validIcon), more: offset + 64 < all.length }
  }
  const data = await json(`search?query=${encodeURIComponent(q)}&limit=64&start=${offset}${prefix ? '&prefix=' + encodeURIComponent(prefix) : ''}`)
  const icons = Array.isArray(data.icons) ? data.icons.filter((v: unknown): v is string => typeof v === 'string' && validIcon(v)) : []
  return { icons, more: icons.length === 64, collections: data.collections }
}
