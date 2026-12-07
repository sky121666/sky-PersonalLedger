import dayjs from 'dayjs'
import type { Transaction } from './api'
import { transactionDisplayAmount } from './spending'

export interface DailyGroup {
  date: string
  dayLabel: string
  weekLabel: string
  totalIncome: number
  totalExpense: number
  spendingUnavailable: boolean
  items: Transaction[]
}

// Groups the loaded page without changing server totals or the order of days.
export function groupTransactions(transactions: readonly Transaction[], scope?: string): DailyGroup[] {
  const groups: DailyGroup[] = []
  const map = new Map<string, DailyGroup>()

  transactions.forEach(t => {
    const dateStr = dayjs(t.transaction_date).format('YYYY-MM-DD')
    
    if (!map.has(dateStr)) {
      const dateObj = dayjs(dateStr)
      let dayLabel = ''
      if (dateObj.isSame(dayjs(), 'day')) dayLabel = '今天'
      else if (dateObj.isSame(dayjs().subtract(1, 'day'), 'day')) dayLabel = '昨天'
      else dayLabel = dateObj.format(dateObj.year() === dayjs().year() ? 'MM月DD日' : 'YYYY年MM月DD日')

      const group: DailyGroup = {
        date: dateStr,
        dayLabel,
        weekLabel: dateObj.format('dddd'),
        totalIncome: 0,
        totalExpense: 0,
        spendingUnavailable: false,
        items: []
      }
      groups.push(group)
      map.set(dateStr, group)
    }

    const group = map.get(dateStr)!
    group.items.push(t)
    if (t.type === 'income') group.totalIncome += t.amount
    else if (t.type === 'expense') {
      const amount = transactionDisplayAmount(t, scope)
      if (amount === null) group.spendingUnavailable = true
      else group.totalExpense += amount
    }
  })

  // Sort items within each group by time DESC
  groups.forEach(g => {
    g.items.sort((a, b) => dayjs(b.transaction_date).valueOf() - dayjs(a.transaction_date).valueOf())
  })

  return groups
}
