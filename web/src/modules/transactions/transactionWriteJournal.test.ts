import { describe, expect, it } from 'vitest'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { isTransactionWriteRejection } from './transactionWriteJournal'

describe('transaction write refusal classification', () => {
  it.each([404, 409])('keeps a session renewal HTTP %s failure uncertain', status => {
    expect(isTransactionWriteRejection(new SessionUnavailableError(status))).toBe(false)
  })

  it.each([400, 404, 409, 428])('still recognizes a transaction business refusal with HTTP %s', status => {
    expect(isTransactionWriteRejection({ status })).toBe(true)
  })

  it.each([
    { status: 408 },
    { status: 429 },
    { status: 409, code: 40903 },
    { status: 409, code: 40913 },
  ])('keeps an uncertain transaction outcome %j', error => {
    expect(isTransactionWriteRejection(error)).toBe(false)
  })
})
