// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { ledgerStamp } from './ledgerDatabase'

const owner = '/api/v1:8'
const identity = { apiBase: '/api/v1', userId: 8, origin: location.origin, sessionGeneration: 5 }
const journal = 'personal-ledger:restore:v1:' + encodeURIComponent(owner)
const notice = 'personal-ledger:restoration:v1:' + encodeURIComponent(owner)
const id = crypto.randomUUID()
const previous = crypto.randomUUID()
const pending = { id, filename: 'example.json' }
afterEach(() => localStorage.clear())

it('fences unknown restores and rejects stale completion notices across restarts', () => {
  expect(ledgerStamp(identity)).toBe('')
  localStorage.setItem(journal, JSON.stringify(pending))
  expect(() => ledgerStamp(identity)).toThrow()
  expect(ledgerStamp({ ...identity, userId: 9 })).toBe('')
  for (const result of [{ operation_id: previous, state: 'completed' }, { operation_id: id, state: 'committed_pending' }]) {
    localStorage.setItem(notice, JSON.stringify({ owner, result }))
    expect(() => ledgerStamp(identity)).toThrow()
  }
  localStorage.setItem(notice, JSON.stringify({ owner, result: { operation_id: id, state: 'completed' } }))
  expect(ledgerStamp(identity)).toBe(id)
  localStorage.removeItem(journal)
  expect(ledgerStamp(identity)).toBe(id)
})

it('only a matching, explicitly uncommitted outcome can retain the previous identity', () => {
  localStorage.setItem(notice, JSON.stringify({ owner, result: { operation_id: previous, state: 'completed' } }))
  for (const raw of ['', '{}', 'null', JSON.stringify({ ...pending, version: 2 }), JSON.stringify({
    ...pending, notCommitted: { operation_id: previous, state: 'not_committed' },
  })]) {
    localStorage.setItem(journal, raw)
    expect(() => ledgerStamp(identity)).toThrow()
  }
  localStorage.setItem(journal, JSON.stringify({ ...pending, notCommitted: { operation_id: id, state: 'not_committed' } }))
  expect(ledgerStamp(identity)).toBe(previous)
})
