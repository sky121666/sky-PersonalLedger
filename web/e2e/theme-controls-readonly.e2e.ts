import { writeFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
const audits = new WeakMap<Page, { unexpected: string[]; errors: string[] }>()
const darkTokens = {
  canvas: '#18141e', 'finance-canvas': '#18141e', surface: '#272130', 'surface-field': '#302a39', 'surface-subtle': '#302a39', 'surface-raised': '#352e40',
  'surface-overlay': '#292132', text: '#f5effb', 'text-secondary': '#c2b5cf',
  'text-placeholder': '#b2a5bf', 'text-disabled': '#a194ae', 'text-on-action': '#22192d',
  line: '#65576f', 'line-subtle': '#51445d', 'control-line': '#8a7898', 'focus-ring': '#dbc0fa',
  divider: '#65576f', action: '#d4b9ed', 'action-hover': '#e1caf3', 'action-pressed': '#c2a1e0',
  'action-subtle': '#443452', 'action-disabled': '#4c4058', selection: '#59406e',
  'selection-text': '#f7ecff', 'selected-control': '#d4b9ed',
  'success-text': '#d8c7fb', 'success-surface': '#3c304f', 'success-line': '#a58bd1',
  'warning-text': '#f5d4a1', 'warning-surface': '#483623', 'warning-line': '#b89970',
  'error-text': '#ffc2d3', 'error-surface': '#4c2937', 'error-line': '#cb8fa2',
  'info-text': '#c6d9fc', 'info-surface': '#2b3a51', 'info-line': '#94afd8',
  income: '#d8c7fb', expense: '#ffc2d3', transfer: '#c6d9fc', neutral: '#c2b5cf', unknown: '#f5d4a1',
  'shadow-card': '0 2px 8px #120d1b33', 'shadow-overlay': '0 12px 32px #120d1b66',
  backdrop: '#100c18a8', 'surface-glass': '#292132ed', 'surface-panel': '#272130', link: '#dbc0fa', 'scroll-thumb': '#8a7898', highlight: '#dbc0fa33', 'card-radius': '16px', 'control-radius': '10px',
  'dialog-radius': '20px', 'control-height': '44px', 'motion-press': '110ms',
  'motion-hover': '140ms', 'motion-selection': '83ms', 'motion-overlay-enter': '190ms',
  'motion-overlay-exit': '120ms', 'motion-theme-switch': '180ms', 'motion-layout': '220ms',
  'ease-standard': 'ease-out', 'ease-emphasized': 'cubic-bezier(.23,1,.32,1)',
}
const lightTokens = {
  ...darkTokens, canvas: '#f5f1fa', 'finance-canvas': '#f5f1fa', surface: '#fffcff', 'surface-field': '#f0eaf5', 'surface-subtle': '#f0eaf5',
  'surface-raised': '#fffaff', 'surface-overlay': '#fffcff', text: '#302638',
  'text-secondary': '#695674', 'text-placeholder': '#796483', 'text-disabled': '#7f6f8a',
  'text-on-action': '#ffffff', action: '#715283', 'action-hover': '#614170', 'action-pressed': '#51335f',
  'action-subtle': '#eee3f4', 'action-disabled': '#e3d9eb', selection: '#e4d4f0',
  'selection-text': '#493057', 'selected-control': '#715283',
  'success-text': '#61437f', 'success-surface': '#f0e8fb', 'success-line': '#bba6d2',
  'warning-text': '#775019', 'warning-surface': '#fff2d9', 'warning-line': '#bea26f',
  'error-text': '#983b59', 'error-surface': '#ffedf2', 'error-line': '#d3a0b0',
  'info-text': '#365681', 'info-surface': '#edf3fd', 'info-line': '#9aaecb',
}

test.use({ serviceWorkers: 'block' })
test.beforeEach(() => {
  test.skip(process.env.LEDGER_WEB_E2E_ISOLATED === '1' || Boolean(process.env.LEDGER_WEB_E2E_DIST_DIR),
    '该套件读取 Vite /src 模块，不在隔离后端或生产产物套件中运行')
})
test.afterEach(async ({ page }, info) => {
  const audit = audits.get(page)
  if (!audit) return
  await writeFile(info.outputPath('request-audit.json'), JSON.stringify(audit, null, 2))
  expect(audit.unexpected, '未声明业务请求必须失败').toEqual([])
  expect(audit.errors, '浏览器运行时错误').toEqual([])
})

async function guard(page: Page) {
  const audit = { unexpected: [] as string[], errors: [] as string[] }
  audits.set(page, audit)
  page.on('pageerror', error => audit.errors.push(error.message))
  await page.context().route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin || request.method() !== 'GET' || /^\/(?:api|uploads)(?:\/|$)/.test(url.pathname)) {
      audit.unexpected.push(`${request.method()} ${url.href}`)
      return route.abort()
    }
    return route.continue()
  })
  return audit
}

