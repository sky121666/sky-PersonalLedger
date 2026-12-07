export const ACCOUNT_TYPES: Record<string, string> = {
  'cash': '现金',
  'bank_card': '银行卡',
  'alipay': '支付宝',
  'wechat': '微信',
  'savings': '储蓄',
  'investment': '投资',
  'fund': '基金',
  'stock': '股票',
  'crypto': '加密货币',
  'prepaid': '预付卡',
  'qq_pay': 'QQ钱包',
  'jd_pay': '京东',
  'apple_pay': 'Apple',
  'credit': '信用卡',
  'loan': '贷款',
  'mortgage': '房贷',
  'car_loan': '车贷',
  'consumer_loan': '消费贷',
  'huabei': '花呗',
  'baitiao': '白条',
  'receivable': '应收款',
  'payable': '应付款',
  'other': '其他'
}

export function getAccountTypeName(type: string): string {
  return ACCOUNT_TYPES[type] || '未知账户'
}

export const accountTypes = [
  // 现金
  { value: 'cash', label: '现金', icon: 'banknote' },
  // 银行
  { value: 'bank_card', label: '银行卡', icon: 'landmark' },
  { value: 'savings', label: '储蓄卡', icon: 'credit-card' },
  // 第三方支付
  { value: 'alipay', label: '支付宝', icon: 'circle-dot' },
  { value: 'wechat', label: '微信', icon: 'message-circle' },
  { value: 'qq_pay', label: 'QQ钱包', icon: 'message-square' },
  { value: 'jd_pay', label: '京东钱包', icon: 'shopping-bag' },
  { value: 'apple_pay', label: 'Apple Pay', icon: 'smartphone' },
  // 信贷/负债
  { value: 'credit', label: '信用卡', icon: 'credit-card' },
  { value: 'huabei', label: '花呗', icon: 'flower-2' },
  { value: 'baitiao', label: '白条', icon: 'scroll' },
  { value: 'loan', label: '贷款', icon: 'building-2' },
  { value: 'mortgage', label: '房贷', icon: 'home' },
  { value: 'car_loan', label: '车贷', icon: 'car' },
  { value: 'consumer_loan', label: '消费贷', icon: 'wallet' },
  { value: 'payable', label: '应付款', icon: 'wallet' },
  { value: 'receivable', label: '应收款', icon: 'wallet' },
  // 投资
  { value: 'investment', label: '投资账户', icon: 'trending-up' },
  { value: 'fund', label: '基金', icon: 'pie-chart' },
  { value: 'stock', label: '股票', icon: 'bar-chart-2' },
  { value: 'crypto', label: '数字货币', icon: 'bitcoin' },
  // 其他
  { value: 'prepaid', label: '充值卡', icon: 'ticket' },
  { value: 'other', label: '其他', icon: 'wallet' }
]

export function getDefaultAccountIcon(type: string) {
  return accountTypes.find(option => option.value === type)?.icon || 'wallet'
}
