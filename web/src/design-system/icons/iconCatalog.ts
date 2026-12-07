import type { Component } from 'vue'
import {
  Banknote, Landmark, CreditCard, CircleDot, MessageCircle, MessageSquare,
  ShoppingBag, Smartphone, Flower2, Scroll, Building2, TrendingUp,
  PieChart, BarChart2, Bitcoin, Ticket, ClipboardList, FileText, Wallet,
  Home, Car, Repeat, Receipt, Calendar, Star, Tag,
  Utensils, Stethoscope, GraduationCap, Gamepad2, Shirt, Dumbbell,
  Plane, Gift, PawPrint, Coffee, BriefcaseBusiness, Heart, CircleCheck,
  Clock, Package, Apple, Milk, Pill, Laptop, SoapDispenserDroplet, Wrench,
} from '@lucide/vue'
import { DEFAULT_CATEGORY_MAP } from './legacyEmoji'
import { validIcon } from '@/design-system/icons/iconLibrary'

export interface IconOption { value: string; label: string; keywords: string }
interface LocalIcon extends IconOption { component: Component }
export type IconContext = 'account' | 'category' | 'tag' | 'inventory'

// One catalog for both rendering and selection; saved string values stay compatible.
export const localIcons: LocalIcon[] = [
  { value: 'banknote', label: '现金', keywords: '钞票 零钱 cash money banknot', component: Banknote },
  { value: 'landmark', label: '银行', keywords: '银行卡 储蓄 bank', component: Landmark },
  { value: 'credit-card', label: '信用卡', keywords: '银行卡 卡片 储蓄 credit_card', component: CreditCard },
  { value: 'circle-dot', label: '支付', keywords: '支付宝 alipay', component: CircleDot },
  { value: 'message-circle', label: '微信', keywords: '聊天 wechat', component: MessageCircle },
  { value: 'message-square', label: '消息', keywords: 'QQ钱包 聊天', component: MessageSquare },
  { value: 'shopping-bag', label: '购物', keywords: '京东 商店 消费', component: ShoppingBag },
  { value: 'smartphone', label: '手机', keywords: 'Apple Pay 移动支付', component: Smartphone },
  { value: 'flower-2', label: '花朵', keywords: '花呗', component: Flower2 },
  { value: 'scroll', label: '账单', keywords: '白条', component: Scroll },
  { value: 'building-2', label: '楼宇', keywords: '贷款 公司', component: Building2 },
  { value: 'home', label: '房屋', keywords: '房贷 家庭 house', component: Home },
  { value: 'car', label: '汽车', keywords: '车贷 交通', component: Car },
  { value: 'trending-up', label: '投资', keywords: '理财 趋势 增长', component: TrendingUp },
  { value: 'pie-chart', label: '基金', keywords: '饼图 投资', component: PieChart },
  { value: 'bar-chart-2', label: '股票', keywords: '柱状图 投资', component: BarChart2 },
  { value: 'bitcoin', label: '数字货币', keywords: '比特币 加密货币 crypto', component: Bitcoin },
  { value: 'ticket', label: '预付卡', keywords: '充值卡 票券', component: Ticket },
  { value: 'clipboard-list', label: '清单', keywords: '记录 待办', component: ClipboardList },
  { value: 'file-text', label: '凭证', keywords: '文档 报销', component: FileText },
  { value: 'wallet', label: '钱包', keywords: '消费贷 应收款 应付款', component: Wallet },
  { value: 'repeat', label: '往来', keywords: '转账 循环', component: Repeat },
  { value: 'receipt', label: '收据', keywords: '发票 小票 报销', component: Receipt },
  { value: 'calendar', label: '日历', keywords: '日期 还款日', component: Calendar },
  { value: 'star', label: '星标', keywords: '收藏 喜欢', component: Star },
  { value: 'label', label: '标签', keywords: '标记 tag', component: Tag },
]

