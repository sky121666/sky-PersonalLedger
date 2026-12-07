import { expect, test, type Locator } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

async function cardMaterial(face: Locator) {
  return face.evaluate(element => {
    const style = getComputedStyle(element)
    const probe = document.createElement('span')
    probe.hidden = true
    element.append(probe)
    const role = (property: string, token: string) => {
      probe.style.setProperty(property, `var(${token})`)
      return getComputedStyle(probe).getPropertyValue(property)
    }
    const roles = {
      text: role('color', '--ledger-text'), secondary: role('color', '--ledger-text-secondary'),
      surfaces: ['--ledger-surface', '--ledger-surface-raised', '--ledger-surface-subtle'].map(token => role('background-color', token)),
      highlight: role('color', '--ledger-highlight'), shadow: role('box-shadow', '--ledger-shadow-card'),
    }
    probe.remove()
    const colors = (value: string) => value.match(/(?:rgba?|color|oklch|oklab|hsla?)\([^)]*\)|#[\da-f]{3,8}\b/gi) ?? []
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data]
    }
    const composite = (front: number[], back: number[]) => [
      ...back.slice(0, 3).map((channel, index) => front[index]! * front[3]! / 255 + channel * (1 - front[3]! / 255)), 255,
    ]
    const luminance = (color: number[]) => color.slice(0, 3).map(channel => {
      const value = channel / 255
      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
    }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0)
    const contrast = (foreground: number[], background: number[]) => {
      const a = luminance(composite(foreground, background)), b = luminance(background)
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    }
    const stops = colors(style.backgroundImage)
    // Check the actual gradient stops and sheen extrema, including the hover light.
    // This is a conservative palette check, not a pixel-level screenshot contrast claim.
    let backgrounds = stops.map(rgba)
    for (const layer of [getComputedStyle(element, '::before'), getComputedStyle(element.querySelector('.account-card-light')!)]) {
      backgrounds = backgrounds.flatMap(background => [background, ...colors(layer.backgroundImage).map(color => composite(rgba(color), background))])
    }
    const text = ['.account-card-name', '.account-card-amount', '.account-card-type', '.account-card-label'].map(selector => {
      const color = getComputedStyle(element.querySelector(selector)!).color
      return { selector, color, contrast: backgrounds.length ? Math.min(...backgrounds.map(background => contrast(rgba(color), background))) : 0 }
    })
    const shadows = style.boxShadow.split(/,(?![^()]*\))/)
    const elevated = shadows.some(shadow => {
      const lengths = shadow.match(/-?[\d.]+px/g)?.map(parseFloat) ?? []
      return !shadow.includes('inset') && lengths[1] !== 0 && (lengths[2] ?? 0) > 0
    })
    return { roles, color: style.color, stops, text, shadow: style.boxShadow, inset: shadows.some(shadow => shadow.includes('inset')), elevated }
  })
}

