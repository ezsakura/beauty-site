import assert from 'node:assert/strict'
import test from 'node:test'
import { isReviewRequestEligible } from '../src/reviewScheduling.js'

const visit = {
  bookingStatus: 'CONFIRMED',
  status: 'NEW',
  appointmentSlot: '2026-12-04T10:00',
  durationMinutes: 60,
  reviewRequestedAt: null,
  telegramChatId: '12345',
}

test('review requests become due 30 minutes after the scheduled service ends', () => {
  assert.equal(isReviewRequestEligible(visit, new Date('2026-12-04T08:29:59.999Z')), false)
  assert.equal(isReviewRequestEligible(visit, new Date('2026-12-04T08:30:00.000Z')), true)
})

test('review requests require an eligible booking, a Telegram chat, and no prior request', () => {
  assert.equal(isReviewRequestEligible({ ...visit, bookingStatus: 'PENDING' }, new Date('2026-12-04T08:30:00Z')), false)
  assert.equal(isReviewRequestEligible({ ...visit, status: 'IN_WORK', bookingStatus: 'PENDING' }, new Date('2026-12-04T08:30:00Z')), true)
  assert.equal(isReviewRequestEligible({ ...visit, telegramChatId: null }, new Date('2026-12-04T08:30:00Z')), false)
  assert.equal(isReviewRequestEligible({ ...visit, reviewRequestedAt: new Date() }, new Date('2026-12-04T08:30:00Z')), false)
})
