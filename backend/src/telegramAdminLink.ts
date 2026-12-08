import { randomBytes } from 'node:crypto'

export const TELEGRAM_ADMIN_LINK_TTL_MS = 15 * 60_000

export function createTelegramAdminLink(now = new Date()) {
  return {
    token: randomBytes(24).toString('hex'),
    expiresAt: new Date(now.getTime() + TELEGRAM_ADMIN_LINK_TTL_MS),
  }
}

export function isTelegramAdminLinkValid(expiresAt: Date | null, now = new Date()) {
  return expiresAt !== null && expiresAt.getTime() > now.getTime()
}
