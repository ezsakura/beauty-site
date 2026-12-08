import assert from 'node:assert/strict'
import test from 'node:test'
import { getBookingDateRange, isBookingDateInRange } from '../src/bookingDateRange.js'

test('booking window uses the Moscow calendar date and includes both boundaries', () => {
  const now = new Date('2026-12-06T21:30:00.000Z')
  const range = getBookingDateRange(now)

  assert.deepEqual(range, { min: '2026-12-07', max: '2027-01-07' })
  assert.equal(isBookingDateInRange('2026-12-07', now), true)
  assert.equal(isBookingDateInRange('2027-01-07', now), true)
  assert.equal(isBookingDateInRange('2026-12-06', now), false)
  assert.equal(isBookingDateInRange('2027-01-08', now), false)
})

test('booking window clamps to the last day when the next month is shorter', () => {
  assert.deepEqual(getBookingDateRange(new Date('2026-01-30T09:00:00.000Z')), {
    min: '2026-01-30',
    max: '2026-02-28',
  })
})