const taskIcons: LocalIcon[] = [
  { value: 'utensils', label: '餐饮', keywords: '吃饭 食物 餐厅 food meal', component: Utensils },
  { value: 'stethoscope', label: '医疗', keywords: '健康 医院 看病 medical health', component: Stethoscope },
  { value: 'graduation-cap', label: '教育', keywords: '学习 学校 学费 school study', component: GraduationCap },
  { value: 'gamepad-2', label: '娱乐', keywords: '游戏 休闲 game', component: Gamepad2 },
  { value: 'shirt', label: '服装', keywords: '衣服 服饰 穿搭 clothing', component: Shirt },
  { value: 'dumbbell', label: '运动', keywords: '健身 体育 sport fitness', component: Dumbbell },
  { value: 'plane', label: '旅行', keywords: '出差 旅游 飞机 travel', component: Plane },
  { value: 'gift', label: '礼物', keywords: '红包 人情 奖金 gift bonus', component: Gift },
  { value: 'paw-print', label: '宠物', keywords: '猫 狗 动物 pet', component: PawPrint },
  { value: 'coffee', label: '饮品', keywords: '咖啡 奶茶 饮料 coffee drink', component: Coffee },
  { value: 'briefcase-business', label: '工作', keywords: '办公 工资 职业 报销 salary work', component: BriefcaseBusiness },
  { value: 'heart', label: '心愿', keywords: '喜欢 关爱 目标 wish', component: Heart },
  { value: 'circle-check', label: '完成', keywords: '已办 已结算 确认 done', component: CircleCheck },
  { value: 'clock', label: '待办', keywords: '等待 待报销 pending', component: Clock },
  { value: 'package', label: '物品', keywords: '包裹 库存 收纳 item inventory', component: Package },
  { value: 'apple', label: '水果', keywords: '苹果 食材 fruit', component: Apple },
  { value: 'milk', label: '奶制品', keywords: '牛奶 饮品 milk', component: Milk },
  { value: 'pill', label: '药品', keywords: '药物 健康 medicine', component: Pill },
  { value: 'laptop', label: '数码', keywords: '电脑 电子 电器 laptop', component: Laptop },
  { value: 'soap-dispenser-droplet', label: '清洁', keywords: '洗护 清洁用品 soap', component: SoapDispenserDroplet },
  { value: 'wrench', label: '工具', keywords: '维修 五金 tool', component: Wrench },
]
const allLocalIcons = [...localIcons, ...taskIcons]
const taskOptions: Record<Exclude<IconContext, 'account'>, string[]> = {
  category: ['utensils', 'car', 'shopping-bag', 'home', 'stethoscope', 'graduation-cap', 'gamepad-2', 'shirt', 'smartphone', 'dumbbell', 'plane', 'gift', 'paw-print', 'coffee', 'briefcase-business', 'banknote', 'trending-up', 'receipt', 'label'],
  tag: ['label', 'receipt', 'briefcase-business', 'plane', 'home', 'heart', 'star', 'gift', 'shopping-bag', 'calendar', 'clipboard-list', 'circle-check', 'clock'],
  inventory: ['package', 'apple', 'milk', 'pill', 'shirt', 'laptop', 'soap-dispenser-droplet', 'wrench', 'paw-print', 'utensils', 'home'],
}

export function commonIconOptions(context: IconContext = 'account'): IconOption[] {
  if (context === 'account') return localIcons
  return taskOptions[context].map(value => {
    const option = allLocalIcons.find(icon => icon.value === value)!
    return context === 'tag' && value === 'receipt' ? { ...option, label: '报销' } : option
  })
}

const aliases: Record<string, string> = { banknot: 'banknote', credit_card: 'credit-card', house: 'home', tag: 'label' }
export function canonicalIcon(value: string) { return aliases[value] ?? value }
export function resolveIcon(value: string): Component | null {
  return allLocalIcons.find(icon => icon.value === canonicalIcon(value))?.component ?? null
}
export function isEmojiIcon(value: string) {
  // Keep symbols accepted by the legacy free-text field as well as newer emoji.
  return /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3|[\u{1F300}-\u{1F9FF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{1F1E0}-\u{1F1FF}\u{2B50}\u{2B55}\u{3030}\u{303D}\u{3297}\u{3299}])/u.test(value)
}

// Keep the project's existing finance emoji and names, merging synonyms by value.
export const defaultEmojiOptions: IconOption[] = []
for (const [label, value] of Object.entries(DEFAULT_CATEGORY_MAP)) {
  const existing = defaultEmojiOptions.find(icon => icon.value === value)
  if (existing) existing.keywords += ` ${label}`
  else defaultEmojiOptions.push({ value, label, keywords: label })
}

export function iconLabel(value: string) {
  return allLocalIcons.find(icon => icon.value === canonicalIcon(value))?.label
    ?? defaultEmojiOptions.find(icon => icon.value === value)?.label
    ?? (validIcon(value) ? '图标库图标' : isEmojiIcon(value) ? '当前表情' : '当前图标')
}
export function matchingIcons<T extends IconOption>(icons: T[], query: string): T[] {
  const words = query.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean)
  return icons.filter(icon => {
    const text = `${icon.value} ${icon.label} ${icon.keywords}`.toLowerCase()
    return words.every(word => text.includes(word))
  })
}
