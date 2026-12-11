import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync } from 'node:fs'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import cookieParser from 'cookie-parser'
import express, { type NextFunction, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import helmet from 'helmet'
import jwt from 'jsonwebtoken'
import multer from 'multer'
import { fileTypeFromFile } from 'file-type'
import { z } from 'zod'
import { prisma, tenantContext } from './db.js'
import { getConfiguredTemplate, getDefaultLandingSections, getDefaultLandingSettings, landingPageSchema, type LandingTemplateId } from './landing.js'
import { handleTelegramWebhook, runRetentionJob, sendTelegramAdminMessage, startRetentionJob, TelegramApiError, validateTelegramBotToken } from './telegram.js'
import { handleMaxBotStarted, getMaxConnectionUrl, isMaxWebhookSecretValid, registerConfiguredMaxWebhooks, registerMaxWebhook, validateMaxBotToken, MaxApiError } from './max.js'
import { notifyBooking } from './notificationService.js'
import { groupClientsByIdentity, normalizePhone, normalizeTelegramUsername } from './clientIdentity.js'
import { createTelegramAdminLink } from './telegramAdminLink.js'
import { createAdminPasswordReset, hashAdminPasswordResetToken } from './adminPasswordReset.js'
import { normalizeMaxContact, normalizeTelegramContact } from './contactIdentifiers.js'
import { calculateFirstVisitPrice } from './firstVisitPromotion.js'
import { isBookingDateInRange } from './bookingDateRange.js'
import { buildFinanceReport } from './financeAnalytics.js'

const app = express()
const isVercel = Boolean(process.env.VERCEL)
const port = Number(process.env.PORT ?? (process.env.VERCEL_CONTAINER === 'true' ? 80 : 3002))
const uploadDirectory = path.resolve(process.env.UPLOAD_DIR ?? (isVercel ? '/tmp/uploads' : './uploads'))
const jwtSecret = process.env.JWT_SECRET ?? ''
const adminDomain = process.env.ADMIN_DOMAIN
const siteDomain = process.env.SITE_DOMAIN
const dummyAdminPasswordHash = bcrypt.hashSync(randomBytes(32).toString('hex'), 12)
const leadStatuses = ['NEW', 'IN_WORK', 'REJECTED', 'COMPLETED'] as const
type LeadStatus = typeof leadStatuses[number]
const leadTransitions: Record<LeadStatus, readonly LeadStatus[]> = {
  NEW: ['IN_WORK', 'REJECTED'],
  IN_WORK: ['COMPLETED'],
  REJECTED: [],
  COMPLETED: [],
}
const completedWorkSchema = z.object({
  title: z.string().trim().min(2).max(150),
  description: z.string().trim().min(2).max(2000),
  location: z.string().trim().min(2).max(150),
  duration: z.string().trim().max(100),
  price: z.number().min(0).max(1_000_000).nullable().optional(),
  imageUrl: z.string().trim().min(1).max(1000),
}).strict()

if (!jwtSecret) throw new Error('JWT_SECRET must be configured')
if (process.env.NODE_ENV === 'production' && (jwtSecret === 'local-dev-jwt-secret-change-before-deployment' || jwtSecret.length < 32)) throw new Error('Production requires a unique JWT_SECRET with at least 32 characters')
if (process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== 'true') throw new Error('Production requires COOKIE_SECURE=true')
if (process.env.NODE_ENV === 'production' && (process.env.SETUP_TOKEN?.trim().length ?? 0) < 32) throw new Error('Production requires a SETUP_TOKEN with at least 32 characters')
if (process.env.NODE_ENV === 'production' && (process.env.MAX_WEBHOOK_SECRET?.trim().length ?? 0) < 16) throw new Error('Production requires a MAX_WEBHOOK_SECRET with at least 16 characters')

if (!isVercel) mkdirSync(uploadDirectory, { recursive: true })
// Local traffic goes through one Nginx hop. Production traffic goes through
// Caddy then Nginx; Caddy sanitizes XFF and Nginx appends its peer address.
// Vercel routes traffic through a single edge proxy hop.
app.set('trust proxy', isVercel ? 1 : process.env.NODE_ENV === 'production' ? 2 : 1)
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'img-src': ["'self'", 'data:', 'https:'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
    },
  },
}))
app.use(express.json({ limit: '1mb' }))
app.use(cookieParser())
app.use('/uploads', express.static(uploadDirectory, { maxAge: '7d', immutable: true }))

type AuthRequest = Request & { admin?: string }
async function requireAdmin(request: AuthRequest, response: Response, next: NextFunction) {
  try {
    const token = request.cookies.admin_session
    const payload = jwt.verify(token, jwtSecret) as jwt.JwtPayload
    if (typeof payload.sub !== 'string' || payload.siteId !== tenantContext.getStore()) throw new Error('Invalid session')
    const account = await prisma.adminAccount.findFirst({ where: { siteId: tenantContext.getStore()!, username: payload.sub }, select: { sessionVersion: true } })
    if (!account || account.sessionVersion !== (typeof payload.ver === 'number' ? payload.ver : 0)) throw new Error('Invalid session')
    request.admin = payload.sub
    next()
  } catch {
    response.status(401).json({ error: 'Требуется вход в панель' })
  }
}

app.use('/api', async (request, response, next) => {
  if (request.path === '/health') return next()
  if (request.path === '/tls/authorize') return next()
  if (request.path.startsWith('/telegram/webhook/')) return next()
  if (request.path === '/cron/retention') return next()
  try {
    const supplied = process.env.NODE_ENV === 'production' ? undefined : request.get('x-tenant-domain')
    let domain = (supplied || request.get('host') || '').split(':')[0].toLowerCase().replace(/\.$/, '')
    if (domain === '127.0.0.1') domain = 'localhost'
    if (domain.startsWith('admin.')) domain = domain.slice('admin.'.length)
    if (domain === adminDomain?.split(':')[0].toLowerCase()) domain = (siteDomain || 'localhost').split(':')[0].toLowerCase()
    let site = await prisma.site.findUnique({ where: { domain } })
    if (!site && isVercel && domain.endsWith('.vercel.app')) {
      const fallbackDomain = siteDomain?.split(':')[0].toLowerCase()
      site = (fallbackDomain ? await prisma.site.findUnique({ where: { domain: fallbackDomain } }) : null)
        ?? await prisma.site.findUnique({ where: { id: 'localhost' } })
        ?? await prisma.site.findFirst({ orderBy: { id: 'asc' } })
    }
    if (!site) return response.status(404).json({ error: 'Сайт для этого домена не настроен' })
    tenantContext.run(site.id, next)
  } catch (error) { next(error) }
})

function requireSameOrigin(request: Request, response: Response, next: NextFunction) {
  if (request.get('x-requested-with') !== 'XMLHttpRequest') return response.status(403).json({ error: 'Запрос не прошел проверку источника' })
  const origin = request.get('origin')
  const host = request.get('host')
  if (origin) {
    try {
      const originUrl = new URL(origin)
      const allowedHosts = [host, adminDomain, siteDomain, ...(process.env.NODE_ENV === 'production' ? [] : ['localhost:3001', '127.0.0.1:3001'])].filter((value): value is string => Boolean(value))
      const sameHost = allowedHosts.some((allowedHost) => {
        try { return new URL(`${originUrl.protocol}//${allowedHost}`).host.toLowerCase() === originUrl.host.toLowerCase() }
        catch { return false }
      })
      if (!['http:', 'https:'].includes(originUrl.protocol) || !sameHost) return response.status(403).json({ error: 'Запрос с другого сайта запрещен' })
    } catch {
      return response.status(403).json({ error: 'Некорректный источник запроса' })
    }
  } else if (request.get('sec-fetch-site') === 'cross-site' || request.get('sec-fetch-site') === 'same-site') {
    return response.status(403).json({ error: 'Запрос с другого сайта запрещен' })
  }
  next()
}

function constantTimeEqual(left: string, right: string) {
  const leftHash = createHash('sha256').update(left).digest()
  const rightHash = createHash('sha256').update(right).digest()
  return timingSafeEqual(leftHash, rightHash)
}

function requireSetupToken(request: Request, response: Response) {
  const setupToken = process.env.SETUP_TOKEN?.trim()
  if (setupToken && !constantTimeEqual(request.get('x-setup-token') ?? '', setupToken)) {
    response.status(403).json({ error: 'Откройте ссылку первоначальной настройки, которую показал deploy.sh.' })
    return false
  }
  if (process.env.NODE_ENV === 'production' && (setupToken?.length ?? 0) < 32) {
    response.status(503).json({ error: 'Первоначальная настройка временно недоступна.' })
    return false
  }
  return true
}

function safeImageUrl(value: string) {
  if (value === '') return true
  if (/["'()\\ ]/.test(value)) return false
  if (value.startsWith('/uploads/') && !value.startsWith('//') && !/[\\\u0000-\u001f]/.test(value)) return true
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

const leadLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false })
const adminLoginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false })
const setupLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 3, standardHeaders: true, legacyHeaders: false })
const setupTelegramLinkLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false })
const passwordResetRequestLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 3, standardHeaders: true, legacyHeaders: false })
const passwordResetCompleteLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false })
const availabilityLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 60, standardHeaders: true, legacyHeaders: false })
const publicReadLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false })

app.get('/api/health', (_request, response) => response.json({ status: 'ok' }))
app.post('/api/telegram/webhook/:siteId', async (request, response, next) => {
  try {
    await handleTelegramWebhook(String(request.params.siteId ?? ''), request, response)
  } catch (error) { next(error) }
})
app.all('/api/cron/retention', async (request, response, next) => {
  const cronSecret = process.env.CRON_SECRET?.trim()
  const auth = request.get('authorization') ?? ''
  if (!cronSecret || !constantTimeEqual(auth, `Bearer ${cronSecret}`)) return response.sendStatus(401)
  try {
    await runRetentionJob()
    response.json({ status: 'ok' })
  } catch (error) { next(error) }
})
app.post('/api/max/webhook', async (request, response, next) => {
  if (!isMaxWebhookSecretValid(request.get('x-max-bot-api-secret'))) return response.sendStatus(401)
  try {
    await handleMaxBotStarted(request.body, tenantContext.getStore()!)
    response.sendStatus(200)
  } catch (error) { next(error) }
})
app.get('/api/config', publicReadLimiter, async (_request, response, next) => {
  try { const site = await prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! }, select: { templateName: true, themeConfig: true, studioName: true, addressInfo: true, isInitialized: true, telegramBotToken: true, maxBotToken: true } }); response.set('Cache-Control', 'no-store').json({ templateType: site.templateName, template_type: site.templateName, theme: site.themeConfig, studioName: site.studioName, addressInfo: site.addressInfo, needsSetup: !site.isInitialized, telegramEnabled: Boolean(site.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN), maxEnabled: Boolean(site.maxBotToken || process.env.MAX_BOT_TOKEN) }) } catch (error) { next(error) }
})
app.get('/api/tls/authorize', publicReadLimiter, async (request, response) => {
  const domain = String(request.query.domain ?? '').toLowerCase().replace(/\.$/, '')
  const siteDomain = domain.startsWith('admin.') ? domain.slice('admin.'.length) : domain
  if (!domain || domain === 'localhost' || domain === adminDomain?.toLowerCase() || !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) return response.sendStatus(404)
  const site = await prisma.site.findUnique({ where: { domain: siteDomain } })
  response.sendStatus(site ? 200 : 404)
})

const moscowOffset = '+03:00'
const localDateTime = (date: string, time: string) => new Date(`${date}T${time}:00${moscowOffset}`)

app.get('/api/site-config', publicReadLimiter, async (_request, response, next) => {
  try {
    const siteId = tenantContext.getStore()!
    const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId } })
    const [services, portfolio, news, approvedReviews, workingHours] = await Promise.all([
      prisma.service.findMany({ where: { enabled: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      prisma.project.findMany({ where: { isPublished: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], take: 30 }),
      prisma.newsPost.findMany({ where: { isPublished: true }, orderBy: { publishedAt: 'desc' }, take: 20 }),
      prisma.review.findMany({ where: { status: 'APPROVED' }, orderBy: { createdAt: 'desc' }, take: 12 }),
      prisma.workingHour.findMany({ orderBy: { weekday: 'asc' } }),
    ])
    response.set('Cache-Control', 'no-store').json({ template_name: site.templateName, theme_config: site.themeConfig, niche_settings: site.nicheSettings, services, portfolio, reviews: news, approvedReviews, workingHours, telegramEnabled: Boolean(site.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN), maxEnabled: Boolean(site.maxBotToken || process.env.MAX_BOT_TOKEN) })
  } catch (error) { next(error) }
})

