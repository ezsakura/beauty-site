import assert from 'node:assert/strict'
import test from 'node:test'
import { createTelegramAdminLink, isTelegramAdminLinkValid, TELEGRAM_ADMIN_LINK_TTL_MS } from '../src/telegramAdminLink.js'

test('Telegram admin links use random tokens and expire after fifteen minutes', () => {
  const now = new Date('2026-12-04T12:00:00.000Z')
  const first = createTelegramAdminLink(now)
  const second = createTelegramAdminLink(now)

  assert.match(first.token, /^[a-f0-9]{48}$/)
  assert.notEqual(first.token, second.token)
  assert.equal(first.expiresAt.getTime(), now.getTime() + TELEGRAM_ADMIN_LINK_TTL_MS)
})

test('Telegram admin links are invalid when missing or expired', () => {
  const now = new Date('2026-12-04T12:00:00.000Z')

  assert.equal(isTelegramAdminLinkValid(null, now), false)
  assert.equal(isTelegramAdminLinkValid(new Date(now.getTime()), now), false)
  assert.equal(isTelegramAdminLinkValid(new Date(now.getTime() + 1), now), true)
})