async function applyTokens(page: Page, scheme: 'light' | 'dark') {
  await page.evaluate(({ tokens, scheme }) => {
    document.documentElement.classList.toggle('dark', scheme === 'dark')
    document.documentElement.style.colorScheme = scheme
    for (const [role, value] of Object.entries(tokens)) document.documentElement.style.setProperty(`--ledger-${role}`, value)
  }, { tokens: scheme === 'dark' ? darkTokens : lightTokens, scheme })
}

async function controls(page: Page, scheme: 'light' | 'dark' = 'dark', motion: 'reduce' | 'no-preference' = 'reduce') {
  await guard(page)
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: motion })
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw Error('组件 fixture 禁止持久写入') }
    Storage.prototype.removeItem = () => { throw Error('组件 fixture 禁止删除存储') }
    Storage.prototype.clear = () => { throw Error('组件 fixture 禁止清空存储') }
  })
  const source = await (await page.request.get(`${origin}/src/main.ts`)).text()
  const vue = source.match(/import\s+\{\s*createApp\s*\}\s+from\s+["']([^"']+)["']/)?.[1]
  const plugin = source.match(/import\s+ui\s+from\s+["']([^"']+)["']/)?.[1]
  // The fixture and the real component must share Vite's current HMR module
  // identity; a bare URL would create a second toast singleton after an edit.
  const toastSource = await (await page.request.get(`${origin}/src/design-system/components/Toast.vue`)).text()
  const toastModule = toastSource.match(/import\s+\{\s*toast\s*\}\s+from\s+["']([^"']+)["']/)?.[1]
  expect(vue, '必须从当前 Vite 入口解析实际 Vue runtime').toBeTruthy()
  expect(plugin, '必须复用当前 Nuxt UI plugin').toBeTruthy()
  expect(toastModule, '必须复用 Toast 实际加载的状态模块').toBeTruthy()
  await page.route(`${origin}/__fixtures__/theme-controls`, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/src/design-system/themes/presets.css"></head><body><div id="app"></div>
      <script type="module">
        import { createApp, defineComponent, h, ref } from ${JSON.stringify(vue)};
        import ui from ${JSON.stringify(plugin)};
        import '/src/assets/main.css';
        import Provider from '/src/design-system/DesignSystemProvider.vue';
        import AppDialog from '/src/design-system/components/AppDialog.vue';
        import OptionPicker from '/src/design-system/components/OptionPicker.vue';
        import SelectionControl from '/src/design-system/components/SelectionControl.vue';
        import Toast from '/src/design-system/components/Toast.vue';
        import { toast } from ${JSON.stringify(toastModule)};
        import * as classes from '/src/design-system/uiClasses.ts';
        import * as form from '/src/design-system/formStyles.ts';
        const options = [
          { value: 'daily', label: '日常账户', detail: '用于每日收支' },
          { value: 'reserve', label: '长账户名称用于验证窄屏换行与完整内容', detail: '保留搜索、取消与键盘选择' }
        ];
        const Host = defineComponent({ setup() {
          const selection = ref('daily'), open = ref(false), nested = ref(false), busy = ref(false), enabled = ref(false), draft = ref('未保存的备注');
          const returnFocus = ref(null), nestedReturnFocus = ref(null);
          return () => h(Provider, null, { default: () => [
            h('main', { class: 'finance-page', style: 'min-height:100dvh;padding:16px' }, [
              h('h1', { class: classes.uiStrongText }, '公共控件状态 fixture'),
              h('section', { class: classes.uiFinanceCard, 'aria-label': '控件状态' }, [
                h('button', { class: classes.uiFinancePrimaryButton, id: 'primary' }, '主要动作'),
                h('button', { class: classes.uiFinanceSubtleButton, id: 'secondary' }, '次级动作'),
                h('button', { class: classes.uiFinanceButton, onClick: () => toast.success('正在阅读的提示', 1000) }, '短时提示'),
                h('button', { class: classes.uiPrimaryBusyButton, disabled: true, 'aria-busy': true, id: 'disabled' }, '处理中'),
                h('label', { class: classes.uiFieldLabel, for: 'note' }, '备注'),
                h('input', { id: 'note', class: form.inputTextClass, placeholder: '填写备注', value: draft.value, onInput: event => draft.value = event.target.value }),
                h('input', { id: 'invalid', class: form.inputTextClass, value: '无效输入已保留', 'aria-label': '无效备注', 'aria-invalid': true, 'aria-describedby': 'error' }),
                h('p', { id: 'error', class: classes.uiFinanceFormError }, '请核对输入，原内容仍保留'),
                h('input', { class: form.inputTextClass, value: '暂时不可编辑', disabled: true, 'aria-label': '禁用备注' }),
                h('div', { id: 'overview', class: classes.uiOverviewTile }, '普通信息卡'),
                h(SelectionControl, { modelValue: selection.value, options, label: '账户类型', solid: true, 'onUpdate:modelValue': value => selection.value = value }),
                h(SelectionControl, { modelValue: 'daily', options, label: '禁用账户类型', solid: true, disabled: true }),
                h(OptionPicker, { modelValue: selection.value, options, label: '账户', searchable: true, 'onUpdate:modelValue': value => selection.value = value }),
                h(OptionPicker, { modelValue: 'daily', options, label: '禁用账户', disabled: true }),
                h('label', { class: classes.uiSwitchLabel }, [
                  h('input', { type: 'checkbox', class: 'sr-only peer', 'aria-label': '同步更新余额', checked: enabled.value, onChange: event => enabled.value = event.target.checked }),
                  h('span', { class: form.switchTrackClass }),
                ]),
                h('button', { type: 'button', role: 'switch', 'aria-label': '提醒开关', 'aria-checked': enabled.value, class: form.toggleClass, onClick: () => enabled.value = !enabled.value }, [
                  h('div', { class: [form.switchThumbClass, enabled.value ? 'translate-x-5' : 'translate-x-1'] }),
                ]),
                h('button', { class: classes.uiFinanceButton, id: 'launch', onClick: event => { returnFocus.value = event.currentTarget; open.value = true; } }, '打开弹窗'),
                ...['success', 'warning', 'error', 'info'].map(type => h('button', {
                  class: classes.uiFinanceButton, onClick: () => toast[type](type + ' 提示：内容很长时仍可阅读并独立关闭', 0),
                }, type + ' 提示')),
              ]),
            ]),
            open.value ? h(AppDialog, { title: '编辑公共控件', busy: busy.value, returnFocus: returnFocus.value, onClose: () => open.value = false }, {
              default: () => [
                h('label', { for: 'dialog-note' }, '弹窗备注'),
                h('input', { id: 'dialog-note', class: form.inputTextClass, value: draft.value, onInput: event => draft.value = event.target.value }),
                h(OptionPicker, { modelValue: selection.value, options, label: '弹窗账户', searchable: true, 'onUpdate:modelValue': value => selection.value = value }),
                h('button', { class: classes.uiFinanceButton, onClick: () => busy.value = !busy.value }, busy.value ? '结束等待' : '模拟等待'),
                h('button', { class: classes.uiFinanceButton, id: 'nested-launch', onClick: event => { nestedReturnFocus.value = event.currentTarget; nested.value = true; } }, '打开内层'),
                h('p', { class: classes.uiSubtleHint }, '这是一段用于检查短屏弹窗滚动的说明。'.repeat(32)),
                nested.value ? h(AppDialog, { title: '内层确认', returnFocus: nestedReturnFocus.value, onClose: () => nested.value = false }, { default: () => h('p', '取消后保留外层输入') }) : null,
              ],
              footer: () => h('button', { class: classes.uiFinanceButton, disabled: busy.value, onClick: () => open.value = false }, '取消'),
            }) : null,
            h(Toast),
          ] });
        } });
        createApp(Host).use(ui).mount('#app');
      </script></body></html>`,
  }))
  await page.goto('/__fixtures__/theme-controls')
  await expect(page.getByRole('heading', { name: '公共控件状态 fixture' })).toBeVisible()
  await applyTokens(page, scheme)
}

async function color(locator: Locator, property: string) {
  return locator.evaluate((element, property) => getComputedStyle(element).getPropertyValue(property).trim(), property)
}

async function roleColor(page: Page, role: string, property = 'color') {
  return page.evaluate(({ role, property }) => {
    const probe = document.createElement('span')
    probe.style.setProperty(property, `var(--ledger-${role})`)
    document.body.append(probe)
    const value = getComputedStyle(probe).getPropertyValue(property)
    probe.remove()
    return value
  }, { role, property })
}

async function contrast(locator: Locator) {
  return locator.evaluate(element => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    const rgba = (value: string) => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = value
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data]
    }
    const composite = (front: number[], back: number[]) => back.map((channel, index) =>
      front[index]! * front[3]! / 255 + channel * (1 - front[3]! / 255))
    const luminance = (channels: number[]) => channels.map(channel => {
      const value = channel / 255
      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
    }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0)
    const layers: number[][] = []
    let parent: Element | null = element
    while (parent) {
      layers.unshift(rgba(getComputedStyle(parent).backgroundColor))
      parent = parent.parentElement
    }
    const backgroundColor = layers.reduce((back, front) => composite(front, back), [255, 255, 255])
    const foreground = luminance(composite(rgba(getComputedStyle(element).color), backgroundColor))
    const background = luminance(backgroundColor)
    return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05)
  })
}

test('Toast 在 body 继承深色语义角色，成功不呈绿色且四类反馈可独立关闭', async ({ page }) => {
  await controls(page)
  for (const type of ['success', 'warning', 'error', 'info']) await page.getByRole('button', { name: `${type} 提示`, exact: true }).click()
  for (const type of ['success', 'warning', 'error', 'info']) {
    const notice = page.getByRole(type === 'error' ? 'alert' : 'status').filter({ hasText: `${type} 提示：` })
    await expect(notice).toHaveCSS('background-color', await roleColor(page, `${type}-surface`, 'background-color'))
    await expect(notice).toHaveCSS('color', await roleColor(page, `${type}-text`))
    expect(await contrast(notice.locator('span').first())).toBeGreaterThanOrEqual(4.5)
  }
  const success = page.getByRole('status').filter({ hasText: 'success 提示：' })
  await expect(success).toBeVisible()
  expect(await success.evaluate(element => document.querySelector('#app')!.contains(element))).toBe(false)
  expect(await color(success, 'background-color')).toBe('rgb(60, 48, 79)')
  expect(await color(success, 'color')).toBe('rgb(216, 199, 251)')
  expect(await contrast(success.locator('span').first())).toBeGreaterThanOrEqual(4.5)
  await page.getByRole('button', { name: /关闭提示：success 提示/ }).click()
  await expect(success).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText('error 提示')
  await expect(page.getByRole('status')).toHaveCount(2)
  await page.screenshot({ path: test.info().outputPath('dark-toast-states.png'), animations: 'disabled' })
})

test('减少动态时 Toast 不产生位移或缩放动画', async ({ page }) => {
  await controls(page, 'dark', 'reduce')
  await page.getByRole('button', { name: 'success 提示', exact: true }).click()
  const notice = page.getByRole('status').filter({ hasText: 'success 提示：' })
  expect(await notice.evaluate(element => getComputedStyle(element).animationName)).toBe('none')
  expect(await notice.evaluate(element => element.getAnimations().length)).toBe(0)
})

for (const scheme of ['light', 'dark'] as const) {
  test(`按钮、输入、错误与禁用状态使用同一语义角色 ${scheme}`, async ({ page }) => {
    await controls(page, scheme)
    const primary = page.getByRole('button', { name: '主要动作', exact: true })
    await expect(primary).toHaveCSS('background-color', scheme === 'dark' ? 'rgb(212, 185, 237)' : 'rgb(113, 82, 131)')
    await expect(primary).toHaveCSS('color', scheme === 'dark' ? 'rgb(34, 25, 45)' : 'rgb(255, 255, 255)')
    await primary.hover()
    await expect(primary).toHaveCSS('background-color', scheme === 'dark' ? 'rgb(225, 202, 243)' : 'rgb(97, 65, 112)')
    await page.mouse.down()
    await expect(primary).toHaveCSS('background-color', scheme === 'dark' ? 'rgb(194, 161, 224)' : 'rgb(81, 51, 95)')
    await page.mouse.up()
    const note = page.getByRole('textbox', { name: '备注', exact: true })
    await note.fill('输入在切换时保持')
    await note.focus()
    await expect(note).toHaveCSS('outline-color', 'rgb(219, 192, 250)')
    expect(parseFloat(await color(note, 'outline-width'))).toBeGreaterThanOrEqual(2)
    await expect(page.getByRole('textbox', { name: '无效备注' })).toHaveCSS('border-top-color', scheme === 'dark' ? 'rgb(203, 143, 162)' : 'rgb(211, 160, 176)')
    await expect(page.locator('#error')).toHaveCSS('color', scheme === 'dark' ? 'rgb(255, 194, 211)' : 'rgb(152, 59, 89)')
    await expect(page.getByRole('button', { name: '处理中' })).toBeDisabled()
    await expect(page.getByRole('button', { name: '处理中' })).toHaveCSS('background-color', scheme === 'dark' ? 'rgb(76, 64, 88)' : 'rgb(227, 217, 235)')
    await expect(page.getByRole('textbox', { name: '禁用备注' })).toBeDisabled()
    await expect(page.getByRole('textbox', { name: '禁用备注' })).toHaveCSS('color', scheme === 'dark' ? 'rgb(161, 148, 174)' : 'rgb(127, 111, 138)')
    await expect(page.locator('#overview')).toHaveCSS('backdrop-filter', 'none')
    await applyTokens(page, scheme === 'dark' ? 'light' : 'dark')
    await expect(note).toHaveValue('输入在切换时保持')
    await expect(note).toBeFocused()
    await expect(page.getByRole('textbox', { name: '无效备注' })).toHaveValue('无效输入已保留')
    await page.screenshot({ path: test.info().outputPath(`control-states-${scheme}.png`), animations: 'disabled' })
  })
}

test('禁用选择保持不可操作，原生开关与按钮开关展示选中和焦点状态', async ({ page }) => {
  await controls(page)
  const selection = page.getByRole('group', { name: '禁用账户类型', exact: true })
  for (const button of await selection.getByRole('button').all()) await expect(button).toBeDisabled()
  await expect(selection.locator('.finance-selection-marker')).toHaveCSS('background-color', 'rgb(76, 64, 88)')
  const picker = page.getByRole('button', { name: '禁用账户', exact: true })
  await expect(picker).toBeDisabled()
  await expect(picker).toHaveCSS('color', 'rgb(161, 148, 174)')
  const checkbox = page.getByRole('checkbox', { name: '同步更新余额', exact: true })
  await checkbox.focus()
  await page.keyboard.press('Space')
  await expect(checkbox).toBeChecked()
  await expect(page.getByRole('switch', { name: '提醒开关' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.ledger-switch-track')).toHaveCSS('background-color', 'rgb(212, 185, 237)')
  expect(await page.locator('.ledger-switch-track').evaluate(element => getComputedStyle(element, '::after').transform)).toBe('matrix(1, 0, 0, 1, 20, 0)')
  await expect(page.locator('.ledger-switch-track')).toHaveCSS('outline-color', 'rgb(219, 192, 250)')
  await page.getByRole('switch', { name: '提醒开关' }).click()
  await expect(checkbox).not.toBeChecked()
  await expect(page.getByRole('switch', { name: '提醒开关' })).toHaveAttribute('aria-checked', 'false')
})

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`正式 translate-x 开关遵守主题过渡与最终状态 ${motion}`, async ({ page }) => {
    await controls(page, 'dark', motion)
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--ledger-motion-selection', '2000ms')
      document.documentElement.style.setProperty('--ledger-ease-emphasized', 'linear')
    })
    const control = page.getByRole('switch', { name: '提醒开关', exact: true })
    const thumb = control.locator('.ledger-switch-thumb')
    const position = () => thumb.evaluate(element => Number.parseFloat(getComputedStyle(element).translate))
    const transitions = () => thumb.evaluate(element => element.getAnimations()
      .filter(animation => (animation as CSSTransition).transitionProperty === 'translate')
      .map(animation => ({
        duration: animation.effect?.getTiming().duration,
        easing: animation.effect?.getTiming().easing,
      })))
    await expect(thumb).toHaveClass(/translate-x-1(?:\s|$)/)
    expect(await position()).toBe(4)
    await control.click()
    await expect(control).toHaveAttribute('aria-checked', 'true')
    await expect(thumb).toHaveClass(/translate-x-5(?:\s|$)/)
    const measurements: Record<string, unknown> = { motion }
    if (motion === 'no-preference') {
      await expect.poll(transitions).toEqual([{ duration: 2000, easing: 'linear' }])
      const midpoint = await thumb.evaluate(element => {
        const transition = element.getAnimations().find(animation => (animation as CSSTransition).transitionProperty === 'translate')!
        transition.pause()
        transition.currentTime = 1000
        return Number.parseFloat(getComputedStyle(element).translate)
      })
      expect(midpoint).toBeCloseTo(12, 1)
      measurements.midpoint = midpoint
      measurements.transitions = await transitions()
      await thumb.evaluate(element => {
        for (const animation of element.getAnimations()) {
          if ((animation as CSSTransition).transitionProperty === 'translate') animation.finish()
        }
      })
    } else {
      expect(await transitions()).toEqual([])
      await expect(thumb).toHaveCSS('transition-property', 'none')
      expect(await position()).toBe(20)
    }
    await expect.poll(position).toBe(20)
    measurements.selected = await position()
    await control.click()
    await expect(control).toHaveAttribute('aria-checked', 'false')
    await expect(thumb).toHaveClass(/translate-x-1(?:\s|$)/)
    if (motion === 'no-preference') {
      await expect.poll(transitions).toEqual([{ duration: 2000, easing: 'linear' }])
      await thumb.evaluate(element => {
        for (const animation of element.getAnimations()) {
          if ((animation as CSSTransition).transitionProperty === 'translate') animation.finish()
        }
      })
    } else expect(await transitions()).toEqual([])
    await expect.poll(position).toBe(4)
    measurements.unselected = await position()
    await writeFile(test.info().outputPath('switch-translate.json'), JSON.stringify(measurements, null, 2))
  })
}

test('分段读取主题动效，开启减少动态立即落位并保留选择', async ({ page }) => {
  await controls(page, 'dark', 'no-preference')
  await page.evaluate(() => document.documentElement.style.setProperty('--ledger-motion-selection', '8300ms'))
  const group = page.getByRole('group', { name: '账户类型', exact: true })
  await group.getByRole('button').last().click()
  const marker = group.locator('.finance-selection-marker')
  expect(await marker.evaluate(element => element.getAnimations().map(animation => animation.effect?.getTiming().duration))).toEqual([8300])
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(group.getByRole('button').last()).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => marker.evaluate(element => element.getAnimations().some(animation => animation.playState === 'running'))).toBe(false)
  const button = (await group.getByRole('button').last().boundingBox())!
  const selected = (await marker.boundingBox())!
  expect(Math.abs(selected.x - button.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(selected.width - button.width)).toBeLessThanOrEqual(1)
})

test('四套真实主题的明暗反馈继承根角色，切换时不重置输入', async ({ page }) => {
  await controls(page)
  for (const type of ['success', 'warning', 'error', 'info']) await page.getByRole('button', { name: `${type} 提示`, exact: true }).click()
  const note = page.getByRole('textbox', { name: '备注', exact: true })
  await note.fill('主题组合保持这份草稿')
  await note.focus()
  const matrix: { theme: string; scheme: string; contrast: Record<string, number> }[] = []
  for (const theme of THEME_IDS) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.evaluate(({ theme, scheme, roles }) => {
        for (const role of roles) document.documentElement.style.removeProperty(`--ledger-${role}`)
        document.documentElement.classList.toggle('dark', scheme === 'dark')
        document.documentElement.dataset.ledgerTheme = theme
        document.documentElement.dataset.ledgerScheme = scheme
        document.documentElement.style.colorScheme = scheme
      }, { theme, scheme, roles: Object.keys(darkTokens) })
      expect(await page.locator('html').evaluate(element => getComputedStyle(element).getPropertyValue('--ledger-success-surface').trim()), '真实主题必须定义成功表面角色').not.toBe('')
      const ratios: Record<string, number> = {}
      for (const type of ['success', 'warning', 'error', 'info']) {
        const notice = page.getByRole(type === 'error' ? 'alert' : 'status').filter({ hasText: `${type} 提示：` })
        await expect(notice).toHaveCSS('background-color', await roleColor(page, `${type}-surface`, 'background-color'))
        await expect(notice).toHaveCSS('color', await roleColor(page, `${type}-text`))
        ratios[type] = await contrast(notice.locator('span').first())
        expect(ratios[type]).toBeGreaterThanOrEqual(4.5)
      }
      await expect(page.getByRole('button', { name: '主要动作', exact: true })).toHaveCSS('background-color', await roleColor(page, 'action', 'background-color'))
      await expect(page.getByRole('button', { name: '主要动作', exact: true })).toHaveCSS('color', await roleColor(page, 'text-on-action'))
      await expect(page.getByRole('button', { name: '处理中' })).toHaveCSS('background-color', await roleColor(page, 'action-disabled', 'background-color'))
      await expect(note).toHaveCSS('color', await roleColor(page, 'text'))
      await expect(page.getByRole('textbox', { name: '无效备注' })).toHaveCSS('border-top-color', await roleColor(page, 'error-line', 'border-top-color'))
      await expect(page.locator('#error')).toHaveCSS('color', await roleColor(page, 'error-text'))
      await expect(page.getByRole('group', { name: '账户类型', exact: true }).locator('.finance-selection-marker')).toHaveCSS('background-color', await roleColor(page, 'selected-control', 'background-color'))
      await expect(note).toHaveValue('主题组合保持这份草稿')
      await expect(note).toBeFocused()
      matrix.push({ theme, scheme, contrast: ratios })
      await page.screenshot({ path: test.info().outputPath(`${theme}-${scheme}.png`), animations: 'disabled' })
    }
  }
  await writeFile(test.info().outputPath('real-theme-matrix.json'), JSON.stringify(matrix, null, 2))
})

for (const width of [320, 1440]) {
  test(`长选项、搜索空态、busy 与嵌套取消保持焦点和草稿 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 420 : 900 })
    await controls(page)
    const picker = page.getByRole('button', { name: '账户', exact: true })
    await picker.click()
    const search = page.getByRole('combobox', { name: '搜索账户', exact: true })
    await search.fill('不存在')
    await expect(page.getByRole('status')).toContainText('没有匹配项')
    await page.keyboard.press('Escape')
    await expect(picker).toBeFocused()
    await picker.click()
    await expect(page.getByRole('combobox', { name: '搜索账户', exact: true })).toHaveValue('')
    await page.getByRole('option').filter({ hasText: '长账户名称' }).click()
    await expect(picker).toContainText('长账户名称')
    await page.getByRole('button', { name: '打开弹窗', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '编辑公共控件', exact: true })
    const draft = dialog.getByRole('textbox', { name: '弹窗备注', exact: true })
    await draft.fill('保留的输入和光标')
    await draft.focus()
    await applyTokens(page, 'light')
    await expect(draft).toBeFocused()
    await expect(draft).toHaveValue('保留的输入和光标')
    await dialog.getByRole('button', { name: '弹窗账户', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: '弹窗账户', exact: true })).toBeFocused()
    await dialog.getByRole('button', { name: '模拟等待', exact: true }).click()
    await expect(dialog).toHaveAttribute('aria-busy', 'true')
    await expect(dialog.getByRole('button', { name: '关闭编辑公共控件', exact: true })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '结束等待', exact: true }).click()
    await dialog.getByRole('button', { name: '打开内层', exact: true }).click()
    const child = page.getByRole('dialog', { name: '内层确认', exact: true })
    await expect(child).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(child).toHaveCount(0)
    await expect(dialog.locator('#nested-launch')).toBeFocused()
    const box = (await dialog.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1)
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeInViewport()
    await page.screenshot({ path: test.info().outputPath(`dialog-short-${width}.png`), animations: 'disabled' })
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.getByRole('button', { name: '打开弹窗', exact: true })).toBeFocused()
    await expect(page.getByRole('textbox', { name: '备注', exact: true })).toHaveValue('保留的输入和光标')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

