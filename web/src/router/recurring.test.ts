import { expect, it, vi } from 'vitest'
import { getNavigationItems } from '@/app/workspace/navigation/catalog'
import { document } from '@/contracts/testing/schemaValidator'

vi.mock('vue-router', async importOriginal => {
  const router = await importOriginal<typeof import('vue-router')>()
  return { ...router, createWebHashHistory: router.createMemoryHistory }
})

it('keeps recurring controls in templates with only explicit scheduling operations', async () => {
  const { default: router } = await import('./index')
  const destinations = [
    ...router.getRoutes().map(route => [route.path, String(route.name), route.meta.title]),
    ...getNavigationItems().map(item => [item.id, item.path, item.label]),

  ]
  expect(Object.keys(document.paths).filter(path => path.includes('recurring'))).toEqual(['/recurring', '/recurring/{id}/act'])
  expect(Object.keys(document.paths['/recurring']!)).toEqual(['get', 'post'])
  expect(Object.keys(document.paths['/recurring/{id}/act']!)).toEqual(['post'])
  for (const destination of destinations) {
    expect(JSON.stringify(destination)).not.toMatch(/recurring|周期(?:交易|记账)|定期记账/i)
  }
})
