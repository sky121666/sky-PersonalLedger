/**
 * Pure Node ESM synthetic API data shared by the Flutter Web and Vue clients.
 *
 * - Input: a WHATWG URL whose pathname starts with /api/v1/...
 * - Output: the unwrapped `data` payload (never { code, data }).
 * - No network, no auth, no writes. Unknown paths return undefined.
 *
 * Field names follow the real parsers on both sides: Flutter's *FromJson
 * factories under mobile/lib features' data folders and web/e2e/fixtures/financeApp.ts.
 */

const API_PREFIX = '/api/v1'
const MONTH = '2026-10'
const TOTAL = 10000
const DAYS = 28
const AMOUNT = 1.2 // yuan, matching the API's yuan-based `amount` fields
const PER_DAY = Math.floor(TOTAL / DAYS) // 357
const EXTRA_DAYS = TOTAL % DAYS // first 4 days get one extra bill

const pad = (n, width = 2) => String(n).padStart(width, '0')
const round2 = n => Math.round(n * 100) / 100

// Shanghai wall clock is UTC+8 with no DST. Build a wall-clock string from UTC
// getters and append the explicit +08:00 offset both clients understand.
function shanghaiIso(day, seq) {
  const wall = new Date(Date.UTC(2026, 9, day, 23, 59, 59) - seq * 1000)
  return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`
    + `T${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}:${pad(wall.getUTCSeconds())}+08:00`
}

const account = {
  id: 'bank',
  name: '日常银行卡',
  type: 'bank_card',
  icon: '',
  color: '#007aff',
  current_balance: 8800,
  initial_balance: 20800,
  total_paid: 0,
  sort_order: 0,
  is_archived: false,
  payment_day: 0,
  billing_day: 0,
  credit_limit: null,
  interest_rate: null,
  start_date: '',
  target_date: '',
  paid_off_at: '',
  remark: '',
  debt_tracking_mode: 'legacy',
}

const card = {
  ...account,
  id: 'card',
  name: '家庭信用卡',
  type: 'credit',
  current_balance: 2460,
  initial_balance: 2460,
  debt_tracking_mode: 'managed',
  debt_unclassified: 0,
  unplanned_debt: 400,
  unapplied_payment: 0,
}

const categories = [
  { id: 'food', name: '餐饮', type: 'expense', icon: 'utensils', color: '#007aff', sort_order: 0, is_system: false },
  { id: 'travel', name: '交通', type: 'expense', icon: 'car', color: '#34c759', sort_order: 1, is_system: false },
]
const categoryById = Object.fromEntries(categories.map(category => [category.id, category]))

const member = {
  id: 'member',
  name: '家人',
  relationship: '家庭成员',
  avatar: '',
  color: '#007aff',
  sort_order: 0,
  is_enabled: true,
  is_default: true,
}

// Build once, deterministically: newest first (2026-10-28 -> 2026-10-01),
// strictly descending by timestamp, 10000 unique remarks, alternating categories.
function buildTransactions() {
  const list = []
  const perDay = new Map()
  let n = 0
  for (let offset = 0; offset < DAYS; offset += 1) {
    const day = 28 - offset
    const count = PER_DAY + (offset < EXTRA_DAYS ? 1 : 0)
    perDay.set(day, count)
    for (let seq = 0; seq < count; seq += 1) {
      n += 1
      const category = categoryById[n % 2 === 1 ? 'food' : 'travel']
      list.push({
        id: `txn-${pad(n, 5)}`,
        type: 'expense',
        amount: AMOUNT,
        account_id: account.id,
        account,
        category_id: category.id,
        category,
        transaction_date: shanghaiIso(day, seq),
        remark: `采购${pad(n, 5)}`,
        source: 'manual',
        tags: '[]',
        attachments: '',
        images: '',
        member_id: member.id,
        paid_by_member_id: null,
        to_account_id: null,
        lending_id: null,
        reminder_id: null,
        edit_version: `version-${pad(n, 5)}`,
        spending_policy_version: 0,
        spending_amount: null,
        principal_spending_mode: '',
        interest_spending_mode: '',
      })
    }
  }
  return { list, perDay }
}

const { list: transactions, perDay } = buildTransactions()
const TOTAL_EXPENSE = round2(transactions.length * AMOUNT) // 12000

const categoryStats = categories.map(category => {
  const count = transactions.filter(item => item.category_id === category.id).length
  const amount = round2(count * AMOUNT)
  return {
    category_id: category.id,
    category_name: category.name,
    icon: category.icon,
    color: category.color,
    amount,
    percentage: round2((amount / TOTAL_EXPENSE) * 100),
    count,
  }
})

const trendItems = []
for (let day = 1; day <= DAYS; day += 1) {
  const expense = round2((perDay.get(day) || 0) * AMOUNT)
  trendItems.push({
    date: `${MONTH}-${pad(day)}`,
    income: 0,
    expense,
    balance: round2(-expense),
  })
}

const overview = {
  income: 0,
  expense: TOTAL_EXPENSE,
  balance: round2(-TOTAL_EXPENSE),
  income_change: 0,
  expense_change: 0,
  daily_average: round2(TOTAL_EXPENSE / DAYS),
  transaction_count: transactions.length,
}

const metadata = {
  contract_version: 1,
  month: MONTH,
  current_month: MONTH,
  next_month: '2026-11',
  month_timezone: 'Asia/Shanghai',
  month_utc_offset_seconds: 28800,
  month_timezone_basis: 'server_local',
  unknown_scope_count: 0,
}

const budgetItem = (overrides) => ({
  id: 'total',
  category_id: null,
  category_name: '',
  member_id: null,
  member_name: '',
  amount: TOTAL_EXPENSE,
  spent: TOTAL_EXPENSE,
  remaining: 0,
  percentage: 100,
  alert_threshold: 80,
  scope_basis: 'current_settings_trial',
  latest_revision: 0,
  revision: 0,
  effective_month: MONTH,
  is_active: true,
  ...overrides,
})

const budgetsSummary = {
  total_amount: TOTAL_EXPENSE,
  total_spent: TOTAL_EXPENSE,
  percentage: 100,
  daily_available: 0,
  days_remaining: 4,
  scope_basis: 'current_settings_trial',
  alert_threshold: 80,
  metadata,
  over_budget_categories: [],
}

const budgets = {
  total_budget: budgetItem({}),
  category_budgets: categories.map(category => budgetItem({
    id: `${category.id}-budget`,
    category_id: category.id,
    category_name: category.name,
    amount: 6000,
    spent: 6000,
  })),
  member_budgets: [],
  metadata,
}

const familyCategories = categoryStats.map(stat => ({
  category_id: stat.category_id,
  name: stat.category_name,
  color: stat.color,
  amount: stat.amount,
  count: stat.count,
}))

const familyDetail = {
  month: MONTH,
  period: 'month',
  label: '2026年10月',
  total_expense: TOTAL_EXPENSE,
  members: [{
    ...member,
    member_id: member.id,
    expense_total: TOTAL_EXPENSE,
    count: transactions.length,
    categories: familyCategories,
  }],
}

const positiveInt = (raw, fallback) => {
  if (raw === null || raw === '') return fallback
  const value = Number(raw)
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback
}

function transactionList(url) {
  const params = url.searchParams
  let rows = transactions

  if (params.get('type') && params.get('type') !== 'expense') rows = []
  if (rows.length) {
    const categoryId = params.get('category_id')
    const accountId = params.get('account_id')
    const keyword = (params.get('keyword') || '').trim()
    const startDate = params.get('start_date')
    const endDate = params.get('end_date')
    if (categoryId) rows = rows.filter(item => item.category_id === categoryId)
    if (accountId) rows = rows.filter(item => item.account_id === accountId)
    if (keyword) rows = rows.filter(item => item.remark.includes(keyword))
    if (startDate || endDate) {
      rows = rows.filter(item => {
        const date = item.transaction_date.slice(0, 10)
        return (!startDate || date >= startDate) && (!endDate || date <= endDate)
      })
    }
  }

  const page = positiveInt(params.get('page'), 1)
  const pageSize = positiveInt(params.get('page_size'), 20)
  const from = (page - 1) * pageSize
  return { list: rows.slice(from, from + pageSize), total: rows.length, page, page_size: pageSize }
}

/**
 * Return synthetic API data for a GET-style URL, or undefined for unknown paths.
 * @param {URL} url
 */
export function sampleData(url) {
  const pathname = url.pathname.startsWith(API_PREFIX)
    ? url.pathname.slice(API_PREFIX.length)
    : url.pathname

  if (pathname === '/transactions') return transactionList(url)
  if (pathname.startsWith('/transactions/')) {
    const id = pathname.slice('/transactions/'.length)
    return transactions.find(item => item.id === id)
  }
  if (pathname === '/statistics/overview') return overview
  if (pathname === '/statistics/trend') {
    if (url.searchParams.has('month') && url.searchParams.get('month') !== MONTH) {
      return { total_income: 0, total_expense: 0, items: [] }
    }
    return { total_income: 0, total_expense: TOTAL_EXPENSE, items: trendItems }
  }
  if (pathname === '/statistics/categories') return { total: TOTAL_EXPENSE, items: categoryStats }
  if (pathname === '/budgets/summary') return budgetsSummary
  if (pathname === '/budgets') return budgets
  if (pathname === '/accounts') {
    return { list: [account, card], total_assets: 8800, total_liabilities: 2460, net_assets: 6340 }
  }
  if (pathname === '/categories') return { list: categories }
  if (pathname === '/tags' || pathname === '/templates') return []
  if (pathname === '/family/members') return [member]
  if (pathname === '/family/summary' || pathname === '/family/statistics') return familyDetail
  return undefined
}
