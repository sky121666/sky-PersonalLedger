// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { retryWithFocus } from './retryFocus'

const hosts: HTMLElement[] = []
afterEach(() => hosts.splice(0).forEach(host => host.remove()))
function controls() {
  const host = document.createElement('div')
  host.innerHTML = '<button>重试</button><section tabindex="-1">结果</section><input aria-label="其他输入">'
  document.body.append(host); hosts.push(host)
  return { host, retry: host.querySelector('button')!, result: host.querySelector('section')!, other: host.querySelector('input')! }
}
function activate(button: HTMLButtonElement, request: () => Promise<unknown>, fallback: () => HTMLElement | null) {
  let completion: Promise<unknown>
  button.addEventListener('click', event => { completion = retryWithFocus(event, request, fallback) }, { once: true })
  button.focus(); button.click()
  return completion!
}

it('restores keyboard focus to results when the retry action disappears', async () => {
  const c = controls()
  await expect(activate(c.retry, async () => { c.retry.remove(); return 'loaded' }, () => c.result)).resolves.toBe('loaded')
  expect(document.activeElement).toBe(c.result)
})

it('retains a failed retry action without swallowing its rejection', async () => {
  const c = controls(), failure = new Error('offline')
  await expect(activate(c.retry, async () => { throw failure }, () => c.result)).rejects.toBe(failure)
  expect(document.activeElement).toBe(c.retry)
})

it('does not steal focus when the user chooses another control during the request', async () => {
  const c = controls()
  let release!: () => void
  const request = new Promise<void>(resolve => { release = resolve })
  const completion = activate(c.retry, () => request, () => c.result)
  c.other.focus(); c.retry.remove(); release(); await completion
  expect(document.activeElement).toBe(c.other)
})

it('does not focus a detached destination after navigating away', async () => {
  const c = controls()
  await activate(c.retry, async () => { c.host.remove() }, () => c.result)
  expect(document.activeElement).not.toBe(c.result)
})

it('cancels restoration after the user moves elsewhere, even if they later blur to body', async () => {
  const c = controls()
  let release!: () => void
  const request = new Promise<void>(resolve => { release = resolve })
  const completion = activate(c.retry, () => request, () => c.result)
  c.other.focus(); c.other.blur(); c.retry.remove(); release(); await completion
  expect(document.activeElement).toBe(document.body)
})
