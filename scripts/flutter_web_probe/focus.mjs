// Diagnostic, deliberately outside the timing loop. No form is submitted.
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { chromium, openProbe, origin } from './browser.mjs'

assert(process.argv[2], 'Provide a prepared output directory')
const dir = resolve(process.argv[2])
const browser = await chromium.launch()
const results = []
try {
  for (const variant of ['vue', 'flutter', 'wasm']) {
    for (const delay of [0, 120, 500, null]) {
      const canvas = delay === null
      if (canvas && variant === 'vue') continue
      const { context, page, errors } = await openProbe(browser, dir, variant, 390)
      try {
        const first = page.waitForResponse(r => r.url().includes('/statistics/overview'))
        await page.goto(origin + '/')
        if (variant !== 'vue' && !canvas) await page.locator('flt-semantics-placeholder').evaluate(el => el.click())
        await first
        await page.waitForLoadState('networkidle')
        if (canvas) {
          // Canvas has no DOM locators. Use the 390 × 844 controls from the captured form.
          await page.waitForTimeout(950)
          const form = page.waitForResponse(r => r.url().includes('/family/members'))
          await page.mouse.click(195, 800)
          await form
          await page.waitForTimeout(850)
          await page.mouse.click(106, 452)
        } else {
          await page.waitForFunction(() => document.querySelector('flt-semantics[aria-label*="当月结余"],.home-widget-flow .widget-hero'))
          await page.getByRole('button', { name: '记一笔', exact: true }).first().click()
          const field = page.getByRole(variant === 'vue' ? 'spinbutton' : 'textbox', { name: '金额', exact: true })
          await field.waitFor()
          await page.waitForLoadState('networkidle')
          await page.waitForTimeout(350)
          await field.click()
        }
        await page.waitForFunction(() => document.activeElement?.tagName === 'INPUT')
        if (delay) await page.waitForTimeout(delay)
        await page.keyboard.type('12.34', { delay: 60 })
        await page.waitForTimeout(400)
        const actual = await page.evaluate(() => document.activeElement.value)
        assert.deepEqual(errors, [])
        const result = { variant, canvas, delayMs: delay ?? 0, expected: '12.34', actual, matched: actual === '12.34' }
        if (!result.matched) await page.screenshot({ path: join(dir, variant + '-' + delay + '-mismatch.png') })
        results.push(result)
        console.log(result)
      } finally {
        await context.close()
      }
    }
  }
  await writeFile(join(dir, 'focus.json'), JSON.stringify(results, null, 2) + '\n')
} finally {
  await browser.close()
}
