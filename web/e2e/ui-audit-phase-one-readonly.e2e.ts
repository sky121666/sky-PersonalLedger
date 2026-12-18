import { expect, test, type Locator, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

async function textContrast(target: Locator, backgroundTarget?: Locator) {
  const backgroundColor = backgroundTarget ? await backgroundTarget.evaluate(element => getComputedStyle(element).backgroundColor) : undefined
  return target.evaluate((element, backgroundColor) => {
    function channels(color: string) {
      const values = color.match(/[\d.]+/g)?.map(Number) ?? []
      return [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0, values[3] ?? 1]
    }
    function composite(foreground: number[], background: number[]) {
      const alpha = foreground[3] ?? 1
      return foreground.slice(0, 3).map((value, index) => value * alpha + background[index]! * (1 - alpha))
    }
    function luminance(color: number[]) {
      const linear = color.map(value => {
        const normalized = value / 255
        return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4
      })
      return linear[0]! * .2126 + linear[1]! * .7152 + linear[2]! * .0722
    }
    const ancestors: Element[] = []
    for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) ancestors.unshift(ancestor)
    let background = [255, 255, 255]
    for (const ancestor of ancestors) background = composite(channels(getComputedStyle(ancestor).backgroundColor), background)
    if (backgroundColor) background = composite(channels(backgroundColor), background)
    const foreground = composite(channels(getComputedStyle(element).color), background)
    const levels = [luminance(foreground), luminance(background)].sort((left, right) => right - left)
    return (levels[0]! + .05) / (levels[1]! + .05)
  }, backgroundColor)
}

async function calendarFixture(page: Page) {
  const errors = await financeFixture(page)
  await page.addInitScript(() => {
    localStorage.setItem('personal-ledger:workspace:%2Fapi%2Fv1:928:home', JSON.stringify({
      version: 1,
      revision: 'calendar-keyboard-fixture',
      value: {
        widgets: [{ id: 'calendar', kind: 'calendar', config: {}, sizes: { desktop: 'large', mobile: 'large' } }],
        orders: { desktop: ['calendar'], mobile: ['calendar'] },
      },
    }))
  })
  return errors
}

for (const scheme of ['light', 'dark'] as const) {
  test(`有效表单标签在 ${scheme} 主题可读`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    const errors = await financeFixture(page, 'top')
    await page.goto('/#/')
    await page.getByRole('button', { name: '记一笔', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新增交易', exact: true })
    await expect(dialog).toBeVisible()
    const labels = dialog.locator('label').filter({ hasText: /^(金额|选择分类|账户|归属成员|付款成员|日期|备注)$/ })
    expect(await labels.count()).toBeGreaterThanOrEqual(6)
    for (const label of await labels.all()) {
      expect(await textContrast(label), await label.innerText()).toBeGreaterThanOrEqual(4.5)
    }
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '记一笔', exact: true })).toBeFocused()
    expect(errors).toEqual([])
  })

  test(`实心按钮和选中分段在 ${scheme} 主题可读`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    const errors = await financeFixture(page, 'top')
    await page.goto('/#/transactions')
    expect(await textContrast(page.getByRole('button', { name: '记一笔', exact: true }))).toBeGreaterThanOrEqual(4.5)
    await page.getByRole('button', { name: '筛选明细', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '筛选明细', exact: true })
    expect(await textContrast(dialog.getByRole('button', { name: '应用筛选', exact: true }))).toBeGreaterThanOrEqual(4.5)
    const controls = dialog.locator('.finance-selection.is-solid')
    expect(await controls.count()).toBeGreaterThan(0)
    for (const control of await controls.all()) {
      const selected = control.locator('button[aria-pressed="true"]')
      await expect(selected).toHaveCount(1)
      expect(await textContrast(selected, control.locator('.finance-selection-marker'))).toBeGreaterThanOrEqual(4.5)
    }
    expect(errors).toEqual([])
  })

  test(`账单收支金额在 ${scheme} 主题可读`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    const errors = await financeFixture(page)
    await page.goto('/#/transactions')
    const expense = page.locator('.transaction-amount.expense').first()
    await expect(expense).toBeVisible()
    expect(await textContrast(expense)).toBeGreaterThanOrEqual(4.5)
    await page.goto('/#/statistics')
    const income = page.locator('.statistics-summary strong.income')
    await expect(income).toBeVisible()
    expect(await textContrast(income)).toBeGreaterThanOrEqual(4.5)
    expect(errors).toEqual([])
  })
}