for (const scheme of ['light', 'dark'] as const) {
  test(`有效借贷说明保持普通文字对比度 ${scheme}`, async ({ page }) => {
    await guard(page)
    await financeFixture(page, 'top', { clock: false, contextRoutes: true, navigation: false })
    await page.route('**/api/v1/lendings?*', route => route.fulfill({ json: { code: 0, data: [] } }))
    await page.route('**/api/v1/lendings/summary', route => route.fulfill({ json: { code: 0, data: {
      total_lend_out: 0, total_borrow_in: 0, active_lend_out: 0, active_borrow_in: 0,
      settled_lend_out: 0, settled_borrow_in: 0, total_receivable: 0, total_payable: 0, net_lending: 0,
    } } }))
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await page.goto('/#/lendings')
    await expect(page.getByRole('heading', { name: '借贷', exact: true })).toBeVisible()
    const descriptions = page.getByText('0 笔进行中', { exact: true })
    await expect(descriptions).toHaveCount(2)
    const ratios = await Promise.all((await descriptions.all()).map(description => contrast(description)))
    for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5)
    await writeFile(test.info().outputPath('lending-contrast.json'), JSON.stringify({ scheme, ratios }, null, 2))
    await page.screenshot({ path: test.info().outputPath(`lending-description-${scheme}.png`), animations: 'disabled' })
  })
}

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`按压反馈保持占位，忙碌提示和减少动态一致 ${motion}`, async ({ page }) => {
    await controls(page, 'light', motion)
    const action = page.getByRole('button', { name: '主要动作', exact: true })
    const initialWidth = await action.evaluate(element => (element as HTMLElement).offsetWidth)
    await action.focus()
    await page.keyboard.down('Space')
    if (motion === 'no-preference') await expect(action).toHaveCSS('scale', '0.975')
    else await expect(action).toHaveCSS('scale', 'none')
    expect(await action.evaluate(element => (element as HTMLElement).offsetWidth)).toBe(initialWidth)
    await page.keyboard.up('Space')
    await expect(action).toHaveCSS('scale', 'none')
    const busy = page.getByRole('button', { name: '处理中', exact: true })
    await expect(busy).toBeDisabled()
    expect(await busy.evaluate(element => getComputedStyle(element, '::after').animationName)).toBe(motion === 'reduce' ? 'none' : 'ledger-busy')
    await page.getByRole('button', { name: '账户', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '账户', exact: true })).toBeFocused()
    await page.getByRole('button', { name: '账户', exact: true }).click()
    await expect(page.getByRole('combobox', { name: '搜索账户', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('option')).toHaveCount(0)
  })
}