app.get('/api/slots', availabilityLimiter, async (request, response, next) => {
  const parsed = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), serviceIds: z.string().min(1) }).safeParse(request.query)
  if (!parsed.success) return response.status(400).json({ error: 'Укажите дату и услуги' })
  try {
    const { date, serviceIds: rawIds } = parsed.data
    const parsedDate = new Date(`${date}T00:00:00Z`)
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) return response.status(400).json({ error: 'Некорректная дата' })
    if (!isBookingDateInRange(date)) return response.status(400).json({ error: 'Запись доступна не далее чем на один месяц вперёд' })
    const serviceIds = [...new Set(rawIds.split(',').filter(Boolean))]
    const services = await prisma.service.findMany({ where: { id: { in: serviceIds }, enabled: true } })
    if (!services.length || services.length !== serviceIds.length || services.filter((s) => !s.isAddon).length !== 1) return response.status(400).json({ error: 'Выберите одну основную услугу и доступные дополнения' })
    const duration = services.reduce((sum, service) => sum + service.durationMinutes, 0)
    const price = services.reduce((sum, service) => sum + Number(service.price), 0)
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
    const dayStart = localDateTime(date, '00:00')
    const nextDay = new Date(dayStart.getTime() + 24 * 60 * 60_000)
    const [hours, settings, bookings, blocks] = await Promise.all([
      prisma.workingHour.findFirst({ where: { weekday, enabled: true } }),
      prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! }, select: { nicheSettings: true } }),
      prisma.lead.findMany({ where: { appointmentSlot: { startsWith: `${date}T` }, bookingStatus: { in: ['PENDING', 'CONFIRMED'] }, status: { not: 'REJECTED' } }, select: { appointmentSlot: true, durationMinutes: true } }),
      prisma.blockedSlot.findMany({ where: { startsAt: { lt: nextDay }, endsAt: { gt: dayStart } } }),
    ])
    if (!hours) return response.json({ date, times: [], blockedTimes: [], isWorkingDay: false, price, durationMinutes: duration })
    const config = settings.nicheSettings as { slotStepMinutes?: number }
    const step = Math.min(120, Math.max(5, Number(config.slotStepMinutes) || 30))
    const start = hours.openTime.split(':').map(Number).reduce((h, m) => h * 60 + m)
    const end = hours.closeTime.split(':').map(Number).reduce((h, m) => h * 60 + m)
    const occupied = bookings.flatMap((booking) => booking.appointmentSlot ? [{ start: localDateTime(date, booking.appointmentSlot.slice(11, 16)).getTime(), end: localDateTime(date, booking.appointmentSlot.slice(11, 16)).getTime() + (booking.durationMinutes ?? 60) * 60_000 }] : [])
    const now = new Date()
    const times: string[] = []
    const blockedTimes: Array<{ time: string; reason: string }> = []
    for (let minute = start; minute + duration <= end; minute += step) {
      const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
      const begin = localDateTime(date, time).getTime()
      if (begin <= now.getTime()) continue
      const endAt = begin + duration * 60_000
      const overlappingBlocks = blocks.filter((block) => begin < block.endsAt.getTime() && endAt > block.startsAt.getTime())
      if (overlappingBlocks.length) {
        const reasons = [...new Set(overlappingBlocks.map((block) => block.reason?.trim()).filter((reason): reason is string => Boolean(reason)))]
        blockedTimes.push({ time, reason: reasons.join(', ') || 'Занято' })
      } else if (!occupied.some((interval) => begin < interval.end && endAt > interval.start)) {
        times.push(time)
      }
    }
    response.json({ date, times, blockedTimes, isWorkingDay: true, price, durationMinutes: duration })
  } catch (error) { next(error) }
})

app.post('/api/bookings', leadLimiter, async (request, response, next) => {
  const body = z.object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().trim().min(7).max(32),
    telegramUsername: z.string().trim().max(512).optional(),
    telegram: z.string().trim().max(512).optional(),
    maxUsername: z.string().trim().max(512).optional(),
    max: z.string().trim().max(512).optional(),
    serviceIds: z.array(z.string()).min(1).max(10),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    notes: z.string().max(2000).optional().default(''),
    promoFirstVisit: z.boolean().optional(),
    promo_first_visit: z.boolean().optional(),
    consent: z.literal(true),
  }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте данные записи' })
  if (body.data.telegram && body.data.telegramUsername && body.data.telegram !== body.data.telegramUsername) return response.status(400).json({ error: 'Укажите один контакт Telegram.' })
  if (body.data.max && body.data.maxUsername && body.data.max !== body.data.maxUsername) return response.status(400).json({ error: 'Укажите один контакт MAX.' })
  const telegramUsername = normalizeTelegramContact(body.data.telegram ?? body.data.telegramUsername)
  if (telegramUsername === null) return response.status(400).json({ error: 'Telegram: укажите @username или ссылку t.me с корректным именем пользователя.' })
  const maxUsername = normalizeMaxContact(body.data.max ?? body.data.maxUsername)
  if (maxUsername === null) return response.status(400).json({ error: 'MAX: укажите корректный username, ссылку max.ru или номер телефона.' })
  try {
    if (await findBlockedContact(body.data.phone, telegramUsername)) return response.status(403).json({ error: 'Приём заявок с этими контактами ограничен. Свяжитесь со студией другим способом.' })
    const parsedDate = new Date(`${body.data.date}T00:00:00Z`)
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== body.data.date) return response.status(400).json({ error: 'Некорректная дата' })
    if (!isBookingDateInRange(body.data.date)) return response.status(400).json({ error: 'Запись доступна не далее чем на один месяц вперёд' })
    const siteId = tenantContext.getStore()!
    const { name, phone, serviceIds, date, time, notes } = body.data
    const promoFirstVisit = body.data.promo_first_visit ?? body.data.promoFirstVisit ?? false
    const services = await prisma.service.findMany({ where: { id: { in: [...new Set(serviceIds)] }, enabled: true } })
    if (services.length !== new Set(serviceIds).size || services.filter((service) => !service.isAddon).length !== 1) return response.status(400).json({ error: 'Некорректный набор услуг' })
    const durationMinutes = services.reduce((sum, service) => sum + service.durationMinutes, 0)
    const baseTotalPrice = services.reduce((sum, service) => sum + Number(service.price), 0)
    const slot = `${date}T${time}`
    // Serialize bookings for this site/date, then recheck availability inside the transaction.
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
    const startMin = Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
    const startAt = localDateTime(date, time)
    const endAt = new Date(startAt.getTime() + durationMinutes * 60_000)
    const dayStart = localDateTime(date, '00:00')
    const nextDay = new Date(dayStart.getTime() + 24 * 60 * 60_000)
    const normalizedPhone = normalizePhone(phone)
    if (!/^\+[1-9]\d{7,14}$/.test(normalizedPhone)) return response.status(400).json({ error: 'Укажите корректный номер телефона.' })
    const canonicalPhoneDigits = normalizedPhone.replace(/\D/g, '')
    const normalizedUsername = telegramUsername
    const normalizedMax = maxUsername
    const identityKey = `${normalizedPhone}:${normalizeTelegramUsername(normalizedUsername)}:${normalizedMax.toLowerCase()}`
    const lead = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${siteId}), hashtext(${date}))::text AS lock_result`
      const [hours, site, existing, blocks] = await Promise.all([
        tx.workingHour.findFirst({ where: { weekday, enabled: true } }),
        tx.site.findUniqueOrThrow({ where: { id: siteId } }),
        tx.lead.findMany({ where: { appointmentSlot: { startsWith: `${date}T` }, bookingStatus: { in: ['PENDING', 'CONFIRMED'] }, status: { not: 'REJECTED' } }, select: { appointmentSlot: true, durationMinutes: true } }),
        tx.blockedSlot.findMany({ where: { startsAt: { lt: nextDay }, endsAt: { gt: dayStart } } }),
      ])
      const openMin = hours ? Number(hours.openTime.slice(0, 2)) * 60 + Number(hours.openTime.slice(3)) : 0
      const closeMin = hours ? Number(hours.closeTime.slice(0, 2)) * 60 + Number(hours.closeTime.slice(3)) : 0
      const slotStep = Math.max(5, Number((site.nicheSettings as { slotStepMinutes?: number }).slotStepMinutes) || 30)
      const blocked = blocks.some((block) => startAt < block.endsAt && endAt > block.startsAt)
      const occupied = existing.some((booking) => {
        if (!booking.appointmentSlot) return false
        const bookedStart = localDateTime(date, booking.appointmentSlot.slice(11, 16))
        return startAt < new Date(bookedStart.getTime() + (booking.durationMinutes ?? 60) * 60_000) && endAt > bookedStart
      })
      if (!hours || startMin < openMin || startMin + durationMinutes > closeMin || (startMin - openMin) % slotStep !== 0 || startAt <= new Date() || blocked || occupied) return null
      const identityLocks = [normalizedPhone, normalizedUsername, normalizedMax].filter(Boolean).map((value) => `contact:${value.toLowerCase()}`).sort()
      for (const identityLock of identityLocks) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${siteId}), hashtext(${identityLock}))::text AS lock_result`
      }
      const usernameKey = normalizeTelegramUsername(normalizedUsername)
      const maxNameKey = normalizedMax.startsWith('@') ? normalizedMax.slice(1) : ''
      const maxPhoneDigits = normalizedMax.startsWith('+') ? normalizedMax.replace(/\D/g, '') : ''
      const priorRequests = await tx.$queryRaw<Array<{ exists: boolean }>>`
        SELECT EXISTS (
          SELECT 1 FROM "Client"
          WHERE "siteId" = ${siteId}
            AND (
              CASE
                WHEN length(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g')) = 10 THEN '7' || regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g')
                WHEN length(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g')) = 11 AND left(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g'), 1) = '8' THEN '7' || substr(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g'), 2)
                ELSE regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g')
              END = ${canonicalPhoneDigits}
              OR (${usernameKey} <> '' AND lower(regexp_replace(COALESCE("telegramUsername", ''), '^@+', '', 'g')) = ${usernameKey})
              OR (${maxNameKey} <> '' AND lower(regexp_replace(COALESCE("maxUsername", ''), '^@+', '', 'g')) = lower(${maxNameKey}))
              OR (${maxPhoneDigits} <> '' AND regexp_replace(COALESCE("maxUsername", ''), '[^0-9]', '', 'g') = ${maxPhoneDigits})
            )
          UNION ALL
          SELECT 1 FROM "Lead"
          WHERE "siteId" = ${siteId}
            AND (
              CASE
                WHEN length(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g')) = 10 THEN '7' || regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g')
                WHEN length(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g')) = 11 AND left(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g'), 1) = '8' THEN '7' || substr(regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g'), 2)
                ELSE regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g')
              END = ${canonicalPhoneDigits}
              OR (${usernameKey} <> '' AND lower(regexp_replace(COALESCE("telegramUsername", ''), '^@+', '', 'g')) = ${usernameKey})
              OR (${maxNameKey} <> '' AND lower(regexp_replace(COALESCE("maxUsername", ''), '^@+', '', 'g')) = lower(${maxNameKey}))
              OR (${maxPhoneDigits} <> '' AND regexp_replace(COALESCE("maxUsername", ''), '[^0-9]', '', 'g') = ${maxPhoneDigits})
            )
        ) AS "exists"
      `
      const promotion = calculateFirstVisitPrice(baseTotalPrice, promoFirstVisit, priorRequests[0]?.exists ?? false)
      const matches = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Client"
        WHERE "siteId" = ${siteId}
          AND CASE
            WHEN length(regexp_replace("phone", '[^0-9]', '', 'g')) = 10 THEN '7' || regexp_replace("phone", '[^0-9]', '', 'g')
            WHEN length(regexp_replace("phone", '[^0-9]', '', 'g')) = 11 AND left(regexp_replace("phone", '[^0-9]', '', 'g'), 1) = '8' THEN '7' || substr(regexp_replace("phone", '[^0-9]', '', 'g'), 2)
            ELSE regexp_replace("phone", '[^0-9]', '', 'g')
          END = ${canonicalPhoneDigits}
          AND lower(regexp_replace(COALESCE("telegramUsername", ''), '^@+', '', 'g')) = ${usernameKey}
          AND (
            lower(regexp_replace(COALESCE("maxUsername", ''), '^@+', '', 'g')) = lower(${maxNameKey})
            OR (${maxPhoneDigits} <> '' AND regexp_replace(COALESCE("maxUsername", ''), '[^0-9]', '', 'g') = ${maxPhoneDigits})
          )
        ORDER BY "createdAt" ASC, "id" ASC
      `
      const matchedClients = matches.length
        ? await tx.client.findMany({ where: { id: { in: matches.map(({ id }) => id) } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
        : []
      const primary = matchedClients[0]
      let client
      if (primary) {
        const duplicates = matchedClients.slice(1)
        if (duplicates.length) {
          const duplicateIds = duplicates.map(({ id }) => id)
          const notes = [...new Set(matchedClients.map(({ notes }) => notes.trim()).filter(Boolean))].join('\n\n')
          const totalSpent = matchedClients.reduce((sum, item) => sum + Number(item.totalSpent), 0).toFixed(2)
          const lastVisitDate = matchedClients.map(({ lastVisitDate }) => lastVisitDate).filter((value): value is Date => value !== null).sort((a, b) => b.getTime() - a.getTime())[0] ?? null
          await tx.lead.updateMany({ where: { clientId: { in: duplicateIds } }, data: { clientId: primary.id } })
          client = await tx.client.update({ where: { id: primary.id }, data: { name, phone: normalizedPhone, telegramUsername: normalizedUsername || null, maxUsername: normalizedMax || null, notes, totalSpent, lastVisitDate, telegramChatId: primary.telegramChatId ?? duplicates.find(({ telegramChatId }) => telegramChatId)?.telegramChatId ?? null } })
          await tx.client.deleteMany({ where: { id: { in: duplicateIds } } })
        } else {
          client = await tx.client.update({ where: { id: primary.id }, data: { name, phone: normalizedPhone, telegramUsername: normalizedUsername || null, maxUsername: normalizedMax || null } })
        }
      } else {
        client = await tx.client.create({ data: { siteId, identityKey, name, phone: normalizedPhone, telegramUsername: normalizedUsername || null, maxUsername: normalizedMax || null } })
      }
      return tx.lead.create({ data: { name, phone: normalizedPhone, telegramUsername: normalizedUsername || null, maxUsername: normalizedMax || null, service: services.map((service) => service.title).join(', '), message: notes, appointmentSlot: slot, templateId: site.templateName === 'beauty-minimal' ? 'manicure' : site.templateName, siteId, clientId: client.id, serviceIds, durationMinutes, totalPrice: promotion.totalPrice, promoFirstVisit, discountPercent: promotion.discountPercent, discountReason: promotion.discountReason, bookingStatus: 'PENDING', status: 'NEW' } })
    })
    if (!lead) return response.status(409).json({ error: 'Это время уже занято или недоступно. Выберите другое.' })
    void notifyBooking(lead.id).catch((error) => console.error('Could not notify site owner', error))
    const { getTelegramBotUsername } = await import('./telegram.js')
    const username = getTelegramBotUsername()
    response.status(201).json({ booking: lead, totalPrice: Number(lead.totalPrice), discountPercent: lead.discountPercent, durationMinutes, telegramReminderUrl: username ? `https://t.me/${username}?start=book_${lead.id}` : null })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return response.status(409).json({ error: 'Это время только что заняли. Выберите другой слот.' })
    next(error)
  }
})