test('320px 起预算页头完整，月份和添加操作可以换行', async ({ page }) => {
  const errors = await financeFixture(page, 'top')
  await page.goto('/#/budgets')
  for (const width of [320, 360, 390, 768, 1156]) {
    await page.setViewportSize({ width, height: 844 })
    const title = page.getByRole('heading', { name: '预算管理', exact: true, level: 1 })
    await expect(title).toBeVisible()
    const measures = await page.locator('.finance-page-head').evaluate(header => {
      const heading = header.querySelector('.finance-heading')!
      const title = header.querySelector('h1')!
      const actions = header.querySelector('.finance-head-actions')!
      const month = header.querySelector('input[type="month"]')!
      const add = header.querySelector('button[aria-label="添加分类预算"]')!
      return {
        titleHeight: title.getBoundingClientRect().height,
        titleLine: parseFloat(getComputedStyle(title).lineHeight),
        headingRight: heading.getBoundingClientRect().right,
        headingBottom: heading.getBoundingClientRect().bottom,
        actionsLeft: actions.getBoundingClientRect().left,
        actionsTop: actions.getBoundingClientRect().top,
        actionsRight: actions.getBoundingClientRect().right,
        monthTop: month.getBoundingClientRect().top,
        addTop: add.getBoundingClientRect().top,
        documentWidth: document.documentElement.scrollWidth,
      }
    })
    expect(measures.titleHeight, `${width}px 标题`).toBeLessThanOrEqual(measures.titleLine + 1)
    if (width <= 360) {
      expect(measures.actionsTop, `${width}px 操作区换行`).toBeGreaterThanOrEqual(measures.headingBottom - 1)
    } else if (width <= 390) {
      const wrapped = measures.actionsTop >= measures.headingBottom - 1
      const beside = measures.actionsLeft >= measures.headingRight - 1
      expect(wrapped || beside, `${width}px 操作区不与标题重叠`).toBe(true)
    }
    expect(measures.actionsRight).toBeLessThanOrEqual(width)
    expect(Math.abs(measures.monthTop - measures.addTop), `${width}px 月份与添加同排`).toBeLessThanOrEqual(1)
    expect(measures.documentWidth).toBeLessThanOrEqual(width)
    const basisSummary = page.locator('.budget-basis summary')
    await expect(basisSummary).toBeVisible()
    await expect(basisSummary).toHaveText('预算说明')
    await expect(page.getByLabel('预算月份', { exact: true })).toHaveValue('2026-10')
    await expect(page.getByRole('button', { name: '添加分类预算', exact: true })).toBeVisible()
  }
  expect(errors).toEqual([])
})

test('日历只有一个 Tab 入口，方向键跨月且 Enter 保持原日期查询', async ({ page }) => {
  const errors = await calendarFixture(page)
  const selectedQueries: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/api/v1/transactions' && url.searchParams.has('start_date')) selectedQueries.push(url.searchParams.get('start_date')!)
  })
  await page.goto('/#/')
  const calendar = page.getByRole('region', { name: '收支日历', exact: true })
  const days = calendar.locator('button.calendar-day')
  await expect(days).toHaveCount(42)
  await expect(calendar.locator('button.calendar-day[tabindex="0"]')).toHaveCount(1)
  const next = calendar.getByRole('button', { name: '下个月，2026年11月', exact: true })
  await next.click()
  await page.keyboard.press('Tab')
  const day = (date: string) => calendar.locator(`[data-date="${date}"]`)
  await expect(day('2026-11-01')).toBeFocused()
  const beforeSelection = selectedQueries.length
  for (const [key, date] of [
    ['ArrowLeft', '2026-10-31'],
    ['ArrowRight', '2026-11-01'],
    ['ArrowDown', '2026-11-08'],
    ['ArrowRight', '2026-11-09'],
    ['Home', '2026-11-08'],
    ['End', '2026-11-14'],
    ['PageDown', '2026-12-14'],
    ['PageUp', '2026-11-14'],
  ]) {
    await page.keyboard.press(key!)
    await expect(day(date!)).toBeFocused()
    await expect(calendar.locator('button.calendar-day[tabindex="0"]')).toHaveCount(1)
  }
  expect(selectedQueries).toHaveLength(beforeSelection)
  await day('2026-11-30').focus()
  await page.keyboard.press('ArrowRight')
  await expect(day('2026-12-01')).toBeFocused()
  await page.keyboard.press('End')
  await expect(day('2026-12-05')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(day('2026-12-05')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => selectedQueries[selectedQueries.length - 1]).toBe('2026-12-05')
  await expect(page.getByRole('region', { name: '所选日期交易', exact: true })).toContainText('2026-12-05')
  expect(new URL(page.url()).hash).toBe('#/')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Space')
  await expect.poll(() => selectedQueries[selectedQueries.length - 1]).toBe('2026-12-04')
  expect(errors).toEqual([])
})

