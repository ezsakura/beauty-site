import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { prisma } from './db.js'

const apiBaseUrl = 'https://platform-api2.max.ru'
const configuredWebhookSecret = process.env.MAX_WEBHOOK_SECRET?.trim()
if (process.env.NODE_ENV === 'production' && (configuredWebhookSecret?.length ?? 0) < 16) {
  throw new Error('Production requires a MAX_WEBHOOK_SECRET with at least 16 characters')
}
const webhookSecret = configuredWebhookSecret || randomBytes(32).toString('hex')

export class MaxApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'MaxApiError'
  }
}

function getWebhookUrl() {
  const configuredUrl = process.env.MAX_WEBHOOK_URL?.trim()
  if (configuredUrl) return configuredUrl
  const siteDomain = process.env.SITE_DOMAIN?.trim()
  if (process.env.NODE_ENV === 'production' && siteDomain) return `https://${siteDomain}/api/max/webhook`
  return null
}

export function getMaxConnectionUrl(username: string, linkToken: string) {
  return `https://max.ru/${username.replace(/^@/, '')}?start=${encodeURIComponent(linkToken)}`
}

export function getMaxBotStartedData(update: unknown) {
  if (!update || typeof update !== 'object') return null
  const event = update as Record<string, unknown>
  if (event.update_type !== 'bot_started') return null

  const user = event.user && typeof event.user === 'object' ? event.user as Record<string, unknown> : null
  const message = event.message && typeof event.message === 'object' ? event.message as Record<string, unknown> : null
  const userId = user?.user_id ?? event.user_id
  const payload = event.payload ?? event.start_payload ?? message?.payload
  if ((typeof userId !== 'string' && typeof userId !== 'number') || (typeof payload !== 'string' && typeof payload !== 'number')) return null

  return { userId: String(userId), payload: String(payload) }
}

export function isMaxWebhookSecretValid(suppliedSecret: string | undefined) {
  if (!suppliedSecret) return false
  const expectedHash = createHash('sha256').update(webhookSecret).digest()
  const suppliedHash = createHash('sha256').update(suppliedSecret).digest()
  return timingSafeEqual(expectedHash, suppliedHash)
}

async function maxRequest<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    const headers = new Headers(init?.headers)
    headers.set('Authorization', token)
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new MaxApiError('Не удалось связаться с API MAX. Проверьте подключение и повторите попытку.', 502)
  }

  const result = await response.json().catch(() => ({})) as { success?: boolean; message?: string }
  if (!response.ok || result.success === false) {
    const message = path === '/me'
      ? 'MAX не принял токен бота. Проверьте токен и попробуйте снова.'
      : 'Не удалось зарегистрировать webhook MAX. Проверьте адрес webhook и повторите попытку.'
    throw new MaxApiError(message, path === '/me' ? 400 : 502)
  }
  return result as T
}

export async function validateMaxBotToken(token: string) {
  const bot = await maxRequest<{ username?: string; name?: string; is_bot?: boolean }>(token, '/me')
  const username = bot.username?.replace(/^@/, '')
  if (!username || !/^[A-Za-z0-9_]{5,64}$/.test(username)) {
    throw new MaxApiError('MAX API не вернул корректный username бота.', 502)
  }
  return { username, name: bot.name ?? username }
}

export async function handleMaxBotStarted(update: unknown, siteId: string) {
  const data = getMaxBotStartedData(update)
  if (!data) return false

  const now = new Date()
  const claimed = await prisma.site.updateMany({
    where: { id: siteId, maxLinkToken: data.payload, maxLinkExpiresAt: { gt: now } },
    data: { maxAdminUserId: data.userId, maxLinkToken: null, maxLinkExpiresAt: null },
  })
  if (!claimed.count) return false

  const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId }, select: { maxBotToken: true } })
  const token = site.maxBotToken || process.env.MAX_BOT_TOKEN
  if (token) {
    void sendMaxMessage(token, data.userId, 'MAX подключён к сайту. Новые заявки будут приходить сюда.')
      .catch(() => console.error('Could not send MAX connection confirmation'))
  }
  return true
}

export async function sendMaxMessage(token: string, userId: string, text: string) {
  const url = new URL(`${apiBaseUrl}/messages`)
  url.searchParams.set('user_id', userId)
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(10_000),
      })
      const result = await response.json() as { success?: boolean; message?: string }
      if (!response.ok || result.success === false) {
        throw new Error(`MAX API returned ${response.status}: ${result.message ?? response.statusText}`)
      }
      return
    } catch (error) {
      if (attempt >= 2) throw error
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
    }
  }
}

export async function registerMaxWebhook(token: string) {
  const webhookUrl = getWebhookUrl()
  if (!webhookUrl) throw new MaxApiError('Для MAX требуется доступный извне HTTPS-адрес webhook: задайте MAX_WEBHOOK_URL.', 400)

  const parsedUrl = new URL(webhookUrl)
  if (parsedUrl.protocol !== 'https:' || parsedUrl.port) throw new MaxApiError('Webhook MAX должен использовать HTTPS на порту 443.', 400)
  if (!/^[a-zA-Z0-9_-]{5,256}$/.test(webhookSecret)) throw new MaxApiError('MAX_WEBHOOK_SECRET должен содержать 5–256 букв, цифр, _ или -.', 400)

  await maxRequest(token, '/subscriptions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: parsedUrl.toString(), update_types: ['bot_started'], secret: webhookSecret }),
  })
}

export async function registerConfiguredMaxWebhooks() {
  const sites = await prisma.site.findMany({
    where: { maxBotToken: { not: null } },
    select: { id: true, maxBotToken: true },
  })
  const configuredTokens = [...new Set([
    ...sites.flatMap((site) => site.maxBotToken ? [site.maxBotToken] : []),
    ...(process.env.MAX_BOT_TOKEN ? [process.env.MAX_BOT_TOKEN] : []),
  ])]
  const results = await Promise.allSettled(configuredTokens.map((token) => registerMaxWebhook(token)))
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      const details = result.reason instanceof MaxApiError ? result.reason.message : 'Unexpected error'
      console.error(`MAX webhook registration failed for configured bot ${index + 1}: ${details}`)
    }
  })
}