app.get('/api/admin/clients', requireAdmin, async (request, response, next) => {
  const query = z.string().trim().max(100).optional().safeParse(request.query.q)
  if (!query.success) return response.status(400).json({ error: 'Слишком длинный поисковый запрос' })
  try {
    const q = query.data
    const clients = await prisma.client.findMany({
      include: { leads: { orderBy: [{ appointmentSlot: 'desc' }, { createdAt: 'desc' }] } },
      orderBy: [{ lastVisitDate: 'desc' }, { updatedAt: 'desc' }],
    })
    const grouped = groupClientsByIdentity(clients)
    response.json(q ? grouped.filter((client) => [client.name, client.phone, client.telegramUsername, client.maxUsername, ...client.phoneAliases.map((alias) => alias.name), ...client.usernameAliases.map((alias) => alias.name), ...client.maxAliases.map((alias) => alias.name)].some((value) => value?.toLocaleLowerCase('ru-RU').includes(q.toLocaleLowerCase('ru-RU')))) : grouped)
  } catch (error) { next(error) }
})

app.post('/api/admin/clients', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = z.object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().trim().min(7).max(32),
    telegramUsername: z.string().trim().max(512).optional().default(''),
    maxUsername: z.string().trim().max(512).optional().default(''),
    notes: z.string().max(5000).optional().default(''),
  }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Укажите имя и телефон клиента, проверьте остальные поля' })

  const normalizedPhone = normalizePhone(body.data.phone)
  if (!/^\+[1-9]\d{6,14}$/.test(normalizedPhone)) return response.status(400).json({ error: 'Укажите корректный номер телефона' })
  const telegramUsername = normalizeTelegramContact(body.data.telegramUsername)
  if (telegramUsername === null) return response.status(400).json({ error: 'Укажите корректный username Telegram или ссылку t.me' })
  const maxUsername = normalizeMaxContact(body.data.maxUsername)
  if (maxUsername === null) return response.status(400).json({ error: 'Укажите корректный username MAX, ссылку max.ru или номер телефона' })

  try {
    const siteId = tenantContext.getStore()!
    const contacts = [
      { phone: normalizedPhone },
      ...(telegramUsername ? [{ telegramUsername }] : []),
      ...(maxUsername ? [{ maxUsername }] : []),
    ]
    const identityLocks = [normalizedPhone, telegramUsername, maxUsername]
      .filter(Boolean)
      .map((contact) => `contact:${contact.toLowerCase()}`)
      .sort()
    const client = await prisma.$transaction(async (tx) => {
      for (const identityLock of identityLocks) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${siteId}), hashtext(${identityLock}))::text AS lock_result`
      }
      const [existingClient, existingLead] = await Promise.all([
        tx.client.findFirst({ where: { siteId, OR: contacts }, select: { id: true } }),
        tx.lead.findFirst({ where: { siteId, OR: contacts }, select: { id: true } }),
      ])
      if (existingClient || existingLead) return null

      return tx.client.create({
        data: {
          siteId,
          identityKey: `${normalizedPhone}:${normalizeTelegramUsername(telegramUsername)}:${normalizeMaxContact(maxUsername)}`,
          name: body.data.name,
          phone: normalizedPhone,
          telegramUsername: telegramUsername || null,
          maxUsername: maxUsername || null,
          notes: body.data.notes,
        },
      })
    })
    if (!client) return response.status(409).json({ error: 'Клиент с таким контактом уже есть в CRM или в заявках' })
    response.status(201).json(client)
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return response.status(409).json({ error: 'Клиент с таким контактом уже есть в CRM' })
    }
    next(error)
  }
})

app.get('/api/admin/reviews', requireAdmin, async (request, response, next) => {
  const status = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'ALL']).safeParse(request.query.status ?? 'ALL')
  if (!status.success) return response.status(400).json({ error: 'Неизвестный статус отзыва' })
  try {
    const where = status.data === 'ALL' ? {} : { status: status.data }
    const [items, total, pendingCount] = await Promise.all([
      prisma.review.findMany({ where, orderBy: { createdAt: 'desc' } }),
      prisma.review.count({ where }),
      prisma.review.count({ where: { status: 'PENDING' } }),
    ])
    response.json({ items, total, pendingCount })
  } catch (error) { next(error) }
})

app.patch('/api/admin/reviews/:id/status', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = z.object({ status: z.enum(['APPROVED', 'REJECTED']) }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Выберите статус модерации' })
  try {
    const updated = await prisma.review.updateMany({
      where: { id: String(request.params.id) },
      data: { status: body.data.status, isPublished: body.data.status === 'APPROVED', moderatedAt: new Date() },
    })
    if (!updated.count) return response.status(404).json({ error: 'Отзыв не найден' })
    response.json(await prisma.review.findFirstOrThrow({ where: { id: String(request.params.id) } }))
  } catch (error) { next(error) }
})

app.delete('/api/admin/reviews/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  try {
    const deleted = await prisma.review.deleteMany({ where: { id: String(request.params.id) } })
    if (!deleted.count) return response.status(404).json({ error: 'Отзыв не найден' })
    response.status(204).end()
  } catch (error) { next(error) }
})

const bookableServiceSchema = z.object({ title: z.string().trim().min(2).max(100), description: z.string().max(1000).optional(), price: z.number().min(0).max(1_000_000), durationMinutes: z.number().int().min(5).max(600), isAddon: z.boolean(), enabled: z.boolean().optional(), sortOrder: z.number().int().min(0).max(10_000).optional() }).strict()
app.get('/api/admin/services', requireAdmin, async (_request, response, next) => { try { response.json(await prisma.service.findMany({ orderBy: [{ isAddon: 'asc' }, { sortOrder: 'asc' }] })) } catch (error) { next(error) } })
app.post('/api/admin/services', requireAdmin, requireSameOrigin, async (request, response, next) => { const body = bookableServiceSchema.safeParse(request.body); if (!body.success) return response.status(400).json({ error: 'Проверьте данные услуги' }); try { response.status(201).json(await prisma.service.create({ data: { ...body.data, siteId: tenantContext.getStore()! } })) } catch (error) { next(error) } })
app.patch('/api/admin/services/:id', requireAdmin, requireSameOrigin, async (request, response, next) => { const body = bookableServiceSchema.partial().safeParse(request.body); if (!body.success) return response.status(400).json({ error: 'Проверьте данные услуги' }); try { const result = await prisma.service.updateMany({ where: { id: String(request.params.id) }, data: body.data }); if (!result.count) return response.status(404).json({ error: 'Услуга не найдена' }); response.json(await prisma.service.findFirst({ where: { id: String(request.params.id) } })) } catch (error) { next(error) } })
app.delete('/api/admin/services/:id', requireAdmin, requireSameOrigin, async (request, response, next) => { try { const result = await prisma.service.deleteMany({ where: { id: String(request.params.id) } }); if (!result.count) return response.status(404).json({ error: 'Услуга не найдена' }); response.status(204).end() } catch (error) { next(error) } })
app.patch('/api/admin/clients/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = z.object({ notes: z.string().max(5000), clientIds: z.array(z.string()).min(1).max(100).optional() }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте заметки клиента' })
  try {
    const ids = [...new Set(body.data.clientIds ?? [String(request.params.id)])]
    if (!ids.includes(String(request.params.id))) ids.push(String(request.params.id))
    const result = await prisma.client.updateMany({ where: { siteId: tenantContext.getStore()!, id: { in: ids } }, data: { notes: body.data.notes } })
    if (!result.count) return response.status(404).json({ error: 'Клиент не найден' })
    response.json(await prisma.client.findFirst({ where: { id: String(request.params.id) }, include: { leads: { orderBy: { createdAt: 'desc' } } } }))
  } catch (error) { next(error) }
})

app.get('/api/admin/site', requireAdmin, async (_request, response, next) => {
  try {
    const site = await prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! } })
    response.json({
      templateName: site.templateName,
      themeConfig: site.themeConfig,
      nicheSettings: site.nicheSettings,
      telegramAdminChatId: site.telegramAdminChatId,
      telegramBotToken: site.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN ? 'configured' : null,
      maxAdminUserId: site.maxAdminUserId,
      maxBotToken: site.maxBotToken || process.env.MAX_BOT_TOKEN ? 'configured' : null,
      maxBotUsername: site.maxBotUsername || process.env.MAX_BOT_USERNAME?.replace(/^@/, '') || null,
    })
  } catch (error) { next(error) }
})
app.patch('/api/admin/site', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = z.object({ templateName: z.enum(['manicure', 'brows']).optional(), themeConfig: z.record(z.string(), z.unknown()).optional(), telegramBotToken: z.string().trim().max(200).optional(), maxBotToken: z.string().trim().max(500).optional(), nicheSettings: z.object({ specialistTitle: z.string().max(100).optional(), retentionDays: z.number().int().min(1).max(365).optional(), slotStepMinutes: z.number().int().min(5).max(120).optional(), currency: z.string().max(12).optional(), addressInfo: z.string().trim().max(2000).optional() }).optional() }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте настройки сайта' })
  try {
    const siteId = tenantContext.getStore()!
    const current = await prisma.site.findUniqueOrThrow({ where: { id: siteId }, select: { templateName: true } })
    if (body.data.templateName && body.data.templateName !== current.templateName) return response.status(409).json({ error: 'Шаблон выбирается при первом запуске инстанса.' })
    const settings = body.data.nicheSettings
    const maxBot = body.data.maxBotToken ? await validateMaxBotToken(body.data.maxBotToken) : null
    const telegramBotUsername = body.data.telegramBotToken ? await validateTelegramBotToken(body.data.telegramBotToken) : undefined
    if (body.data.maxBotToken) await registerMaxWebhook(body.data.maxBotToken)
    const site = await prisma.$transaction(async (transaction) => {
      const updated = await transaction.site.update({ where: { id: siteId }, data: { ...body.data, ...(body.data.telegramBotToken !== undefined ? { telegramBotToken: body.data.telegramBotToken || null, telegramLinkToken: null, telegramLinkExpiresAt: null } : {}), ...(body.data.maxBotToken !== undefined ? { maxBotToken: body.data.maxBotToken || null, maxBotUsername: maxBot?.username ?? null, maxAdminUserId: null, maxLinkToken: null, maxLinkExpiresAt: null } : {}), themeConfig: body.data.themeConfig as any, ...(settings?.retentionDays !== undefined ? { retentionDays: settings.retentionDays } : {}), ...(settings?.slotStepMinutes !== undefined ? { slotStepMinutes: settings.slotStepMinutes } : {}), ...(settings?.addressInfo !== undefined ? { addressInfo: settings.addressInfo } : {}) } })
      if (settings?.addressInfo !== undefined) {
        const page = await transaction.landingPage.findUnique({ where: { siteId }, select: { settings: true } })
        if (page) await transaction.landingPage.update({ where: { siteId }, data: { settings: { ...(page.settings as Record<string, unknown>), city: settings.addressInfo } } })
      }
      return updated
    })
    if (body.data.telegramBotToken !== undefined) await import('./telegram.js').then(({ restartBot }) => restartBot(body.data.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN || '', telegramBotUsername, siteId))
    response.json({
      templateName: site.templateName,
      themeConfig: site.themeConfig,
      nicheSettings: site.nicheSettings,
      telegramAdminChatId: site.telegramAdminChatId,
      telegramBotToken: site.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN ? 'configured' : null,
      maxAdminUserId: site.maxAdminUserId,
      maxBotToken: site.maxBotToken || process.env.MAX_BOT_TOKEN ? 'configured' : null,
      maxBotUsername: site.maxBotUsername || process.env.MAX_BOT_USERNAME?.replace(/^@/, '') || null,
    })
  } catch (error) { next(error) }
})
app.post('/api/admin/site/notifications/telegram/link', requireAdmin, requireSameOrigin, async (_request, response, next) => {
  try {
    const siteId = tenantContext.getStore()!
    const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId }, select: { telegramAdminChatId: true, telegramBotToken: true } })
    if (site.telegramAdminChatId) return response.status(409).json({ error: 'Сначала отключите текущий Telegram-чат.' })
    const botToken = site.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN
    if (!botToken) return response.status(409).json({ error: 'Сначала сохраните токен Telegram-бота в настройках сайта.' })
    const username = await validateTelegramBotToken(botToken)

    const { token: telegramLinkToken, expiresAt: telegramLinkExpiresAt } = createTelegramAdminLink()
    await prisma.site.update({ where: { id: siteId }, data: { telegramLinkToken, telegramLinkExpiresAt } })
    response.json({ connectionUrl: `https://t.me/${username}?start=admin_${telegramLinkToken}`, expiresAt: telegramLinkExpiresAt })
  } catch (error) { next(error) }
})
app.post('/api/admin/site/notifications/max/link', requireAdmin, requireSameOrigin, async (_request, response, next) => {
  try {
    const siteId = tenantContext.getStore()!
    const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId }, select: { maxBotToken: true, maxBotUsername: true } })
    const token = site.maxBotToken || process.env.MAX_BOT_TOKEN
    if (!token) return response.status(409).json({ error: 'Сначала сохраните токен MAX в настройках сайта.' })
    const bot = await validateMaxBotToken(token)
    const username = site.maxBotUsername || process.env.MAX_BOT_USERNAME?.replace(/^@/, '') || bot.username
    if (!/^[A-Za-z0-9_]{5,64}$/.test(username)) return response.status(409).json({ error: 'Username MAX-бота настроен некорректно. Проверьте конфигурацию бота.' })

    const linkToken = randomBytes(24).toString('hex')
    const expiresAt = new Date(Date.now() + 15 * 60_000)
    await prisma.site.update({ where: { id: siteId }, data: { maxLinkToken: linkToken, maxLinkExpiresAt: expiresAt } })
    response.json({ connectionUrl: getMaxConnectionUrl(username, linkToken), expiresAt })
  } catch (error) { next(error) }
})
app.delete('/api/admin/site/notifications/:channel', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const channel = z.enum(['telegram', 'max']).safeParse(request.params.channel)
  if (!channel.success) return response.status(400).json({ error: 'Неизвестный канал уведомлений' })
  try {
    const data = channel.data === 'telegram'
      ? { telegramAdminChatId: null, telegramLinkToken: null, telegramLinkExpiresAt: null }
      : { maxAdminUserId: null, maxLinkToken: null, maxLinkExpiresAt: null }
    await prisma.site.update({ where: { id: tenantContext.getStore()! }, data })
    response.status(204).end()
  } catch (error) { next(error) }
})
app.post('/api/admin/tenants', requireAdmin, requireSameOrigin, (_request, response) => response.status(410).json({ error: 'Для нового клиента разверните отдельный инстанс через scripts/deploy-instance.sh.' }))
app.get('/api/admin/working-hours', requireAdmin, async (_request, response, next) => {
  try { response.json(await prisma.workingHour.findMany({ orderBy: { weekday: 'asc' } })) } catch (error) { next(error) }
})
app.get('/api/admin/blocked-slots', requireAdmin, async (_request, response, next) => {
  try { response.json(await prisma.blockedSlot.findMany({ where: { endsAt: { gt: new Date() } }, orderBy: { startsAt: 'asc' } })) } catch (error) { next(error) }
})
app.put('/api/admin/working-hours', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = z.array(z.object({ weekday: z.number().int().min(0).max(6), openTime: z.string().regex(/^\d{2}:\d{2}$/), closeTime: z.string().regex(/^\d{2}:\d{2}$/), enabled: z.boolean() })).max(7).safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте часы работы' })
  try {
    const rows = await prisma.$transaction(body.data.map((item) => prisma.workingHour.upsert({ where: { siteId_weekday: { siteId: tenantContext.getStore()!, weekday: item.weekday } }, create: { ...item, siteId: tenantContext.getStore()! }, update: { openTime: item.openTime, closeTime: item.closeTime, enabled: item.enabled } })))
    response.json(rows)
  } catch (error) { next(error) }
})
app.post('/api/admin/blocked-slots', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = z.object({ startsAt: z.string().datetime(), endsAt: z.string().datetime(), reason: z.string().max(200).optional() }).strict().safeParse(request.body)
  if (!body.success || new Date(body.data.endsAt) <= new Date(body.data.startsAt)) return response.status(400).json({ error: 'Проверьте интервал блокировки' })
  try { response.status(201).json(await prisma.blockedSlot.create({ data: { ...body.data, siteId: tenantContext.getStore()!, startsAt: new Date(body.data.startsAt), endsAt: new Date(body.data.endsAt) } })) } catch (error) { next(error) }
})
app.delete('/api/admin/blocked-slots/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  try { const result = await prisma.blockedSlot.deleteMany({ where: { id: String(request.params.id) } }); if (!result.count) return response.status(404).json({ error: 'Блокировка не найдена' }); response.status(204).end() } catch (error) { next(error) }
})

