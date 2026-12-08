const telegramUsernamePattern = /^[A-Za-z][A-Za-z0-9_]{4,31}$/
const maxUsernamePattern = /^[A-Za-z0-9_]{5,64}$/

function normalizePhone(value: string) {
  const digits = value.replace(/\D/g, '')
  const canonical = digits.length === 10
    ? `7${digits}`
    : digits.length === 11 && digits.startsWith('8')
      ? `7${digits.slice(1)}`
      : digits
  return `+${canonical}`
}

export function normalizeTelegramContact(value: string) {
  const input = value.trim()
  if (!input) return ''

  const linkMatch = /^(?:https:\/\/)?t\.me\/([A-Za-z][A-Za-z0-9_]{4,31})\/?$/i.exec(input)
  const username = linkMatch?.[1] ?? input.replace(/^@/, '')
  return telegramUsernamePattern.test(username) ? `@${username.toLowerCase()}` : null
}

export function normalizeMaxContact(value: string) {
  const input = value.trim()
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
