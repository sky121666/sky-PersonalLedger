import assert from 'node:assert/strict'
import { writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium, firefox, webkit, openProbe, origin } from './browser.mjs'

const [, , root, engine = 'chromium', count = '3', ...names] = process.argv
const prepare = count === 'fonts'
const rounds = prepare ? 1 : Number(count)
const variants = names.length ? names : ['vue', 'flutter', 'wasm']
assert(root && Number.isInteger(rounds) && rounds > 0 && rounds <= 20)
assert(variants.every(n => ['vue', 'flutter', 'wasm'].includes(n)))
const dir = resolve(root)
const output = join(dir, engine + (prepare ? '-warmup' : ''))
await mkdir(output, { recursive: true })
const browser = await ({ chromium, firefox, webkit })[engine].launch()

// Ready means sample data exposed to accessibility tools, then two animation frames.
// This is a local integration measurement, not a user performance or GPU benchmark.
async function ready(page, screen, start = 0) {
  await page.waitForFunction(screen => {
    const has = value => document.querySelector('flt-semantics[aria-label*="' + value + '"]')
    if (screen === 'home') {
      return !!(has('当月结余')?.ariaLabel.includes('12,000.00') && has('刚好用完')
        || document.querySelector('.home-widget-flow')?.textContent.includes('12,000.00')
        && document.querySelector('.home-widget-budget')?.textContent.includes('刚好用完'))
    }
    if (screen === 'list') return !!(has('金额-¥1.20') || document.querySelector('[aria-label="查看交易 采购00001"]'))
    if (screen === 'stats') return !!(has('分类排行')?.ariaLabel.includes('6,000.00')
      && has('收支趋势') || document.querySelector('.statistics-category-list')?.textContent.includes('6,000.00')
      && document.querySelector('[data-drilldown-day]'))
    return !!(document.querySelector('input[aria-label="金额"]') ||
      document.querySelector('[role=dialog] input[type=number]'))
  }, screen)
  return page.evaluate(start => new Promise(done => requestAnimationFrame(() =>
    requestAnimationFrame(() => done(Math.round(performance.now() - start))))), start)
}

async function run(variant, width, round) {
  const { context, page, errors, reads, assets } = await openProbe(browser, dir, variant, width, prepare)
  const flutter = variant !== 'vue'
  const label = variant + '-' + width
  const screenshot = async name => {
    await page.waitForLoadState('networkidle')
    // A previous screen may already be idle when the router begins a transition.
    await page.waitForTimeout(350)
    if (round === 0) await page.screenshot({ path: join(output, label + '-' + name + '.png') })
  }
  async function navigate(title, screen) {
    // The Flutter desktop rail draws its labels but exposes no matching DOM buttons.
    let x, y
    if (flutter && width === 1440) {
      x = 45
      y = { list: 215, stats: 277, quick: 85 }[screen]
    } else {
      const target = page.getByRole('button', { name: title, exact: true }).first()
      const box = await target.boundingBox()
      x = box.x + box.width / 2
      y = box.y + box.height / 2
    }
    const start = await page.evaluate(() => performance.now())
    await page.mouse.click(x, y)
    const ms = await ready(page, screen, start)
    await screenshot(screen)
    return ms
  }
  try {
    await page.goto(origin + '/')
    if (flutter) await page.locator('flt-semantics-placeholder').evaluate(el => el.click())
    const homeMs = await ready(page, 'home')
    await screenshot('home')
    const home = [...assets.entries()]
    if (variant === 'wasm') assert(assets.has('/main.dart.wasm'), 'Unexpected JS fallback')
    const listMs = await navigate('明细', 'list')
    await page.mouse.move(width / 2, 500)
    const second = page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === '/api/v1/transactions' && url.searchParams.get('page') === '2'
    }).catch(() => null)
    // Only the first two pages are required. Exercise the real scroll and pagination controls.
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, 120)
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    }
    if (!flutter && !reads.some(r => r.includes('/transactions?') && r.includes('page=2'))) {
      await page.getByRole('button', { name: '点击加载更多' }).click()
    }
    const response = await second
    assert(response, 'No response for page 2')
    const { data } = await response.json()
    assert.equal(data.total, 10000)
    assert.equal(data.list[0].remark, '采购00021')
    if (!flutter) await page.locator('[aria-label="查看交易 采购00021"]').waitFor()
    await screenshot('page2')
    const statsMs = await navigate('统计', 'stats')
    const quickMs = await navigate('记一笔', 'quick')
    const field = page.getByRole(flutter ? 'textbox' : 'spinbutton', { name: '金额', exact: true })
    await field.click()
    await page.waitForFunction(() => document.activeElement?.tagName === 'INPUT')
    // Allow the Flutter semantics input to attach to the editing controller.
    // This delay is outside quickMs, which measures opening the form only.
    await page.waitForTimeout(500)
    await page.keyboard.type('12.34', { delay: 60 })
    await page.waitForTimeout(350) // let the canvas paint the final input value
    assert.equal(await field.inputValue(), '12.34')
    await screenshot('typed')
    // Direct opening, no save. Record where the production router lands.
    assert.equal(new URL(page.url()).hash, '#/statistics')
    await page.reload()
    if (flutter) await page.locator('flt-semantics-placeholder').evaluate(el => el.click())
    await page.waitForFunction(() => document.querySelector('flt-semantics[aria-label*="当月结余"],flt-semantics[aria-label*="分类排行"],.statistics-category-row,.home-widget-flow .widget-hero'))
    const afterReload = new URL(page.url()).hash
    await screenshot('reload')
    assert.deepEqual(errors, [])
    return { variant, width, round, homeMs, listMs, statsMs, quickMs, afterReload,
      homeFiles: home.length, homeBytes: home.reduce((n, [, b]) => n + b.length, 0),
      homeGzip: home.reduce((n, [, b]) => n + gzipSync(b).length, 0),
      fontBytes: home.filter(([name]) => name.endsWith('.woff2')).reduce((n, [, b]) => n + b.length, 0) }
  } catch (error) {
    console.error(label, errors, reads, (await page.locator('body').ariaSnapshot()).slice(0, 420))
    await page.screenshot({ path: join(output, label + '-error.png') })
    throw error
  } finally {
    await context.close()
  }
}

try {
  const results = []
  for (const width of [390, 1440]) for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < variants.length; i++) {
      const row = await run(variants[(i + round) % variants.length], width, round)
      console.log(JSON.stringify(row))
      results.push(row)
      await writeFile(join(output, 'measurements.json'), JSON.stringify(results, null, 2) + '\n')
    }
  }
} finally {
  await browser.close()
}