app.get('/api/setup/status', publicReadLimiter, async (_request, response, next) => {
  try { const site = await prisma.site.findUnique({ where: { id: tenantContext.getStore()! }, select: { isInitialized: true, templateName: true } }); response.json({ setupRequired: !site?.isInitialized, templateType: site?.templateName ?? null }) }
  catch (error) { next(error) }
})

app.post('/api/setup/telegram-link', setupTelegramLinkLimiter, requireSameOrigin, async (request, response, next) => {
  if (!requireSetupToken(request, response)) return
  const body = z.object({ telegramBotToken: z.string().trim().max(200).optional().default('') }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте токен Telegram-бота.' })
  try {
    const siteId = tenantContext.getStore()!
    const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId }, select: { isInitialized: true, telegramAdminChatId: true, telegramBotToken: true } })
    if (site.isInitialized) return response.status(409).json({ error: 'Первоначальная настройка уже выполнена.' })
    if (site.telegramAdminChatId) return response.status(409).json({ error: 'Telegram администратора уже подключён.' })
    const botToken = body.data.telegramBotToken || site.telegramBotToken
    if (!botToken) return response.status(400).json({ error: 'Введите токен Telegram-бота от @BotFather.' })
    const username = await validateTelegramBotToken(botToken)
    const { token: telegramLinkToken, expiresAt: telegramLinkExpiresAt } = createTelegramAdminLink()
    await prisma.site.update({
      where: { id: siteId },
      data: { telegramBotToken: botToken, telegramLinkToken, telegramLinkExpiresAt },
    })
    await import('./telegram.js').then(({ restartBot }) => restartBot(botToken, username, siteId))
    response.set('Cache-Control', 'no-store').json({
      connectionUrl: `https://t.me/${username}?start=admin_${telegramLinkToken}`,
      expiresAt: telegramLinkExpiresAt,
    })
  } catch (error) { next(error) }
})

app.post('/api/setup/telegram-status', requireSameOrigin, async (request, response, next) => {
  if (!requireSetupToken(request, response)) return
  try {
    const site = await prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! }, select: { isInitialized: true, telegramAdminChatId: true, telegramBotToken: true } })
    if (site.isInitialized) return response.status(409).json({ error: 'Первоначальная настройка уже выполнена.' })
    response.set('Cache-Control', 'no-store').json({ connected: Boolean(site.telegramAdminChatId), botTokenConfigured: Boolean(site.telegramBotToken) })
  } catch (error) { next(error) }
})

