import assert from 'node:assert/strict'
import test from 'node:test'
import { getBookingDecisionUpdate } from '../src/bookingDecision.js'

test('confirming a booking also moves its lead into work', () => {
  assert.deepEqual(getBookingDecisionUpdate('confirm'), {
    bookingStatus: 'CONFIRMED',
    status: 'IN_WORK',
  })
})

test('cancelling a booking rejects its lead', () => {
  assert.deepEqual(getBookingDecisionUpdate('cancel'), {
    bookingStatus: 'CANCELLED',
    status: 'REJECTED',
  })
})
