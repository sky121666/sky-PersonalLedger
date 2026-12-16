import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { document } from './testing/schemaValidator'

function registeredOperations(file: string, initialGroups: Record<string, string>) {
  const source = readFileSync(new URL(`../../../backend/internal/handler/${file}`, import.meta.url), 'utf8')
  const groups = new Map(Object.entries(initialGroups))
  const operations: string[] = []
  for (const line of source.split('\n')) {
    // Gin groups may supply middleware after their path, including JWT-only routes.
    const group = /^\s*(\w+)\s*:=\s*(\w+)\.Group\("([^"]*)"\s*[,)]/.exec(line)
    if (group && groups.has(group[2]!)) groups.set(group[1]!, groups.get(group[2]!)! + group[3])
    const route = /^\s*(\w+)\.(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\("([^"]*)"/.exec(line)
    if (route && groups.has(route[1]!)) {
      const path = (groups.get(route[1]!)! + route[3]).replace(/:([A-Za-z]\w*)/g, '{$1}')
      operations.push(`${route[2]} ${path}`)
    }
  }
  return operations
}

test('the published schema covers every currently registered operation including account logs and health', () => {
  const registered = [
    ...registeredOperations('handler.go', { api: '', protected: '' }),
    ...registeredOperations('inventory.go', { g: '/inventory' }),
    ...registeredOperations('debt.go', { group: '/debt' })
  ]
  expect(registered.length).toBeGreaterThan(140)
  expect(registered).toContain('GET /health')
  const published = Object.entries(document.paths).flatMap(([path, methods]) =>
    Object.keys(methods as object).filter(method => /^(get|post|put|patch|delete|head|options)$/.test(method))
      .map(method => `${method.toUpperCase()} ${path}`))
  expect(published.sort()).toEqual(registered.sort())
})

test('operation IDs are unique so adding modules cannot overwrite existing request functions', () => {
  const operations = Object.values(document.paths).flatMap(methods =>
    Object.values(methods as Record<string, { operationId?: string }>).filter(value => value.operationId))
  const identifiers = operations.map(operation => operation.operationId)
  expect(new Set(identifiers).size).toBe(identifiers.length)
})