app.post('/api/setup', setupLimiter, requireSameOrigin, async (request, response, next) => {
  try {
    const currentSite = await prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! }, select: { isInitialized: true, telegramAdminChatId: true, telegramBotToken: true } })
    if (currentSite.isInitialized) return response.status(409).json({ error: 'Первоначальная настройка уже выполнена. Войдите в панель администратора.' })
    if (!currentSite.telegramAdminChatId) return response.status(409).json({ error: 'Сначала подключите Telegram администратора.' })
    if (!currentSite.telegramBotToken) return response.status(409).json({ error: 'Сначала подключите токен Telegram-бота.' })
  } catch (error) { return next(error) }

  if (!requireSetupToken(request, response)) return
  const body = z.object({
    templateId: z.enum(['manicure', 'brows']),
    username: z.string().trim().regex(/^[A-Za-z0-9_-]{3,64}$/),
    password: z.string().min(12).max(128).regex(/^[A-Za-z0-9_-]+$/),
    telegramBotToken: z.string().trim().max(200).optional().default(''),
    maxBotToken: z.string().trim().max(500).optional().default(''),
    studioName: z.string().trim().min(2).max(100),
    addressInfo: z.string().trim().max(2000).optional().default(''),
    retentionDays: z.number().int().min(1).max(365).default(21),
  }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте обязательные поля, токен Telegram, логин и пароль. Пароль: от 12 до 128 символов (латиница, цифры, _ или -).' })

  try {
    const maxBot = body.data.maxBotToken ? await validateMaxBotToken(body.data.maxBotToken) : null
    const telegramBotToken = body.data.telegramBotToken || (await prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! }, select: { telegramBotToken: true } })).telegramBotToken
    if (!telegramBotToken) return response.status(409).json({ error: 'Сначала подключите токен Telegram-бота.' })
    const telegramBotUsername = await validateTelegramBotToken(telegramBotToken)
    if (body.data.maxBotToken) await registerMaxWebhook(body.data.maxBotToken)
    const passwordHash = await bcrypt.hash(body.data.password, 12)
    const created = await prisma.$transaction(async (transaction) => {
      if (await transaction.adminAccount.count()) return false
      const currentSite = await transaction.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! } })
      if (currentSite.isInitialized) return false
      await transaction.adminAccount.create({ data: { id: `${currentSite.id}-primary`, username: body.data.username, passwordHash } })
      const settings = getDefaultLandingSettings(body.data.templateId)
      settings.brandName = body.data.studioName
      settings.city = body.data.addressInfo || settings.city
      const sections = getDefaultLandingSections(body.data.templateId)
      await transaction.site.update({ where: { id: tenantContext.getStore()! }, data: { templateName: body.data.templateId, telegramBotToken, maxBotToken: body.data.maxBotToken || null, maxBotUsername: maxBot?.username ?? null, studioName: body.data.studioName, addressInfo: body.data.addressInfo, retentionDays: body.data.retentionDays, slotStepMinutes: 30, isInitialized: true, nicheSettings: { specialistTitle: 'Мастер', retentionDays: body.data.retentionDays, slotStepMinutes: 30, currency: '₽', addressInfo: body.data.addressInfo } } })
      await transaction.landingPage.upsert({
        where: { siteId: tenantContext.getStore()! },
        create: { id: `${tenantContext.getStore()!}-main`, siteId: tenantContext.getStore()!, settings, sections },
        update: { settings, sections },
      })
      await transaction.service.deleteMany()
      await transaction.service.createMany({ data: body.data.templateId === 'brows' ? [
        { siteId: tenantContext.getStore()!, title: 'Наращивание ресниц', description: 'Индивидуальный подбор эффекта и длины.', price: 3500, durationMinutes: 150, sortOrder: 1 },
        { siteId: tenantContext.getStore()!, title: 'Ламинирование ресниц', description: 'Выразительный изгиб и уход.', price: 2500, durationMinutes: 75, sortOrder: 2 },
        { siteId: tenantContext.getStore()!, title: 'Оформление бровей', description: 'Форма и коррекция.', price: 1200, durationMinutes: 45, sortOrder: 3 },
        { siteId: tenantContext.getStore()!, title: 'Окрашивание бровей', price: 700, durationMinutes: 20, isAddon: true, sortOrder: 4 },
      ] : [
        { siteId: tenantContext.getStore()!, title: 'Маникюр без покрытия', description: 'Комбинированный маникюр и уход.', price: 1800, durationMinutes: 60, sortOrder: 1 },
        { siteId: tenantContext.getStore()!, title: 'Маникюр с покрытием', description: 'Маникюр, выравнивание и покрытие.', price: 2800, durationMinutes: 120, sortOrder: 2 },
        { siteId: tenantContext.getStore()!, title: 'Снятие', price: 300, durationMinutes: 20, isAddon: true, sortOrder: 3 },
        { siteId: tenantContext.getStore()!, title: 'Ремонт ногтя', price: 200, durationMinutes: 15, isAddon: true, sortOrder: 4 },
      ] })
      return true
    })
    if (!created) return response.status(409).json({ error: 'Первоначальная настройка уже выполнена. Обновите страницу.' })
    if (telegramBotToken) {
      const setupSiteId = tenantContext.getStore()!
      void import('./telegram.js')
        .then(({ restartBot }) => restartBot(telegramBotToken, telegramBotUsername, setupSiteId))
        .catch(() => console.error('Telegram bot failed to start after initial setup'))
    }
    response.status(201).json({ success: true })
  } catch (error) { next(error) }
})

app.get('/api/public/content', publicReadLimiter, async (_request, response, next) => {
  try {
    response.set('Cache-Control', 'no-store, max-age=0')
    const setupSite = await prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! }, select: { isInitialized: true } })
    if (!setupSite.isInitialized) return response.json({ setupRequired: true })
    const currentPage = await prisma.landingPage.findUnique({ where: { siteId: tenantContext.getStore()! } })
    const site = await prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! } })
    const storedTemplate = site.templateName || ((currentPage?.settings as Record<string, unknown> | undefined)?.templateId as string | undefined) || getConfiguredTemplate()
    const templateId = normalizeTemplateId(storedTemplate)
    const dataTemplateId = templateId
    const [projects, completedProjects, news, workTypes, manicureServices, reviews] = await Promise.all([
      prisma.project.findMany({ where: { templateId: dataTemplateId, isPublished: true, leadId: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], take: 12 }),
      prisma.project.findMany({ where: { templateId: dataTemplateId, isPublished: true, leadId: { not: null } }, orderBy: { createdAt: 'desc' }, take: 6 }),
      prisma.newsPost.findMany({ where: { templateId: dataTemplateId, isPublished: true }, orderBy: { publishedAt: 'desc' }, take: 8 }),
      prisma.workType.findMany({ where: { enabled: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      ['manicure', 'brows'].includes(dataTemplateId) ? prisma.service.findMany({ where: { enabled: true, isAddon: false }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }).then((services) => services.map((service) => ({ ...service, price: Number(service.price) }))) : Promise.resolve([]),
      prisma.review.findMany({ where: { status: 'APPROVED' }, orderBy: { createdAt: 'desc' }, take: 12 }),
    ])
    const storedPageTemplate = (currentPage?.settings as Record<string, unknown> | undefined)?.templateId
    const useSavedLanding = Boolean(currentPage && storedPageTemplate === templateId)
    const settings = useSavedLanding && currentPage ? { ...getDefaultLandingSettings(templateId), ...(currentPage.settings as Record<string, unknown>), templateId } : getDefaultLandingSettings(templateId)
    response.json({
      ...settings as Record<string, unknown>,
      settings,
      sections: useSavedLanding && currentPage && Array.isArray(currentPage.sections) && currentPage.sections.length ? currentPage.sections : getDefaultLandingSections(templateId),
      workTypes,
      manicureServices,
      reviews,
      telegramEnabled: Boolean(site.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN),
      maxEnabled: Boolean(site.maxBotToken || process.env.MAX_BOT_TOKEN),
      projects: projects.map((project) => ({ ...project, image_url: project.imageUrl })),
      completedProjects: completedProjects.map((project) => ({ ...project, image_url: project.imageUrl })),
      news: news.map((item) => ({ ...item, published_at: item.publishedAt.toISOString() })),
    })
  } catch (error) { next(error) }
})

const leadSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().regex(/^\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}$/),
  telegramUsername: z.string().trim().max(512).optional().default(''),
  maxUsername: z.string().trim().max(512).optional().default(''),
  service: z.string().trim().min(1).max(64),
  quantity: z.number().positive().max(100000).optional(),
  complexity: z.number().refine((value) => [0.9, 1, 1.25].includes(value)).default(1),
  message: z.string().trim().max(2000).optional().default(''),
  appointmentSlot: z.string().regex(/^\d{4}-\d{2}-\d{2}T(?:1[0-8]|10|11|12|13|14|15|16|17):(?:00|30)$/).optional(),
  consent: z.literal(true),
})

const appointmentTimes = Array.from({ length: 18 }, (_, index) => {
  const minutes = 10 * 60 + index * 30
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
})

function moscowDateTimeParts() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]))
}

function isFutureAppointmentSlot(slot: string) {
  const [date, time] = slot.split('T')
  const parsedDate = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date || !appointmentTimes.includes(time)) return false
  const now = moscowDateTimeParts()
  const today = `${now.year}-${now.month}-${now.day}`
  return date > today || (date === today && time > `${now.hour}:${now.minute}`)
}

async function findBlockedContact(phone: string, telegramUsername: string | null | undefined) {
  const identifiers = [
    { kind: 'phone', value: normalizePhone(phone) },
    ...(telegramUsername ? [{ kind: 'telegram', value: normalizeTelegramUsername(telegramUsername) }] : []),
  ]
  return prisma.blockedContact.findFirst({ where: { OR: identifiers } })
}

app.get('/api/public/manicure/availability', availabilityLimiter, async (request, response, next) => {
  try {
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).safeParse(request.query.date)
    if (!date.success) return response.status(400).json({ error: 'Укажите дату в формате ГГГГ-ММ-ДД' })
    const parsedDate = new Date(`${date.data}T00:00:00Z`)
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date.data) return response.status(400).json({ error: 'Укажите корректную дату' })
    if (await getActiveTemplateId() !== 'manicure') return response.status(404).json({ error: 'Запись недоступна' })
    const bookings = await prisma.lead.findMany({ where: { templateId: 'manicure', appointmentSlot: { startsWith: `${date.data}T` }, status: { not: 'REJECTED' } }, select: { appointmentSlot: true } })
    const now = moscowDateTimeParts()
    const today = `${now.year}-${now.month}-${now.day}`
    const times = date.data === today ? appointmentTimes.filter((time) => time > `${now.hour}:${now.minute}`) : appointmentTimes
    response.json({ date: date.data, times, booked: bookings.flatMap((booking) => booking.appointmentSlot?.slice(11) ?? []) })
  } catch (error) { next(error) }
})

app.post('/api/leads', leadLimiter, async (request, response, next) => {
  const parsed = leadSchema.safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Проверьте имя, телефон, контакты и описание заявки' })
  const telegramUsername = normalizeTelegramContact(parsed.data.telegramUsername)
  if (parsed.data.telegramUsername && !telegramUsername) return response.status(400).json({ error: 'Укажите корректный username Telegram: @username или ссылку t.me/username.' })
  const maxUsername = normalizeMaxContact(parsed.data.maxUsername)
  if (parsed.data.maxUsername && !maxUsername) return response.status(400).json({ error: 'Укажите корректный контакт MAX: @username, ссылку max.ru или телефон.' })
  try {
    if (await findBlockedContact(parsed.data.phone, telegramUsername)) return response.status(403).json({ error: 'Приём заявок с этими контактами ограничен. Свяжитесь со студией другим способом.' })
    const templateId = await getActiveTemplateId()
    let manicureServiceTitle: string | undefined
    if (templateId === 'manicure') {
      if (!parsed.data.appointmentSlot || !isFutureAppointmentSlot(parsed.data.appointmentSlot)) return response.status(400).json({ error: 'Выберите доступные дату и время записи' })
      const service = await prisma.manicureService.findFirst({ where: { id: parsed.data.service, enabled: true } })
      if (!service) return response.status(400).json({ error: 'Выберите доступную услугу' })
      manicureServiceTitle = service.title
      const booked = await prisma.lead.findFirst({ where: { templateId, appointmentSlot: parsed.data.appointmentSlot, status: { not: 'REJECTED' } }, select: { id: true } })
      if (booked) return response.status(409).json({ error: 'Это время уже подтверждено для другого клиента. Выберите другое.' })
    } else if (parsed.data.appointmentSlot) {
      return response.status(400).json({ error: 'Запись по времени доступна только в шаблоне маникюра' })
    }
    const quantity = parsed.data.quantity ?? null
    const workType = await prisma.workType.findFirst({ where: { id: parsed.data.service, enabled: true } })
    if (!workType && quantity !== null) return response.status(400).json({ error: 'Выбранный тип работ больше недоступен' })
    const estimate = quantity === null || !workType ? null : Math.round(quantity * workType.pricePerUnit * parsed.data.complexity)
    const { consent: _consent, service: _service, quantity: _quantity, complexity: _complexity, appointmentSlot, telegramUsername: _telegramUsername, maxUsername: _maxUsername, ...leadData } = parsed.data
    const lead = await prisma.lead.create({
      data: {
        ...leadData,
        telegramUsername,
        maxUsername,
        templateId,
        appointmentSlot,
        service: manicureServiceTitle ?? workType?.title ?? parsed.data.service,
        quantity,
        unit: quantity === null || !workType ? null : workType.unit,
        estimate,
      },
    })
    response.status(201).json({ id: lead.id, status: 'new' })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return response.status(409).json({ error: 'Это время уже подтверждено для другого клиента. Выберите другое.' })
    next(error)
  }
})

app.post('/api/admin/password-reset/request', passwordResetRequestLimiter, requireSameOrigin, async (request, response, next) => {
  response.set('Cache-Control', 'no-store')
  const body = z.object({ username: z.string().trim().regex(/^[A-Za-z0-9_-]{3,64}$/) }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Введите логин администратора.' })
  try {
    const siteId = tenantContext.getStore()!
    const account = await prisma.adminAccount.findFirst({ where: { siteId, username: body.data.username } })
    if (!account) return response.json({ success: true })
    const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId }, select: { telegramAdminChatId: true, telegramBotToken: true } })
    if (!site.telegramAdminChatId || !(site.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN) || !/^\d+$/.test(site.telegramAdminChatId)) return response.json({ success: true })

    const reset = createAdminPasswordReset()
    const tokenHash = hashAdminPasswordResetToken(reset.token)
    await prisma.adminAccount.update({
      where: { id: account.id },
      data: { passwordResetTokenHash: tokenHash, passwordResetExpiresAt: reset.expiresAt },
    })
    const resetBaseUrl = process.env.NODE_ENV === 'production'
      ? `https://${process.env.ADMIN_DOMAIN || siteDomain}`
      : request.get('origin') || `${request.protocol}://${request.get('host')}`
    const resetUrl = new URL('/', resetBaseUrl)
    resetUrl.hash = new URLSearchParams({ 'password-reset': reset.token }).toString()
    try {
      await sendTelegramAdminMessage(siteId, `🔐 Сброс пароля администратора\n\n👤 Логин: ${account.username}\n🔗 Новый пароль: ${resetUrl}\n\n⏳ Ссылка действует 15 минут и используется один раз. Если запрос отправили не вы, просто проигнорируйте сообщение.`)
    } catch (error) {
      await prisma.adminAccount.updateMany({
        where: { id: account.id, passwordResetTokenHash: tokenHash },
        data: { passwordResetTokenHash: null, passwordResetExpiresAt: null },
      })
      throw error
    }
    response.json({ success: true })
  } catch (error) { next(error) }
})

