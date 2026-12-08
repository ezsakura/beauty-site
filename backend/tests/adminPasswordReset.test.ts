import assert from 'node:assert/strict'
import test from 'node:test'
import { ADMIN_PASSWORD_RESET_TTL_MS, createAdminPasswordReset, hashAdminPasswordResetToken, isAdminPasswordResetValid } from '../src/adminPasswordReset.js'

test('admin password reset links use unique random tokens and a fifteen-minute expiry', () => {
  const now = new Date('2026-12-07T12:00:00.000Z')
  const first = createAdminPasswordReset(now)
  const second = createAdminPasswordReset(now)

  assert.match(first.token, /^[a-f0-9]{64}$/)
  assert.notEqual(first.token, second.token)
  assert.equal(first.expiresAt.getTime(), now.getTime() + ADMIN_PASSWORD_RESET_TTL_MS)
  assert.equal(hashAdminPasswordResetToken(first.token).length, 64)
})

test('admin password reset links are invalid when missing or expired', () => {
  const now = new Date('2026-12-07T12:00:00.000Z')

  assert.equal(isAdminPasswordResetValid(null, now), false)
  assert.equal(isAdminPasswordResetValid(new Date(now.getTime()), now), false)
  assert.equal(isAdminPasswordResetValid(new Date(now.getTime() + 1), now), true)
})
