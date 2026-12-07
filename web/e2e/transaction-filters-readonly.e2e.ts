import { expect, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import type { Account, Category, FamilyMember, Tag, Transaction, UserProfile } from '../src/contracts/generated/model'
import { installBuiltAssets } from './builtAssets'

// All API traffic stays in the browser. Never seed or mutate the running ledger.
test.use({ serviceWorkers: 'block' })
async function fixture(page: Page) {
  await installBuiltAssets(page)
  const queries: URLSearchParams[] = []
  const failures: string[] = []
  const timestamps = { created_at: '2026-10-26T04:00:00Z', updated_at: '2026-10-26T04:00:00Z' }
  const account: Account = {
    id: 'bank', user_id: 901, name: '日常银行卡', type: 'bank_card', icon: '', color: '#007aff',
    initial_balance: 0, current_balance: 0, payment_day: null, billing_day: null, credit_limit: null,
    interest_rate: null, total_paid: 0, start_date: null, target_date: null, paid_off_at: null,
    remark: '', is_archived: false, sort_order: 0, debt_tracking_mode: 'legacy',
    unplanned_debt: 0, unapplied_payment: 0, debt_unclassified: 0, ...timestamps,
  }
  const category: Category = {
    id: 'food', user_id: 901, name: '餐饮', type: 'expense', icon: 'utensils', color: '#007aff',
    is_system: false, sort_order: 0, ...timestamps,
  }
  const member: FamilyMember = {
    id: 'member', user_id: 901, name: '家人', relationship: '家庭成员', avatar: '', color: '#007aff',
    sort_order: 0, is_default: true, is_enabled: true, ...timestamps,
  }
  const tags: Tag[] = [{
    id: 'tag', user_id: 901, name: '周末&聚餐', color: '#007aff', icon: 'tag',
    is_system: false, used_count: 21, ...timestamps,
  }]
  page.on('pageerror', error => failures.push(error.message))
  await page.route('**/api/**', async route => {
    const u = new URL(route.request().url()), path = u.pathname.replace('/api/v1', '')
    let data: unknown
    if (path === '/auth/refresh' && route.request().method() === 'POST') data = { access_token: 'filter-test-only', expires_in: 3600 }
    else if (route.request().method() !== 'GET') {
      await route.abort()
      throw new Error(`Unexpected mutation: ${path}`)
    }
    else if (path === '/auth/status') data = { initialized: true }
    else if (path === '/auth/profile') data = { id: 901, username: 'Filter demo', nickname: '', email: '', avatar: '', bio: '', created_at: '2026-10-01' } satisfies UserProfile
    else if (path === '/accounts') data = { list: [account, { ...account, id: 'old', name: '旧银行卡', is_archived: true, sort_order: 1 }], total_assets: 0, total_liabilities: 0, net_assets: 0 }
    else if (path === '/categories') data = { list: [category, { ...category, id: 'income-food', type: 'income', sort_order: 1 }] }
    else if (path === '/family/members') data = [member]
    else if (path === '/tags') data = tags
    else if (path === '/transactions') {
      queries.push(u.searchParams)
      const keyword = u.searchParams.get('keyword')
      if (keyword === '慢请求') await new Promise(resolve => setTimeout(resolve, 700))
      if (keyword === '故障') { await route.fulfill({ status: 503, json: { message: '模拟故障' } }); return }
      const offset = (Number(u.searchParams.get('page') || 1) - 1) * 20
      data = { list: Array.from({length: offset ? 1 : 20}, (_, i) => ({ id: String(offset+i), user_id: 901, type: 'expense', amount: 10, account_id: 'bank', category_id: 'food', to_account_id: null, transaction_date: '2026-10-26T12:00:00+08:00', remark: keyword || '周末采购', images: '[]', tags: JSON.stringify([tags[0]!.name]), source: 'manual', category, account, ...timestamps } satisfies Transaction)), total: 21, page: offset ? 2 : 1, page_size: 20, ...(u.searchParams.get('with_summary') === 'true' ? { summary: {income:0,expense:210,net:-210} } : {}) }
    } else {
      await route.abort()
      throw new Error(`Missing read fixture: ${u.pathname}`)
    }
    await route.fulfill({json:{code:0,data}})
  })
  return { queries, failures }
}

for (const width of [390, 1440]) {
  test(`filters preserve identity URL history pagination and keyboard ${width}`, async ({ page }, info) => {
    await page.setViewportSize({width,height:900})
    const {queries,failures} = await fixture(page)
    await page.goto('/#/transactions')
    await page.getByRole('button',{name:'筛选明细',exact:true}).click()
    const dialog=page.getByRole('dialog',{name:'筛选明细'})
    await dialog.getByRole('button',{name:'账户',exact:true}).click()
    await dialog.getByRole('combobox',{name:'搜索账户'}).fill('日常')
    await dialog.getByRole('option',{name:/日常银行卡/}).click()
    await dialog.getByRole('button',{name:'分类',exact:true}).click()
    await dialog.getByRole('option',{name:/餐饮.*支出/}).click()
    await dialog.getByRole('button',{name:'成员归属',exact:true}).click()
    await dialog.getByRole('option',{name:'家人',exact:true}).click()
    await dialog.getByRole('button',{name:'标签',exact:true}).click()
    await dialog.getByRole('option',{name:'周末&聚餐',exact:true}).click()
    await expect(dialog.getByRole('listbox')).toHaveCount(0)
    await dialog.locator('.finance-dialog-body').evaluate(el => { el.scrollTop=0 })
    await page.screenshot({path:info.outputPath(`filter-${width}.png`)})
    await dialog.getByRole('button',{name:'应用筛选'}).click()
    await expect(page).toHaveURL(/account_id=bank/)
    await expect.poll(()=>queries[queries.length - 1]?.get('tag_name')).toBe('周末&聚餐')
    await page.reload()
    await expect(page.locator('.transaction-filter-summary')).toContainText('日常银行卡')
    await expect(page.locator('.transaction-filter-summary')).toContainText('周末&聚餐')
    await page.getByRole('button',{name:'点击加载更多',exact:true}).click()
    await expect.poll(()=>queries[queries.length - 1]?.get('page')).toBe('2')
    expect(queries[queries.length - 1]?.get('member_id')).toBe('member')
    await page.getByRole('button',{name:'筛选明细',exact:true}).click()
    await dialog.getByRole('button',{name:'账户',exact:true}).click()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button',{name:'账户',exact:true})).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button',{name:'筛选明细',exact:true})).toBeFocused()
    await page.getByRole('button',{name:'清除筛选',exact:true}).click()
    await expect(page).toHaveURL(/#\/transactions$/)
    await page.goBack()
    await expect(page.locator('.transaction-filter-summary')).toContainText('日常银行卡')
    await page.screenshot({path:info.outputPath(`results-${width}.png`)})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    expect(failures).toEqual([])
  })
  test(`invalid filters stop queries and stale searches cannot replace results ${width}`, async ({page},info)=>{
    await page.setViewportSize({width,height:900})
    const {queries,failures}=await fixture(page)
    await page.goto('/#/transactions?member_id=a&unassigned_member=true')
    await expect(page.getByRole('alert')).toContainText('筛选条件无效')
    expect(queries).toHaveLength(0)
    await page.getByRole('button',{name:'清除无效筛选'}).click()
    await expect.poll(()=>queries.length).toBe(1)
    const input=page.getByRole('searchbox',{name:'搜索',exact:true})
    await input.fill('慢请求')
    await expect.poll(()=>queries[queries.length - 1]?.get('keyword')).toBe('慢请求')
    await input.fill('新结果')
    await expect(page.locator('.transaction-groups')).toContainText('新结果')
    await expect(page.locator('.transaction-groups')).not.toContainText('慢请求')
    await input.fill('故障')
    await expect(page.getByRole('alert')).toContainText('交易加载失败')
    await page.screenshot({path:info.outputPath(`failure-${width}.png`)})
    await input.fill('恢复')
    await expect(page.locator('.transaction-groups')).toContainText('恢复')
    await page.reload()
    await expect(input).toHaveValue('恢复')
    expect(failures).toEqual([])
  })
}