for (const width of [320, 390, 768, 873, 1440]) {
  for (const theme of ['light', 'dark']) {
    test(`account cards keep readable proportions and reachable actions ${width} ${theme}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = await financeFixture(page, 'top', { clock: false })
      await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
      const account = { id: 'cash', name: '现金', type: 'cash', icon: 'banknote', color: '#10B981', current_balance: 0, initial_balance: 0, is_archived: false }
      const longName = '家庭备用金与旅行储蓄共同账户（模拟长名称）'.repeat(3)
      await page.route(/\/api\/v1\/accounts(?:\?|$)/, route => route.fulfill({ json: { code: 0, data: {
        list: [account, { ...account, id: 'long', name: longName, type: 'bank_card', color: '', current_balance: 987654321.09 },
          { ...account, id: 'credit', name: '家庭信用卡', type: 'credit', color: '#007AFF', debt_tracking_mode: 'managed', current_balance: -18600 }],
        total_assets: 987654321.09, total_liabilities: 18600,
      } } }))
      await page.goto('/#/accounts')
      const availableWidth = (await page.locator('.wallet-content').boundingBox())!.width
      if (availableWidth >= 600) await expect(page.locator('.wallet-desktop-choices')).toBeVisible()
      else await expect(page.locator('.wallet-desktop-choices')).not.toBeVisible()
      const card = page.locator('.card-premium').filter({ hasText: '现金' })
      await expect(card).toBeVisible()
      const face = card.locator('.account-card-face')
      await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', theme)
      const signatures = new Set<string>()
      for (const themeId of THEME_IDS) {
        await page.evaluate(themeId => { document.documentElement.dataset.ledgerTheme = themeId }, themeId)
        const material = await cardMaterial(face)
        await info.attach(`card-material-${themeId}-${theme}`, { contentType: 'application/json', body: JSON.stringify(material) })
        expect(material.color, `${themeId}/${theme} primary role`).toBe(material.roles.text)
        expect(material.stops, `${themeId}/${theme} theme surfaces`).toEqual(expect.arrayContaining(material.roles.surfaces))
        expect(new Set(material.stops).size, `${themeId}/${theme} surface depth`).toBeGreaterThan(1)
        expect(material.shadow).toContain(material.roles.highlight)
        expect(material.shadow).toContain(material.roles.shadow)
        expect(material.inset && material.elevated, `${themeId}/${theme} highlight and soft elevation`).toBe(true)
        for (const text of material.text) {
          const primary = ['.account-card-name', '.account-card-amount'].includes(text.selector)
          expect(text.color, `${themeId}/${theme} ${text.selector} role`).toBe(primary ? material.roles.text : material.roles.secondary)
          expect(text.contrast, `${themeId}/${theme} ${text.selector} contrast`).toBeGreaterThanOrEqual(4.5)
        }
        signatures.add(JSON.stringify([material.color, material.stops, material.shadow]))
        if (width === 320) await face.screenshot({ path: info.outputPath(`card-${themeId}-${theme}.png`) })
      }
      expect(signatures.size, 'Each theme must update the visible card material').toBe(THEME_IDS.length)
      await page.evaluate(() => { document.documentElement.dataset.ledgerTheme = 'classic' })
      const bounds = (await card.boundingBox())!
      expect((await face.boundingBox())!.height).toBeLessThan(270)
      expect(bounds.height).toBeLessThan(320)
      const more = page.getByRole('button', { name: '账户操作 现金', exact: true })
      await more.click()
      await expect(page.getByRole('menu')).toBeVisible()
      await page.getByRole('menuitem', { name: '编辑', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '编辑卡片', exact: true })
      await expect(dialog).toBeVisible()
      await expect(page.getByRole('menu')).toHaveCount(0)
      await page.getByPlaceholder('例如：招商银行', { exact: true }).fill('未保存的名称')
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(more).toBeFocused()
      await expect(card).not.toContainText('未保存的名称')
      await more.click()
      await page.getByRole('menuitem', { name: '删除', exact: true }).click()
      await expect(page.getByRole('dialog', { name: '确认销户' })).toBeVisible()
      await page.getByRole('button', { name: '取消', exact: true }).click()
      await expect(more).toBeFocused()
      await expect(page.getByRole('region', { name: '账户余额流水' })).toBeVisible()
      await page.getByRole('button', { name: /^切换账户，当前/ }).click()
      await page.getByRole('dialog').getByRole('button', { name: `选择账户 ${longName}`, exact: true }).click()
      for (const item of await page.locator('.account-card-name, .account-card-amount').all()) {
        expect(await item.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      }
      const longFace = page.locator('.account-card-face').filter({ hasText: longName })
      const longBounds = (await longFace.boundingBox())!
      const amountBounds = (await longFace.locator('.account-card-amount').boundingBox())!
      expect(amountBounds.y + amountBounds.height).toBeLessThanOrEqual(longBounds.y + longBounds.height)
      await page.getByRole('button', { name: /^切换账户，当前/ }).click()
      await page.getByRole('dialog').getByRole('button', { name: '选择账户 家庭信用卡', exact: true }).click()
      await expect(page.getByRole('link', { name: '管理负债 家庭信用卡', exact: true })).toHaveAttribute('href', /reminders\?account_id=credit$/)
      expect(await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      expect(errors).toEqual([])
    })
  }
}

test('physical card tilt follows mouse and resets for controls reduced motion and touch', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const errors = await financeFixture(page, 'top', { clock: false })
  await page.goto('/#/accounts')
  const card = page.locator('.account-card').first()
  const stage = card.locator('.account-card-stage')
  const face = card.locator('.account-card-face')
  await expect(face).toBeVisible()
  const more = card.getByRole('button', { name: /^账户操作 / })
  const target = (await more.boundingBox())!
  const bounds = (await stage.boundingBox())!
  await page.mouse.move(bounds.x + bounds.width * .8, bounds.y + bounds.height * .7)
  await expect(face).not.toHaveCSS('transform', 'none')
  expect(await more.boundingBox()).toEqual(target)
  await more.click()
  await expect(face).toHaveCSS('transform', 'none')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.mouse.move(bounds.x + 30, bounds.y + bounds.height * .65)
  await expect(face).not.toHaveCSS('transform', 'none')
  async function setMotion(reducedMotion: 'reduce' | 'no-preference') {
    const changed = page.evaluate(() => new Promise<void>(resolve => {
      matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => resolve(), { once: true })
    }))
    await page.emulateMedia({ reducedMotion })
    await changed
  }
  await setMotion('reduce')
  await expect(face).toHaveCSS('transform', 'none')
  // CSS responds immediately; also wait for the media-change listener to retire its inline tilt.
  await expect(face).not.toHaveAttribute('data-tilting', '')
  await setMotion('no-preference')
  await expect(face).toHaveCSS('transform', 'none')
  await stage.dispatchEvent('pointermove', { pointerType: 'touch', clientX: bounds.x + 10, clientY: bounds.y + 10 })
  await expect(face).toHaveCSS('transform', 'none')
  await page.mouse.move(bounds.x + 25, bounds.y + 70)
  await expect(face).not.toHaveCSS('transform', 'none')
  await page.mouse.move(0, 0)
  await expect(face).toHaveCSS('transform', 'none')
  expect(await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})

test.describe('touch account controls', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })
  test('first tap opens the menu without starting a hover tilt', async ({ page }) => {
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.goto('/#/accounts')
    const card = page.locator('.account-card').first()
    const face = card.locator('.account-card-face')
    await card.getByRole('button', { name: /^账户操作 / }).tap()
    await expect(face).toHaveCSS('transform', 'none')
    await page.getByRole('menuitem', { name: '编辑', exact: true }).tap()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('button', { name: '取消', exact: true }).tap()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

for (const width of [390, 1440]) {
  test(`account menu retains edit archive restore and delete behavior ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page, 'top', { clock: false })
    let account = { id: 'editable', name: '模拟储蓄', type: 'cash', icon: 'wallet', color: '#007AFF', current_balance: 25, initial_balance: 10, is_archived: false }
    let deleted = false
    const writes: string[] = []
    await page.route(/\/api\/v1\/accounts(?:\/editable(?:\/archive)?)?(?:\?|$)/, async route => {
      const req = route.request()
      const path = new URL(req.url()).pathname
      if (req.method() === 'PATCH') {
        writes.push(path)
        account = { ...account, ...req.postDataJSON() }
      } else if (req.method() === 'DELETE') {
        writes.push(path)
        deleted = true
      } else expect(req.method()).toBe('GET')
      await route.fulfill({ json: { code: 0, data: req.method() === 'GET'
        ? { list: deleted ? [] : [account], total_assets: 25, total_liabilities: 0 }
        : path.endsWith('/archive') || req.method() === 'DELETE' ? null : account } })
    })
    await page.goto('/#/accounts')
    const more = () => page.getByRole('button', { name: `账户操作 ${account.name}`, exact: true })
    await more().focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menuitem', { name: '编辑', exact: true })).toBeFocused()
    await page.keyboard.press('End')
    await expect(page.getByRole('menuitem', { name: '删除', exact: true })).toBeFocused()
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '编辑卡片' })
    await expect(dialog.locator('.account-card-amount')).toHaveText('¥25.00')
    await page.getByPlaceholder('例如：招商银行').fill('模拟备用金')
    await page.getByRole('button', { name: '保存卡片', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(more()).toBeFocused()
    await expect(page.locator('.wallet-side .account-card')).toContainText('模拟备用金')
    await more().click()
    await page.getByRole('menuitem', { name: '归档', exact: true }).click()
    await expect(page.locator('.wallet-side .account-card')).toHaveCount(0)
    await page.getByRole('button', { name: '显示归档账户', exact: true }).click()
    await more().click()
    await page.getByRole('menuitem', { name: '恢复', exact: true }).click()
    await expect(page.locator('.wallet-side .account-card')).toHaveCount(0)
    await page.getByRole('button', { name: '显示归档账户', exact: true }).click()
    await more().click()
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    await page.getByRole('button', { name: '销户', exact: true }).click()
    await expect(page.locator('.wallet-side .account-card')).toHaveCount(0)
    expect(writes).toEqual(['/api/v1/accounts/editable', '/api/v1/accounts/editable/archive', '/api/v1/accounts/editable/archive', '/api/v1/accounts/editable'])
    expect(errors).toEqual([])
  })
}