app.post('/api/admin/password-reset/complete', passwordResetCompleteLimiter, requireSameOrigin, async (request, response, next) => {
  response.set('Cache-Control', 'no-store')
  const body = z.object({
    token: z.string().regex(/^[a-f0-9]{64}$/),
    password: z.string().min(12).max(128).regex(/^[A-Za-z0-9_-]+$/),
    username: z.string().trim().regex(/^[A-Za-z0-9_-]{3,64}$/).optional(),
  }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте логин и пароль. Пароль: от 12 до 128 символов (латиница, цифры, _ или -).' })
  try {
    const siteId = tenantContext.getStore()!
    const now = new Date()
    const tokenHash = hashAdminPasswordResetToken(body.data.token)
    const account = await prisma.adminAccount.findFirst({
      where: { siteId, passwordResetTokenHash: tokenHash, passwordResetExpiresAt: { gt: now } },
      select: { id: true, username: true },
    })
    if (!account) return response.status(400).json({ error: 'Ссылка недействительна или истекла. Запросите новую.' })

    const username = body.data.username || account.username
    const passwordHash = await bcrypt.hash(body.data.password, 12)
    let updated
    try {
      updated = await prisma.adminAccount.updateMany({
        where: { id: account.id, passwordResetTokenHash: tokenHash, passwordResetExpiresAt: { gt: now } },
        data: {
          username,
          passwordHash,
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null,
          sessionVersion: { increment: 1 },
        },
      })
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
        return response.status(409).json({ error: 'Этот логин уже используется. Оставьте поле логина пустым или выберите другой.' })
      }
      throw error
    }
    if (!updated.count) return response.status(400).json({ error: 'Ссылка недействительна или истекла. Запросите новую.' })
    response.clearCookie('admin_session', { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true', path: '/' })
    response.json({ username })
  } catch (error) { next(error) }
})

app.post('/api/admin/login', adminLoginLimiter, requireSameOrigin, (request, response, next) => {
  const body = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200) }).safeParse(request.body)
  if (!body.success) return response.status(401).json({ error: 'Неверный логин или пароль' })
  void prisma.adminAccount.findFirst({ where: { siteId: tenantContext.getStore()!, username: body.data.username } }).then(async (account) => {
    const passwordMatches = await bcrypt.compare(body.data.password, account?.passwordHash ?? dummyAdminPasswordHash)
    if (!account || !passwordMatches) {
      return response.status(401).json({ error: 'Неверный логин или пароль' })
    }
    const token = jwt.sign({ sub: account.username, siteId: tenantContext.getStore(), ver: account.sessionVersion }, jwtSecret, { expiresIn: '12h' })
    response.cookie('admin_session', token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.COOKIE_SECURE === 'true',
      maxAge: 12 * 60 * 60 * 1000,
      path: '/',
    })
    response.json({ username: account.username })
  }).catch(next)
})

app.post('/api/admin/logout', requireAdmin, requireSameOrigin, async (request: AuthRequest, response, next) => {
  try {
    await prisma.adminAccount.updateMany({
      where: { siteId: tenantContext.getStore()!, username: request.admin },
      data: { sessionVersion: { increment: 1 } },
    })
    response.clearCookie('admin_session', { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true', path: '/' })
    response.status(204).end()
  } catch (error) { next(error) }
})

app.get('/api/admin/session', requireAdmin, (request: AuthRequest, response) => response.json({ username: request.admin }))

app.post('/api/admin/reset', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = z.object({ confirmation: z.literal('СБРОСИТЬ') }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Подтвердите сброс данных' })
  try {
    const templateId = await getActiveTemplateId()
    const settings = getDefaultLandingSettings(templateId)
    const sections = getDefaultLandingSections(templateId)
    await prisma.$transaction(async (transaction) => {
      await transaction.project.deleteMany()
      await transaction.lead.deleteMany()
      await transaction.newsPost.deleteMany()
      await transaction.workType.deleteMany()
      await transaction.manicureService.deleteMany()
      await transaction.landingPage.upsert({
        where: { siteId: tenantContext.getStore()! },
        create: { id: `${tenantContext.getStore()!}-main`, siteId: tenantContext.getStore()!, settings, sections },
        update: { settings, sections },
      })
    })
    if (existsSync(uploadDirectory)) {
      for (const entry of readdirSync(uploadDirectory, { withFileTypes: true })) {
        if (entry.isFile()) unlinkSync(path.join(uploadDirectory, entry.name))
      }
    }
    response.json({ settings, sections, projectImages: [], newsImages: [] })
  } catch (error) { next(error) }
})

app.get('/api/admin/landing', requireAdmin, async (_request, response, next) => {
  try {
    const site = await prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! }, select: { templateName: true, addressInfo: true, nicheSettings: true } })
    const page = await prisma.landingPage.findUnique({ where: { siteId: tenantContext.getStore()! } })
    const templateId = normalizeTemplateId(site.templateName)
    const storedPageTemplate = (page?.settings as Record<string, unknown> | undefined)?.templateId
    const useSavedLanding = Boolean(page && storedPageTemplate === templateId)
    const [projects, news] = await Promise.all([
      prisma.project.findMany({ where: { templateId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], select: { id: true, title: true, imageUrl: true } }),
      prisma.newsPost.findMany({ where: { templateId }, orderBy: { publishedAt: 'desc' }, select: { id: true, title: true, imageUrl: true } }),
    ])
    const savedSettings = useSavedLanding && page ? { ...getDefaultLandingSettings(templateId), ...(page.settings as Record<string, unknown>), templateId } : getDefaultLandingSettings(templateId)
    const nicheAddress = (site.nicheSettings as { addressInfo?: string } | null)?.addressInfo?.trim()
    const siteAddress = nicheAddress || site.addressInfo.trim()
    response.json({
      settings: { ...savedSettings, city: siteAddress || savedSettings.city },
      sections: useSavedLanding && page && Array.isArray(page.sections) && page.sections.length ? page.sections : getDefaultLandingSections(templateId),
      projectImages: projects,
      newsImages: news.map((item) => ({ ...item, imageUrl: item.imageUrl ?? '' })),
    })
  } catch (error) { next(error) }
})

app.put('/api/admin/landing', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = landingPageSchema.safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте настройки и блоки лендинга' })
  if ([...body.data.sections.map((item) => item.imageUrl), ...body.data.sections.flatMap((item) => item.items.map((entry) => entry.imageUrl ?? '')), ...body.data.projectImages.map((item) => item.imageUrl), ...body.data.newsImages.map((item) => item.imageUrl)].some((url) => !safeImageUrl(url))) {
    return response.status(400).json({ error: 'Изображения должны иметь HTTPS URL или путь /uploads/' })
  }
  try {
    const site = await prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! }, select: { templateName: true } })
    const activeTemplate = normalizeTemplateId(site.templateName)
    if (body.data.settings.templateId !== activeTemplate) return response.status(409).json({ error: 'Шаблон сайта задаётся при первом запуске и не может быть изменён.' })
    const page = await prisma.$transaction(async (transaction) => {
      const currentTemplate = activeTemplate
      if (currentTemplate === body.data.settings.templateId) {
        for (const project of body.data.projectImages) {
          await transaction.project.updateMany({ where: { id: project.id, templateId: currentTemplate }, data: { imageUrl: project.imageUrl } })
        }
        for (const news of body.data.newsImages) {
          await transaction.newsPost.updateMany({ where: { id: news.id, templateId: currentTemplate }, data: { imageUrl: news.imageUrl || null } })
        }
      }
      const savedPage = await transaction.landingPage.upsert({
        where: { siteId: tenantContext.getStore()! },
        create: { id: `${tenantContext.getStore()!}-main`, siteId: tenantContext.getStore()!, settings: body.data.settings, sections: body.data.sections },
        update: { settings: body.data.settings, sections: body.data.sections },
      })
      const site = await transaction.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! }, select: { nicheSettings: true } })
      const nicheSettings = (site.nicheSettings as Record<string, unknown> | null) ?? {}
      await transaction.site.update({ where: { id: tenantContext.getStore()! }, data: { addressInfo: body.data.settings.city, nicheSettings: { ...nicheSettings, addressInfo: body.data.settings.city } } })
      return savedPage
    })
    response.json({ settings: page.settings, sections: page.sections, updatedAt: page.updatedAt })
  } catch (error) { next(error) }
})

app.get('/api/admin/finance', requireAdmin, async (request, response, next) => {
  const parsed = z.object({
    month: z.coerce.number().int().min(1).max(12),
    year: z.coerce.number().int().min(2000).max(9999),
  }).strict().safeParse(request.query)
  if (!parsed.success) return response.status(400).json({ error: 'Укажите корректные месяц и год отчёта' })

  try {
    const { month, year } = parsed.data
    const monthStart = `${year}-${String(month).padStart(2, '0')}-01T00:00`
    const nextMonth = new Date(year, month, 1)
    const monthEnd = `${String(nextMonth.getFullYear()).padStart(4, '0')}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}-01T00:00`
    const templateId = await getActiveTemplateId()
    const [leads, services, expenses] = await Promise.all([
      prisma.lead.findMany({
        where: {
          templateId,
          appointmentSlot: { gte: monthStart, lt: monthEnd },
          bookingStatus: { not: 'CANCELLED' },
          OR: [{ status: 'COMPLETED' }, { bookingStatus: { in: ['CONFIRMED', 'COMPLETED'] } }],
        },
        select: { appointmentSlot: true, bookingStatus: true, estimate: true, service: true, serviceIds: true, status: true, totalPrice: true },
      }),
      prisma.service.findMany({ select: { id: true, title: true, price: true } }),
      prisma.expense.findMany({
        where: { date: { gte: new Date(Date.UTC(year, month - 1, 1)), lt: new Date(Date.UTC(year, month, 1)) } },
        select: { amount: true, category: true, date: true },
        orderBy: { date: 'asc' },
      }),
    ])
    response.json(buildFinanceReport(
      year,
      month,
      leads.map((lead) => ({ ...lead, totalPrice: lead.totalPrice?.toString() ?? null })),
      services.map((service) => ({ ...service, price: service.price.toString() })),
      expenses.map((expense) => ({ amount: expense.amount.toString(), category: expense.category, date: expense.date })),
    ))
  } catch (error) { next(error) }
})

const expenseCategories = ['Расходники', 'Аренда', 'Зарплата', 'Реклама', 'Прочее'] as const
const expenseSchema = z.object({
  amount: z.coerce.number().positive().max(9999999999),
  category: z.enum(expenseCategories),
  description: z.string().trim().max(500).optional().default(''),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const [year, month, day] = value.split('-').map(Number)
    const date = new Date(Date.UTC(year, month - 1, day))
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  }, 'Укажите корректную дату расхода'),
}).strict()

app.get('/api/admin/expenses', requireAdmin, async (request, response, next) => {
  const parsed = z.object({
    month: z.coerce.number().int().min(1).max(12),
    year: z.coerce.number().int().min(2000).max(9999),
  }).strict().safeParse(request.query)
  if (!parsed.success) return response.status(400).json({ error: 'Укажите корректные месяц и год отчёта' })

  try {
    const { month, year } = parsed.data
    const start = new Date(Date.UTC(year, month - 1, 1))
    const end = new Date(Date.UTC(year, month, 1))
    const expenses = await prisma.expense.findMany({
      where: { date: { gte: start, lt: end } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    })
    response.json(expenses.map((expense) => ({
      id: expense.id,
      amount: Number(expense.amount),
      category: expense.category,
      description: expense.description,
      date: expense.date.toISOString(),
      createdAt: expense.createdAt.toISOString(),
    })))
  } catch (error) { next(error) }
})

app.post('/api/admin/expenses', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const parsed = expenseSchema.safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Проверьте сумму, категорию и дату расхода' })

  try {
    const expense = await prisma.expense.create({
      data: {
        amount: parsed.data.amount,
        category: parsed.data.category,
        description: parsed.data.description,
        date: new Date(`${parsed.data.date}T12:00:00.000Z`),
      },
    })
    response.status(201).json({
      id: expense.id,
      amount: Number(expense.amount),
      category: expense.category,
      description: expense.description,
      date: expense.date.toISOString(),
      createdAt: expense.createdAt.toISOString(),
    })
  } catch (error) { next(error) }
})

