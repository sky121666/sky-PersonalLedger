
export type AccountType = typeof AccountType[keyof typeof AccountType];


export const AccountType = {
  cash: 'cash',
  bank_card: 'bank_card',
  alipay: 'alipay',
  wechat: 'wechat',
  credit: 'credit',
  loan: 'loan',
  mortgage: 'mortgage',
  car_loan: 'car_loan',
  consumer_loan: 'consumer_loan',
  receivable: 'receivable',
  payable: 'payable',
  savings: 'savings',
  investment: 'investment',
  fund: 'fund',
  stock: 'stock',
  crypto: 'crypto',
  prepaid: 'prepaid',
  qq_pay: 'qq_pay',
  jd_pay: 'jd_pay',
  apple_pay: 'apple_pay',
  huabei: 'huabei',
  baitiao: 'baitiao',
  other: 'other',
} as const;