for (const width of [390, 1440]) {
  test(`long account list searches and edits without rendering sixty 3D cards ${width}`, async ({ page }) => {
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.setViewportSize({ width, height: 844 })
    const accounts = Array.from({ length: 60 }, (_, i) => ({ id: `long-${i}`, name: `模拟账户 ${i}`, type: 'bank_card', icon: 'landmark', current_balance: 100, initial_balance: 100, is_archived: false }))
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, route => route.fulfill({ json: { code: 0, data: { list: accounts, total_assets: 6000, total_liabilities: 0 } } }))
    await page.goto('/#/accounts')
    await expect(page.locator('.wallet-side .account-card')).toHaveCount(1)
    await page.getByRole('button', { name: '添加新账户', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /^切换账户，当前/ }).click()
    const picker = page.getByRole('dialog', { name: '切换账户' })
    await picker.getByRole('searchbox').fill('模拟账户 59')
    await picker.getByRole('button', { name: '选择账户 模拟账户 59' }).click()
    await page.getByRole('button', { name: '账户操作 模拟账户 59' }).click()
    await page.getByRole('menuitem', { name: '编辑', exact: true }).click()
    await expect(page.getByPlaceholder('例如：招商银行')).toHaveValue('模拟账户 59')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '账户操作 模拟账户 59' })).toBeFocused()
    expect(errors).toEqual([])
  })
}