test('连续切换选项可打断，减少动态切换后选中背景准确落位', async ({ page }) => {
  await controls(page, 'light', 'no-preference')
  await page.evaluate(() => document.documentElement.style.setProperty('--ledger-motion-selection', '2000ms'))
  const group = page.getByRole('group', { name: '账户类型', exact: true })
  await group.getByRole('button').first().focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('End')
  const selected = group.getByRole('button').last()
  await expect(selected).toHaveAttribute('aria-pressed', 'true')
  await expect(selected).toBeFocused()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const marker = group.locator('.finance-selection-marker')
  await expect.poll(() => marker.evaluate(element => element.getAnimations().some(animation => animation.playState === 'running'))).toBe(false)
  const bounds = (await selected.boundingBox())!
  const result = (await marker.boundingBox())!
  expect(Math.abs(result.x - bounds.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(result.y - bounds.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(result.width - bounds.width)).toBeLessThanOrEqual(1)
})

test('Toast 悬停与键盘阅读不会被自动关闭打断', async ({ page }) => {
  await page.clock.install()
  await controls(page, 'light')
  await page.getByRole('button', { name: '短时提示', exact: true }).click()
  const message = page.getByRole('status').filter({ hasText: '正在阅读的提示' })
  await message.hover()
  await page.clock.runFor(2000)
  await expect(message).toBeVisible()
  await message.getByRole('button').focus()
  await page.mouse.move(0, 0)
  await page.clock.runFor(2000)
  await expect(message).toBeVisible()
  await page.getByRole('button', { name: '主要动作', exact: true }).focus()
  await page.clock.runFor(1000)
  await expect(message).toHaveCount(0)
})
