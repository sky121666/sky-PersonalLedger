import { expect, test } from '@playwright/test'

// Exercise the current development UI, with every API request intercepted.
// Category deletion below changes only this in-memory fixture, never the ledger.
test.use({ serviceWorkers: 'block' })

for (const width of [390, 834, 1440]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`category retirement explains retained history at ${width} ${colorScheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme })
    const unexpected: string[] = []
    const deletes: string[] = []
    let list = [
      { id: 'referenced', name: '历史早餐', type: 'expense', icon: 'utensils', color: '#007aff', is_system: false },
      { id: 'unused', name: '未用分类', type: 'expense', icon: 'tag', color: '#007aff', is_system: false },
    ]
    page.on('pageerror', error => unexpected.push(error.message))
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
      const request = route.request(), path = new URL(request.url()).pathname.replace('/api/v1', '')
      let data: unknown
      if (path === '/auth/refresh') data = { access_token: 'category-fixture-token', expires_in: 3600 }
      else if (request.method() === 'DELETE' && ['/categories/referenced', '/categories/unused'].includes(path)) {
        deletes.push(path)
        list = list.filter(item => path !== `/categories/${item.id}`)
        data = { action: path.endsWith('/referenced') ? 'disabled' : 'deleted' }
      } else if (request.method() !== 'GET') {
        unexpected.push(`${request.method()} ${path}`)
        return route.abort()
      } else if (path === '/auth/status') data = { initialized: true }
      else if (path === '/auth/profile') data = { id: 904, username: '分类回归' }
      else if (path === '/accounts') data = { list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 }
      else if (path === '/categories') data = { list }
      else {
        unexpected.push(`${request.method()} ${path}`)
        return route.abort()
      }
      await route.fulfill({ json: { code: 0, data } })
    })
    await page.goto('/#/categories')
    const trigger = page.getByRole('button', { name: '删除分类 历史早餐', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: '删除或停用分类', exact: true })
    await expect(dialog).toContainText('不会重算历史')
    await expect(dialog).toContainText('模板将无法继续用于新记账')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
    expect(deletes).toEqual([])
    await trigger.click()
    await expect(page.locator('.finance-layer')).not.toHaveClass(/finance-dialog-enter/)
    await expect(dialog).toHaveCSS('transform', 'none')
    await expect(page.locator('html')).toHaveClass(colorScheme === 'dark' ? /dark/ : /^(?!.*dark)/)
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath(`category-retirement-${width}-${colorScheme}.png`) })
    await dialog.getByRole('button', { name: '确认', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('分类已停用，历史记录保留原分类', { exact: true })).toBeVisible()
    await expect(trigger).toHaveCount(0)
    await page.getByRole('button', { name: '删除分类 未用分类', exact: true }).click()
    await dialog.getByRole('button', { name: '确认', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('删除成功', { exact: true })).toBeVisible()
    expect(deletes).toEqual(['/categories/referenced', '/categories/unused'])
    expect(unexpected).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}
