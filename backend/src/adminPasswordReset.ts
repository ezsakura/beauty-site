import { createHash, randomBytes } from 'node:crypto'

export const ADMIN_PASSWORD_RESET_TTL_MS = 15 * 60_000

export function createAdminPasswordReset(now = new Date()) {
  return {
    token: randomBytes(32).toString('hex'),
    expiresAt: new Date(now.getTime() + ADMIN_PASSWORD_RESET_TTL_MS),
  }
}

export function hashAdminPasswordResetToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function isAdminPasswordResetValid(expiresAt: Date | null, now = new Date()) {
  return expiresAt !== null && expiresAt.getTime() > now.getTime()
}