for (const width of [320,1440]) {
  test(`summary unknown references option recovery and dark layout ${width}`, async ({page},info)=>{
    await page.setViewportSize({width,height:900})
    const {queries,failures}=await fixture(page)
    await page.goto('/#/transactions?scope=statistics&type=expense&with_summary=true&account_id=retired&unassigned_member=true')
    await expect(page.getByLabel('筛选总额')).toContainText('210.00')
    await expect(page.locator('.transaction-filter-summary')).toContainText('原筛选（retired）')
    await page.getByRole('button',{name:'点击加载更多',exact:true}).click()
    await expect(page.getByLabel('筛选总额')).toContainText('210.00')
    await page.getByRole('button',{name:'筛选明细',exact:true}).click()
    const dialog=page.getByRole('dialog',{name:'筛选明细'})
    await dialog.getByRole('button',{name:'账户',exact:true}).click()
    const accountSearch=dialog.getByRole('combobox',{name:'搜索账户'})
    await accountSearch.fill('不存在')
    await expect(dialog.getByRole('status')).toContainText('没有匹配项')
    await accountSearch.fill('旧银行卡')
    await page.keyboard.press('ArrowDown')
    const archivedAccount=dialog.getByRole('option',{name:/旧银行卡/})
    await expect(archivedAccount).toHaveAttribute('id', /.+/)
    await expect(accountSearch).toBeFocused()
    await expect(accountSearch).toHaveAttribute('aria-activedescendant', await archivedAccount.evaluate(option=>option.id))
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('button',{name:'账户',exact:true})).toContainText('旧银行卡')
    // Cancel must leave the URL's historical reference intact.
    await dialog.getByRole('button',{name:'关闭筛选明细'}).click()
    expect(queries[queries.length-1]?.get('account_id')).toBe('retired')
    await page.route('**/api/v1/tags',route=>route.fulfill({status:503,json:{message:'Fixture failure'}}))
    await page.reload()
    await page.getByRole('button',{name:'筛选明细',exact:true}).click()
    await expect(dialog.getByRole('alert')).toContainText('部分筛选选项加载失败')
    await page.unroute('**/api/v1/tags')
    await dialog.getByRole('button',{name:'重试选项'}).click()
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await dialog.getByRole('button',{name:'分类',exact:true}).click()
    await dialog.getByRole('option',{name:'未分类',exact:true}).click()
    await expect(dialog.getByRole('listbox')).toHaveCount(0)
    await page.evaluate(()=>document.documentElement.classList.add('dark'))
    await dialog.locator('.finance-dialog-body').evaluate(el=>{el.scrollTop=0})
    await page.screenshot({path:info.outputPath(`dark-filter-${width}.png`)})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    await dialog.getByRole('button',{name:'应用筛选'}).click()
    await expect.poll(()=>queries[queries.length-1]?.get('uncategorized')).toBe('true')
    expect(queries[queries.length-1]?.get('unassigned_member')).toBe('true')
    expect(failures).toEqual([])
  })
}