app.delete('/api/admin/expenses/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  try {
    const id = Array.isArray(request.params.id) ? request.params.id[0] : request.params.id
    if (!id) return response.status(400).json({ error: 'Укажите расход для удаления' })
    const expense = await prisma.expense.deleteMany({ where: { id } })
    if (expense.count === 0) return response.status(404).json({ error: 'Расход не найден' })
    response.status(204).send()
  } catch (error) { next(error) }
})

app.get('/api/admin/blocked-contacts', requireAdmin, async (_request, response, next) => {
  try {
    response.json(await prisma.blockedContact.findMany({ orderBy: { createdAt: 'desc' } }))
  } catch (error) { next(error) }
})

app.post('/api/admin/blocked-contacts', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = z.object({ kind: z.enum(['phone', 'telegram']), value: z.string().trim().min(1).max(512) }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Укажите номер телефона или username Telegram.' })
  let value: string
  if (body.data.kind === 'phone') {
    value = normalizePhone(body.data.value)
    if (!/^\+[1-9]\d{7,14}$/.test(value)) return response.status(400).json({ error: 'Укажите корректный номер телефона.' })
  } else {
    const normalized = normalizeTelegramContact(body.data.value)
    if (!normalized) return response.status(400).json({ error: 'Укажите корректный username Telegram: @username или ссылку t.me/username.' })
    value = normalizeTelegramUsername(normalized)
  }
  try {
    const contact = await prisma.blockedContact.create({ data: { siteId: tenantContext.getStore()!, kind: body.data.kind, value } })
    response.status(201).json(contact)
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return response.status(409).json({ error: 'Этот контакт уже заблокирован.' })
    next(error)
  }
})

app.delete('/api/admin/blocked-contacts/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  try {
    const id = Array.isArray(request.params.id) ? request.params.id[0] : request.params.id
    if (!id) return response.status(400).json({ error: 'Укажите блокировку для удаления.' })
    const deleted = await prisma.blockedContact.deleteMany({ where: { id } })
    if (!deleted.count) return response.status(404).json({ error: 'Блокировка не найдена.' })
    response.status(204).send()
  } catch (error) { next(error) }
})

app.get('/api/admin/leads', requireAdmin, async (request, response, next) => {
  try {
    const page = Math.min(1_000_000, Math.max(1, Number(request.query.page) || 1))
    const pageSize = Math.min(50, Math.max(1, Number(request.query.pageSize) || 20))
    const templateId = await getActiveTemplateId()
    const status = leadStatuses.includes(String(request.query.status) as typeof leadStatuses[number]) ? String(request.query.status) as typeof leadStatuses[number] : undefined
    const search = String(request.query.q ?? '').trim().slice(0, 100)
    const where = {
      templateId,
      ...(status ? { status } : {}),
      ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' as const } }, { phone: { contains: search } }, { message: { contains: search, mode: 'insensitive' as const } }] } : {}),
    }
    const [items, total] = await Promise.all([
      prisma.lead.findMany({ where, include: { completedProject: true }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      prisma.lead.count({ where }),
    ])
    response.json({ items, total, page, pageSize })
  } catch (error) { next(error) }
})

app.post('/api/admin/leads', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = z.object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().trim().min(7).max(32),
    serviceIds: z.array(z.string().min(1)).min(1).max(20),
    appointmentSlot: z.string().regex(/^\d{4}-\d{2}-\d{2}T(?:0[9]|1[0-9]|20):(?:00|30)$/),
    totalPrice: z.number().min(0).max(1_000_000),
    discountPercent: z.number().int().min(0).max(100).default(0),
    status: z.enum(['NEW', 'IN_WORK']).default('IN_WORK'),
    message: z.string().trim().max(2000).default(''),
  }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте имя, телефон, услуги, дату и время записи' })
  const phone = normalizePhone(body.data.phone)
  if (!/^\+7\d{10}$/.test(phone)) return response.status(400).json({ error: 'Введите корректный номер телефона: +7 и 10 цифр' })
  const slotDate = body.data.appointmentSlot.slice(0, 10)
  const [year, month, day] = slotDate.split('-').map(Number)
  const verifiedDate = new Date(Date.UTC(year, month - 1, day))
  if (verifiedDate.getUTCFullYear() !== year || verifiedDate.getUTCMonth() !== month - 1 || verifiedDate.getUTCDate() !== day) return response.status(400).json({ error: 'Укажите корректную дату записи' })
  try {
    const [services, workingHour] = await Promise.all([
      prisma.service.findMany({ where: { id: { in: body.data.serviceIds }, enabled: true }, orderBy: { sortOrder: 'asc' } }),
      prisma.workingHour.findUnique({ where: { siteId_weekday: { siteId: tenantContext.getStore()!, weekday: verifiedDate.getUTCDay() } } }),
    ])
    if (services.length !== new Set(body.data.serviceIds).size) return response.status(400).json({ error: 'Одна из выбранных услуг недоступна. Обновите прайс.' })
    const durationMinutes = services.reduce((sum, service) => sum + service.durationMinutes, 0)
    const [hour, minute] = body.data.appointmentSlot.slice(11).split(':').map(Number)
    const startMinute = hour * 60 + minute
    const toMinute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
    if (!workingHour?.enabled || startMinute < toMinute(workingHour.openTime) || startMinute + durationMinutes > toMinute(workingHour.closeTime)) return response.status(400).json({ error: 'Запись выходит за пределы рабочего графика' })
    const siteId = tenantContext.getStore()!
    const normalizedPhone = phone
    const identityKey = `${normalizedPhone}::manual`
    const titles = services.map((service) => service.title)
    const templateId = await getActiveTemplateId()
    const lead = await prisma.$transaction(async (tx) => {
      const matchedClient = await tx.client.findFirst({ where: { phone: normalizedPhone } })
      const client = matchedClient
        ? await tx.client.update({ where: { id: matchedClient.id }, data: { name: body.data.name } })
        : await tx.client.upsert({
          where: { siteId_identityKey: { siteId, identityKey } },
          create: { siteId, identityKey, name: body.data.name, phone: normalizedPhone },
          update: { name: body.data.name, phone: normalizedPhone },
        })
      return tx.lead.create({ data: {
        siteId,
        templateId,
        name: body.data.name,
        phone: normalizedPhone,
        clientId: client.id,
        serviceIds: services.map((service) => service.id),
        service: titles.join(', '),
        durationMinutes,
        totalPrice: body.data.totalPrice,
        estimate: body.data.totalPrice,
        discountPercent: body.data.discountPercent,
        discountReason: body.data.discountPercent ? 'Скидка при создании записи' : null,
        appointmentSlot: body.data.appointmentSlot,
        message: body.data.message,
        status: body.data.status,
        bookingStatus: body.data.status === 'IN_WORK' ? 'CONFIRMED' : 'PENDING',
      } })
    })
    response.status(201).json(lead)
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return response.status(409).json({ error: 'Это время уже занято. Выберите другой слот.' })
    next(error)
  }
})

app.get('/api/admin/summary', requireAdmin, async (_request, response, next) => {
  try {
    const [groups, pendingReviews] = await Promise.all([
      prisma.lead.groupBy({ by: ['status'], where: { templateId: await getActiveTemplateId() }, _count: { _all: true } }),
      prisma.review.count({ where: { status: 'PENDING' } }),
    ])
    const counts = { total: 0, NEW: 0, IN_WORK: 0, REJECTED: 0, COMPLETED: 0 }
    for (const group of groups) {
      counts[group.status] = group._count._all
      counts.total += group._count._all
    }
    response.json({ ...counts, pendingReviews })
  } catch (error) { next(error) }
})

const workTypeSchema = z.object({
  title: z.string().trim().min(2).max(100),
  unit: z.string().trim().min(1).max(20),
  pricePerUnit: z.number().min(0).max(100000000),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  enabled: z.boolean().optional(),
}).strict()

const manicureServiceSchema = z.object({
  title: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional().default(''),
  price: z.number().min(0).max(1_000_000),
  durationMinutes: z.number().int().min(5).max(600).optional(),
  isAddon: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
  enabled: z.boolean().optional(),
}).strict()

app.get('/api/admin/manicure-services', requireAdmin, async (_request, response, next) => {
  try {
    if (!['manicure', 'brows'].includes(await getActiveTemplateId())) return response.status(404).json({ error: 'Услуги доступны только в beauty-шаблонах' })
    response.json(await prisma.service.findMany({ orderBy: [{ isAddon: 'asc' }, { sortOrder: 'asc' }] }))
  } catch (error) { next(error) }
})
app.post('/api/admin/manicure-services', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = manicureServiceSchema.safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте название и стоимость услуги' })
  try {
    if (!['manicure', 'brows'].includes(await getActiveTemplateId())) return response.status(404).json({ error: 'Услуги доступны только в beauty-шаблонах' })
    response.status(201).json(await prisma.service.create({ data: { ...body.data, siteId: tenantContext.getStore()!, durationMinutes: body.data.durationMinutes ?? 60, isAddon: body.data.isAddon ?? false } }))
  } catch (error) { next(error) }
})
app.patch('/api/admin/manicure-services/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = manicureServiceSchema.partial().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте поля услуги' })
  const id = String(request.params.id ?? '')
  try {
    if (!['manicure', 'brows'].includes(await getActiveTemplateId())) return response.status(404).json({ error: 'Услуги доступны только в beauty-шаблонах' })
    const updated = await prisma.service.updateMany({ where: { id }, data: body.data })
    if (!updated.count) return response.status(404).json({ error: 'Услуга не найдена' })
    response.json(await prisma.service.findFirstOrThrow({ where: { id } }))
  } catch (error) { next(error) }
})
app.delete('/api/admin/manicure-services/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const id = String(request.params.id ?? '')
  try {
    if (!['manicure', 'brows'].includes(await getActiveTemplateId())) return response.status(404).json({ error: 'Услуги доступны только в beauty-шаблонах' })
    const deleted = await prisma.service.deleteMany({ where: { id } })
    if (!deleted.count) return response.status(404).json({ error: 'Услуга не найдена' })
    response.status(204).end()
  } catch (error) { next(error) }
})

app.get('/api/admin/work-types', requireAdmin, async (_request, response, next) => {
  try { response.json(await prisma.workType.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] })) }
  catch (error) { next(error) }
})
app.post('/api/admin/work-types', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = workTypeSchema.safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте название, единицу и цену типа работ' })
  try { response.status(201).json(await prisma.workType.create({ data: body.data })) }
  catch (error) { next(error) }
})
app.patch('/api/admin/work-types/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = workTypeSchema.partial().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте поля типа работ' })
  const id = String(request.params.id ?? '')
  try { response.json(await prisma.workType.update({ where: { id }, data: body.data })) }
  catch (error) { next(error) }
})
app.delete('/api/admin/work-types/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const id = String(request.params.id ?? '')
  try { await prisma.workType.delete({ where: { id } }); response.status(204).end() }
  catch (error) { next(error) }
})

app.delete('/api/admin/leads/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const id = String(request.params.id ?? '')
  try {
    const templateId = await getActiveTemplateId()
    const result = await prisma.$transaction(async (transaction) => {
      const current = await transaction.lead.findFirst({ where: { id, templateId }, select: { status: true } })
      if (!current) return 'missing'
      const deleted = await transaction.lead.deleteMany({ where: { id, templateId, status: current.status } })
      return deleted.count ? 'deleted' : 'changed'
    })
    if (result === 'missing') return response.status(404).json({ error: 'Заявка не найдена' })
    if (result === 'changed') return response.status(409).json({ error: 'Статус заявки изменился. Обновите список и повторите действие.' })
    response.status(204).end()
  } catch (error) { next(error) }
})

const leadPriceSchema = z.object({
  totalPrice: z.number().min(0).max(99999999.99),
  priceChangeReason: z.string().trim().max(1000),
}).strict()