test('日历读出完整日期与金额，隐藏金额后名称不泄漏金额', async ({ page }) => {
  const errors = await calendarFixture(page)
  await page.goto('/#/')
  const day = page.getByRole('region', { name: '收支日历', exact: true }).locator('[data-date="2026-10-10"]')
  await expect(day).toHaveAccessibleName(/2026年10月10日.*收入.*8,000\.00.*支出.*1,200\.00/)
  await page.getByRole('button', { name: '隐藏首页金额', exact: true }).click()
  await expect(day).toHaveAccessibleName(/2026年10月10日.*金额已隐藏/)
  expect(await day.getAttribute('aria-label')).not.toMatch(/8,000|1,200/)
  expect(errors).toEqual([])
})

for (const width of [320, 1440]) for (const scheme of ['light', 'dark'] as const) {
  test(`P2 公共选择器在 ${width}px ${scheme} 保留搜索、草稿和分层 Escape`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const errors = await financeFixture(page, 'top')
    const remoteLucide: string[] = []
    page.on('request', request => {
      if (/api\.iconify\.design\/lucide/.test(request.url())) remoteLucide.push(request.url())
    })
    await page.goto('/#/transactions')
    const originalUrl = page.url()
    const launch = page.getByRole('button', { name: '筛选明细', exact: true })
    await launch.click()
    const dialog = page.getByRole('dialog', { name: '筛选明细', exact: true })
    await dialog.getByLabel('开始日期', { exact: true }).fill('2026-10-01')
    const trigger = dialog.getByRole('button', { name: '账户', exact: true })
    const originalValue = await trigger.getAttribute('data-value')
    await trigger.click()
    const search = dialog.getByLabel('搜索账户', { exact: true })
    await expect(search).toBeFocused()
    const listbox = dialog.getByRole('listbox', { name: '账户', exact: true })
    await expect(listbox.getByRole('option').filter({ hasText: '家庭信用卡' })).toBeVisible()
    const bounds = await dialog.locator('.finance-option-panel').evaluate(panel => {
      const rect = panel.getBoundingClientRect()
      return { left: rect.left, right: rect.right, width: rect.width, overflow: panel.scrollWidth - panel.clientWidth }
    })
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(width)
    expect(bounds.width).toBeGreaterThan(120)
    expect(bounds.overflow).toBeLessThanOrEqual(1)
    await search.fill('家庭')
    await expect(listbox.getByRole('option')).toHaveCount(1)
    await page.screenshot({ path: test.info().outputPath('p2-option-picker.png') })
    await page.keyboard.press('Escape')
    await expect(listbox).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await expect(trigger).toBeFocused()
    await expect(trigger).toHaveAttribute('data-value', originalValue!)
    await expect(dialog.getByLabel('开始日期', { exact: true })).toHaveValue('2026-10-01')
    await trigger.click()
    await expect(search).toHaveValue('')
    await search.fill('家庭')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(trigger).toHaveAttribute('data-value', 'card')
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(launch).toBeFocused()
    expect(page.url()).toBe(originalUrl)
    expect(remoteLucide).toEqual([])
    expect(errors).toEqual([])
  })
}

for (const width of [320, 1440]) {
  test(`P2 公共操作菜单在 ${width}px 保留键盘、焦点与可见区域`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const errors = await financeFixture(page, 'top')
    await page.goto('/#/accounts')
    const trigger = page.getByRole('button', { name: '账户操作 日常银行卡', exact: true })
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    const menu = page.getByRole('menu', { name: '账户操作 日常银行卡', exact: true })
    await expect(menu).toBeVisible()
    const bounds = await menu.evaluate(panel => {
      const rect = panel.getBoundingClientRect()
      return { left: rect.left, right: rect.right, bottom: rect.bottom }
    })
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(width)
    expect(bounds.bottom).toBeLessThanOrEqual(900)
    const items = menu.getByRole('menuitem')
    expect(await items.count()).toBeGreaterThan(1)
    await expect(items.first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(items.last()).toBeFocused()
    await page.keyboard.press('Home')
    await expect(items.first()).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(items.last()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await trigger.click()
    await page.keyboard.press('Tab')
    await expect(menu).toHaveCount(0)
    expect(errors).toEqual([])
  })
}
