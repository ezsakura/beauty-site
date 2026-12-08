import { normalizePhone } from './clientIdentity.js'

const telegramUsernamePattern = /^[A-Za-z][A-Za-z0-9_]{4,31}$/
const maxUsernamePattern = /^[A-Za-z0-9_]{5,64}$/

export function normalizeTelegramContact(value: string | null | undefined) {
  const input = (value ?? '').trim()
  if (!input) return ''

  const linkMatch = /^(?:https:\/\/)?t\.me\/([A-Za-z][A-Za-z0-9_]{4,31})\/?$/i.exec(input)
  const username = linkMatch?.[1] ?? input.replace(/^@/, '')
  if (!telegramUsernamePattern.test(username)) return null
  return `@${username.toLowerCase()}`
}

export function normalizeMaxContact(value: string | null | undefined) {
  const input = (value ?? '').trim()
  if (!input) return ''

  const linkMatch = /^(?:https:\/\/)?max\.ru\/([A-Za-z0-9_]{5,64})\/?$/i.exec(input)
  if (linkMatch) return `@${linkMatch[1].toLowerCase()}`

  const username = input.replace(/^@/, '')
  if (maxUsernamePattern.test(username)) return `@${username.toLowerCase()}`

  if (!/^\+?[0-9][0-9\s().-]*$/.test(input)) return null
  const digits = input.replace(/\D/g, '')
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null
  const phone = normalizePhone(input)
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null
}