app.patch('/api/admin/leads/:id/price', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = leadPriceSchema.safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Укажите корректную итоговую стоимость и пояснение' })
  const id = String(request.params.id ?? '')
  try {
    const templateId = await getActiveTemplateId()
    const result = await prisma.$transaction(async (transaction) => {
      const current = await transaction.lead.findFirst({ where: { id, templateId } })
      if (!current) return null
      const currentPrice = Number(current.totalPrice ?? 0)
      if (currentPrice !== body.data.totalPrice && !body.data.priceChangeReason) return 'reason-required' as const
      const updated = await transaction.lead.update({
        where: { id },
        data: { totalPrice: body.data.totalPrice, priceChangeReason: body.data.priceChangeReason || null },
      })
      if (current.status === 'COMPLETED' && current.clientId && currentPrice !== body.data.totalPrice) {
        await transaction.client.updateMany({
          where: { id: current.clientId },
          data: { totalSpent: { increment: body.data.totalPrice - currentPrice } },
        })
      }
      return updated
    })
    if (!result) return response.status(404).json({ error: 'Заявка не найдена' })
    if (result === 'reason-required') return response.status(400).json({ error: 'Укажите, почему изменилась стоимость' })
    void notifyBooking(id, 'updated').catch((error) => console.error('Could not notify site owner about booking price update', error))
    response.json(result)
  } catch (error) { next(error) }
})

app.patch('/api/admin/leads/:id/status', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = z.object({ status: z.enum(leadStatuses), completedWork: completedWorkSchema.optional() }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Недопустимый статус' })
  if (body.data.status === 'COMPLETED' && !body.data.completedWork) {
    return response.status(400).json({ error: 'Для завершения добавьте фото, описание, место и срок работ' })
  }
  if (body.data.completedWork && !safeImageUrl(body.data.completedWork.imageUrl)) return response.status(400).json({ error: 'Фото должно иметь HTTPS URL или путь /uploads/' })
  const id = String(request.params.id ?? '')
  try {
    const templateId = await getActiveTemplateId()
    const lead = await prisma.$transaction(async (transaction) => {
      const current = await transaction.lead.findFirst({ where: { id, templateId } })
      if (!current) return { kind: 'missing' as const }
      if (!leadTransitions[current.status].includes(body.data.status)) return { kind: 'invalid' as const }
      const updated = await transaction.lead.updateMany({ where: { id, templateId, status: current.status }, data: { status: body.data.status, ...(body.data.status === 'IN_WORK' ? { bookingStatus: 'CONFIRMED' } : {}) } })
      if (!updated.count) return { kind: 'conflict' as const }
      if (body.data.status === 'COMPLETED' && body.data.completedWork) {
        const work = body.data.completedWork
        await transaction.project.upsert({
          where: { leadId: id },
          create: { ...work, templateId, category: current.service, area: current.quantity ? Math.round(current.quantity) : null, leadId: id, isPublished: true },
          update: { ...work, templateId, category: current.service, area: current.quantity ? Math.round(current.quantity) : null, isPublished: true },
        })
      }
      if (body.data.status === 'COMPLETED' && current.clientId) {
        await transaction.client.updateMany({ where: { id: current.clientId }, data: { totalSpent: { increment: current.totalPrice ?? 0 }, lastVisitDate: new Date(), lastRetentionNotifiedAt: null } })
        await transaction.lead.updateMany({ where: { id, siteId: tenantContext.getStore()! }, data: { bookingStatus: 'COMPLETED' } })
      }
      return { kind: 'updated' as const, lead: await transaction.lead.findFirstOrThrow({ where: { id, templateId } }) }
    })
    if (lead.kind === 'missing') return response.status(404).json({ error: 'Заявка не найдена' })
    if (lead.kind === 'invalid') return response.status(409).json({ error: 'Недопустимый переход статуса. Отклоненные и завершенные заявки закрыты.' })
    if (lead.kind === 'conflict') return response.status(409).json({ error: 'Статус заявки уже изменился. Обновите список.' })
    void notifyBooking(id, 'updated').catch((error) => console.error('Could not notify site owner about booking update', error))
    response.json(lead.lead)
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return response.status(409).json({ error: 'Это время уже подтверждено для другого клиента. Измените статус другой заявки или выберите другое время.' })
    next(error)
  }
})

app.patch('/api/admin/leads/:id/completed-work', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = completedWorkSchema.safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте фото, описание, место и срок работ' })
  if (!safeImageUrl(body.data.imageUrl)) return response.status(400).json({ error: 'Фото должно иметь HTTPS URL или путь /uploads/' })
  const id = String(request.params.id ?? '')
  try {
    const templateId = await getActiveTemplateId()
    const result = await prisma.$transaction(async (transaction) => {
      const lead = await transaction.lead.findFirst({ where: { id, templateId } })
      if (!lead) return { kind: 'missing' as const }
      if (lead.status !== 'COMPLETED') return { kind: 'not-completed' as const }
      const project = await transaction.project.upsert({
        where: { leadId: id },
        create: { ...body.data, templateId, category: lead.service, area: lead.quantity ? Math.round(lead.quantity) : null, leadId: id, isPublished: true },
        update: { ...body.data, templateId, category: lead.service, area: lead.quantity ? Math.round(lead.quantity) : null, isPublished: true },
      })
      return { kind: 'updated' as const, project }
    })
    if (result.kind === 'missing') return response.status(404).json({ error: 'Заявка не найдена' })
    if (result.kind === 'not-completed') return response.status(409).json({ error: 'Редактировать данные можно только у завершенной заявки' })
    response.json(result.project)
  } catch (error) { next(error) }
})

const projectSchema = z.object({
  title: z.string().trim().min(2).max(150), category: z.string().trim().min(2).max(100),
  location: z.string().trim().min(2).max(150), area: z.number().int().positive().nullable().optional(), price: z.number().min(0).max(1_000_000).nullable().optional(),
  imageUrl: z.string().trim().min(1).max(1000), description: z.string().max(2000).optional(), duration: z.string().max(100).nullable().optional(), sortOrder: z.number().int().min(0).max(10000).optional(),
  isPublished: z.boolean().optional(),
})
const newsSchema = z.object({
  title: z.string().trim().min(2).max(150), summary: z.string().trim().min(2).max(500),
  body: z.string().max(10000).optional(), imageUrl: z.string().max(1000).nullable().optional(),
  publishedAt: z.string().datetime().optional(), isPublished: z.boolean().optional(),
})

async function getActiveTemplateId() {
  const site = await prisma.site.findUniqueOrThrow({ where: { id: tenantContext.getStore()! }, select: { templateName: true } })
  if (site.templateName === 'brows') return 'brows'
  if (site.templateName === 'manicure') return 'manicure'
  return 'manicure'
}

function normalizeTemplateId(value: unknown): LandingTemplateId {
  return value === 'brows' ? 'brows' : 'manicure'
}

app.get('/api/admin/projects', requireAdmin, async (_request, response, next) => {
  try { response.json(await prisma.project.findMany({ where: { templateId: await getActiveTemplateId() }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] })) }
  catch (error) { next(error) }
})
app.post('/api/admin/projects', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = projectSchema.safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте поля проекта' })
  if (!safeImageUrl(body.data.imageUrl)) return response.status(400).json({ error: 'Фото должно иметь HTTPS URL или путь /uploads/' })
  try { response.status(201).json(await prisma.project.create({ data: { ...body.data, templateId: await getActiveTemplateId() } })) }
  catch (error) { next(error) }
})
app.patch('/api/admin/projects/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = projectSchema.partial().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте поля проекта' })
  if (body.data.imageUrl !== undefined && !safeImageUrl(body.data.imageUrl)) return response.status(400).json({ error: 'Фото должно иметь HTTPS URL или путь /uploads/' })
  const id = String(request.params.id ?? '')
  try {
    const updated = await prisma.project.updateMany({ where: { id, templateId: await getActiveTemplateId() }, data: body.data })
    if (!updated.count) return response.status(404).json({ error: 'Объект не найден в активном шаблоне' })
    response.json(await prisma.project.findUniqueOrThrow({ where: { id } }))
  }
  catch (error) { next(error) }
})
app.delete('/api/admin/projects/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const id = String(request.params.id ?? '')
  try {
    const deleted = await prisma.project.deleteMany({ where: { id, templateId: await getActiveTemplateId() } })
    if (!deleted.count) return response.status(404).json({ error: 'Объект не найден в активном шаблоне' })
    response.status(204).end()
  }
  catch (error) { next(error) }
})

app.get('/api/admin/news', requireAdmin, async (_request, response, next) => {
  try { response.json(await prisma.newsPost.findMany({ where: { templateId: await getActiveTemplateId() }, orderBy: { publishedAt: 'desc' } })) }
  catch (error) { next(error) }
})
app.post('/api/admin/news', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = newsSchema.safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте поля новости' })
  if (body.data.imageUrl && !safeImageUrl(body.data.imageUrl)) return response.status(400).json({ error: 'Фото должно иметь HTTPS URL или путь /uploads/' })
  try {
    const { publishedAt, ...data } = body.data
    response.status(201).json(await prisma.newsPost.create({ data: { ...data, templateId: await getActiveTemplateId(), ...(publishedAt ? { publishedAt: new Date(publishedAt) } : {}) } }))
  } catch (error) { next(error) }
})
app.patch('/api/admin/news/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = newsSchema.partial().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте поля новости' })
  if (body.data.imageUrl && !safeImageUrl(body.data.imageUrl)) return response.status(400).json({ error: 'Фото должно иметь HTTPS URL или путь /uploads/' })
  const id = String(request.params.id ?? '')
  try {
    const { publishedAt, ...data } = body.data
    const updated = await prisma.newsPost.updateMany({ where: { id, templateId: await getActiveTemplateId() }, data: { ...data, ...(publishedAt ? { publishedAt: new Date(publishedAt) } : {}) } })
    if (!updated.count) return response.status(404).json({ error: 'Новость не найдена в активном шаблоне' })
    response.json(await prisma.newsPost.findUniqueOrThrow({ where: { id } }))
  } catch (error) { next(error) }
})
app.delete('/api/admin/news/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const id = String(request.params.id ?? '')
  try {
    const deleted = await prisma.newsPost.deleteMany({ where: { id, templateId: await getActiveTemplateId() } })
    if (!deleted.count) return response.status(404).json({ error: 'Новость не найдена в активном шаблоне' })
    response.status(204).end()
  }
  catch (error) { next(error) }
})

const upload = multer({
  storage: multer.diskStorage({
    destination: (_request, _file, callback) => {
      mkdirSync(uploadDirectory, { recursive: true })
      callback(null, uploadDirectory)
    },
    filename: (_request, _file, callback) => callback(null, randomUUID()),
  }),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => callback(null, ['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.mimetype)),
})
app.post('/api/admin/uploads', requireAdmin, requireSameOrigin, upload.single('image'), async (request, response) => {
  if (!request.file) return response.status(400).json({ error: 'Выберите изображение JPG, PNG, WebP или AVIF до 8 МБ' })
  const detected = await fileTypeFromFile(request.file.path).catch(() => undefined)
  if (!detected || !['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(detected.mime)) {
    unlinkSync(request.file.path)
    return response.status(400).json({ error: 'Файл не является поддерживаемым изображением' })
  }
  const filename = `${request.file.filename}.${detected.ext}`
  const supabaseUrl = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '')
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (supabaseUrl && supabaseServiceKey) {
    const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'uploads'
    const fileBuffer = readFileSync(request.file.path)
    unlinkSync(request.file.path)
    const uploadResponse = await fetch(`${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeURIComponent(filename)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${supabaseServiceKey}`,
        apikey: supabaseServiceKey,
        'Content-Type': detected.mime,
        'x-upsert': 'true',
      },
      body: fileBuffer,
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null)
    if (!uploadResponse?.ok) {
      return response.status(502).json({ error: 'Не удалось загрузить файл в Supabase Storage' })
    }
    return response.status(201).json({ url: `${supabaseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${encodeURIComponent(filename)}` })
  }
  renameSync(request.file.path, path.join(uploadDirectory, filename))
  response.status(201).json({ url: `/uploads/${filename}` })
})

app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  if (error instanceof MaxApiError) return response.status(error.status).json({ error: error.message })
  if (error instanceof TelegramApiError) return response.status(error.status).json({ error: error.message })
  console.error(error)
  if (error instanceof multer.MulterError) return response.status(400).json({ error: 'Не удалось загрузить файл: проверьте его размер и формат' })
  response.status(500).json({ error: 'Внутренняя ошибка сервера' })
})

if (!isVercel || process.env.VERCEL_CONTAINER === 'true') {
  startRetentionJob()
  const server = app.listen(port, '0.0.0.0', () => console.log(`API listening on ${port}`))
  void registerConfiguredMaxWebhooks().catch((error) => console.error('MAX webhook registration failed', error))
  async function shutdown() { server.close(); await prisma.$disconnect(); process.exit(0) }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

export default app
