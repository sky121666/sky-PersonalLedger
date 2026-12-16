import test from 'node:test'
import assert from 'node:assert/strict'
import { sampleData } from './fixture.mjs'

const TOTAL_PAGES = 100 // 10000 / 100

const api = (path, params = {}) => {
  const url = new URL(`http://ledger.invalid/api/v1${path}`)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
  return sampleData(url)
}

test('unknown and auth paths are left to the browser harness', () => {
  assert.equal(api('/not-a-route'), undefined)
  assert.equal(api('/auth/status'), undefined)
  assert.equal(api('/auth/refresh'), undefined)
  assert.equal(api('/auth/profile'), undefined)
})

test('transactions payload is unwrapped and paginated by page/page_size', () => {
  const page = api('/transactions')
  assert.equal(page.total, 10000)
  assert.equal(page.page, 1)
  assert.equal(page.page_size, 20)
  assert.equal(page.list.length, 20)
  assert.equal(Object.hasOwn(page, 'code'), false)
  assert.equal(Object.hasOwn(page, 'data'), false)
  assert.equal(api('/transactions', { page: 3, page_size: 50 }).list.length, 50)
  assert.equal(api('/transactions', { page: 101, page_size: 100 }).list.length, 0)
})

test('all 10000 bills paginate uniquely, date-descending, in Shanghai October', () => {
  const size = 100
  const ids = new Set()
  const remarks = new Set()
  let previous = null
  let seen = 0

  for (let page = 1; page <= TOTAL_PAGES; page += 1) {
    const result = api('/transactions', { page, page_size: size })
    assert.equal(result.total, 10000)
    assert.equal(result.page, page)
    assert.equal(result.page_size, size)
    assert.equal(result.list.length, size)
    for (const item of result.list) {
      assert.ok(!ids.has(item.id), `duplicate id ${item.id}`)
      assert.ok(!remarks.has(item.remark), `duplicate remark ${item.remark}`)
      ids.add(item.id)
      remarks.add(item.remark)
      assert.match(item.remark, /^采购\d{5}$/)
      assert.match(item.transaction_date, /^2026-10-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/)
      if (previous !== null) {
        assert.ok(previous >= item.transaction_date, `not descending at ${item.id}`)
      }
      previous = item.transaction_date
      seen += 1
    }
  }

  assert.equal(seen, 10000)
  assert.equal(ids.size, 10000)
  assert.equal(remarks.size, 10000)
})

test('amounts, income and category mix expose every field both parsers read', () => {
  const flutterFields = [
    'id', 'type', 'amount', 'account_id', 'category_id',
    'transaction_date', 'remark', 'images', 'edit_version', 'tags', 'source',
  ]
  const webFields = [
    'id', 'type', 'amount', 'account_id', 'account', 'category_id', 'category',
    'transaction_date', 'remark', 'source', 'tags', 'attachments', 'member_id', 'edit_version',
  ]
  const list = api('/transactions', { page_size: 10000 }).list
  const categories = new Set()
  let cents = 0

  assert.equal(list.length, 10000)
  for (const item of list) {
    assert.equal(item.type, 'expense')
    assert.equal(item.amount, 1.2)
    cents += Math.round(item.amount * 100)
    categories.add(item.category_id)
    for (const field of flutterFields) assert.ok(field in item, `Flutter parser needs ${field}`)
    for (const field of webFields) assert.ok(field in item, `Web fixture needs ${field}`)
  }

  assert.equal(cents, 1200000)
  assert.equal(categories.size, 2)
  assert.equal(api('/statistics/overview').expense, 12000)
  assert.equal(api('/statistics/overview').income, 0)
  assert.equal(api('/statistics/overview').transaction_count, 10000)
})

test('type/category/keyword/date filters narrow the same 10000 bills', () => {
  assert.equal(api('/transactions', { type: 'income' }).total, 0)
  assert.equal(api('/transactions', { category_id: 'food' }).total, 5000)
  assert.equal(api('/transactions', { category_id: 'travel' }).total, 5000)
  assert.equal(api('/transactions', { account_id: 'bank' }).total, 10000)

  const one = api('/transactions', { keyword: '采购00001' })
  assert.equal(one.total, 1)
  assert.equal(one.list[0].remark, '采购00001')

  const day = api('/transactions', { start_date: '2026-10-28', end_date: '2026-10-28' })
  assert.equal(day.total, 358)
  assert.ok(day.list.every(item => item.transaction_date.startsWith('2026-10-28')))
})

test('trend covers 28 continuous Shanghai days and reconciles to 12000', () => {
  const trend = api('/statistics/trend')
  assert.equal(trend.items.length, 28)
  assert.equal(trend.total_income, 0)
  assert.equal(trend.total_expense, 12000)
  assert.deepEqual(api('/statistics/trend', { month: '2026-09' }).items, [])

  let cents = 0
  trend.items.forEach((item, index) => {
    assert.equal(item.date, `2026-10-${String(index + 1).padStart(2, '0')}`)
    assert.equal(item.income, 0)
    assert.equal(item.balance, -item.expense)
    cents += Math.round(item.expense * 100)
  })
  assert.equal(cents, 1200000)
})

test('category stats reconcile with categories and the transaction mix', () => {
  const stats = api('/statistics/categories')
  const categories = api('/categories').list
  assert.equal(stats.total, 12000)
  assert.equal(stats.items.length, categories.length)
  assert.equal(stats.items.length, 2)

  let cents = 0
  let count = 0
  for (const item of stats.items) {
    assert.ok(categories.some(category => category.id === item.category_id))
    assert.equal(item.amount, 6000)
    assert.equal(item.percentage, 50)
    assert.equal(item.count, 5000)
    cents += Math.round(item.amount * 100)
    count += item.count
  }
  assert.equal(cents, 1200000)
  assert.equal(count, 10000)
})

test('budget/account/family payloads match both client contracts', () => {
  const summary = api('/budgets/summary')
  assert.equal(summary.total_spent, api('/statistics/overview').expense)
  assert.equal(summary.total_amount, 12000)
  assert.equal(summary.percentage, 100)
  assert.equal(summary.days_remaining, 4)
  assert.deepEqual(summary.over_budget_categories, [])
  assert.equal(summary.metadata.month_timezone, 'Asia/Shanghai')

  const accounts = api('/accounts')
  assert.equal(accounts.list.length, 2)
  assert.equal(accounts.net_assets, accounts.total_assets - accounts.total_liabilities)
  assert.equal(accounts.list[0].initial_balance - summary.total_spent, accounts.list[0].current_balance)
  assert.ok(accounts.list.every(item => 'current_balance' in item && 'initial_balance' in item))

  const members = api('/family/members')
  assert.equal(members.length, 1)
  assert.equal(members[0].is_default, true)
  assert.equal(members[0].is_enabled, true)

  const family = api('/family/summary')
  assert.equal(family.total_expense, 12000)
  assert.equal(family.members[0].expense_total, 12000)
  assert.equal(family.members[0].count, 10000)
  assert.equal(family.members[0].categories.length, 2)

  assert.deepEqual(api('/templates'), [])
  assert.deepEqual(api('/tags'), [])
  assert.equal(api('/transactions/txn-00001').remark, '采购00001')
  assert.equal(api('/transactions/txn-99999'), undefined)
})
