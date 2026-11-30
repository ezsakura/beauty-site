import { mkdirSync, readdirSync, renameSync, unlinkSync } from 'node:fs'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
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
import { prisma } from './db.js'
import { getConfiguredTemplate, getDefaultLandingSections, getDefaultLandingSettings, landingPageSchema, type LandingTemplateId } from './landing.js'

const app = express()
const port = Number(process.env.PORT ?? 3002)
const uploadDirectory = path.resolve(process.env.UPLOAD_DIR ?? './uploads')
const jwtSecret = process.env.JWT_SECRET ?? ''
const adminDomain = process.env.ADMIN_DOMAIN
const siteDomain = process.env.SITE_DOMAIN
const leadStatuses = ['NEW', 'UNDER_REVIEW', 'IN_WORK', 'REJECTED', 'COMPLETED'] as const
type LeadStatus = typeof leadStatuses[number]
const leadTransitions: Record<LeadStatus, readonly LeadStatus[]> = {
  NEW: ['UNDER_REVIEW', 'IN_WORK', 'REJECTED'],
  UNDER_REVIEW: ['IN_WORK', 'REJECTED'],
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

mkdirSync(uploadDirectory, { recursive: true })
// Production traffic goes through Caddy then Nginx; Caddy sanitizes XFF and
// Nginx appends its peer address. Frontend ports are loopback-only in Compose.
app.set('trust proxy', process.env.NODE_ENV === 'production' ? 2 : false)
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
    if (typeof payload.sub !== 'string' || !await prisma.adminAccount.findUnique({ where: { username: payload.sub } })) throw new Error('Invalid session')
    request.admin = payload.sub
    next()
  } catch {
    response.status(401).json({ error: 'Требуется вход в панель' })
  }
}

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

function safeImageUrl(value: string) {
  if (value === '') return true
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
const availabilityLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 60, standardHeaders: true, legacyHeaders: false })

app.get('/api/health', (_request, response) => response.json({ status: 'ok' }))

app.get('/api/setup/status', async (_request, response, next) => {
  try { response.json({ setupRequired: (await prisma.adminAccount.count()) === 0 }) }
  catch (error) { next(error) }
})

app.post('/api/setup', setupLimiter, requireSameOrigin, async (request, response, next) => {
  const setupToken = process.env.SETUP_TOKEN
  if (setupToken && !constantTimeEqual(request.get('x-setup-token') ?? '', setupToken)) {
    return response.status(403).json({ error: 'Откройте ссылку первоначальной настройки, которую показал deploy.sh.' })
  }
  const body = z.object({
    templateId: z.enum(['construction', 'cafe', 'atelier', 'manicure']),
    username: z.string().trim().regex(/^[A-Za-z0-9_-]{3,64}$/),
    password: z.string().min(12).max(128).regex(/^[A-Za-z0-9_-]+$/),
  }).strict().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте шаблон, логин и пароль. Пароль: от 12 до 128 символов (латиница, цифры, _ или -).' })

  try {
    const passwordHash = await bcrypt.hash(body.data.password, 12)
    const created = await prisma.$transaction(async (transaction) => {
      if (await transaction.adminAccount.count()) return false
      await transaction.adminAccount.create({ data: { id: 'primary', username: body.data.username, passwordHash } })
      const settings = getDefaultLandingSettings(body.data.templateId)
      const sections = getDefaultLandingSections(body.data.templateId)
      await transaction.landingPage.upsert({
        where: { id: 'main' },
        create: { id: 'main', settings, sections },
        update: { settings, sections },
      })
      return true
    })
    if (!created) return response.status(409).json({ error: 'Первоначальная настройка уже выполнена. Обновите страницу.' })
    response.status(201).json({ success: true })
  } catch (error) { next(error) }
})

app.get('/api/public/content', async (_request, response, next) => {
  try {
    response.set('Cache-Control', 'no-store, max-age=0')
    if (!await prisma.adminAccount.count()) return response.json({ setupRequired: true })
    const currentPage = await prisma.landingPage.findUnique({ where: { id: 'main' } })
    const templateId = ((currentPage?.settings as Record<string, unknown> | undefined)?.templateId as LandingTemplateId | undefined) ?? getConfiguredTemplate()
    const [projects, completedProjects, news, workTypes, manicureServices] = await Promise.all([
      prisma.project.findMany({ where: { templateId, isPublished: true, leadId: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], take: 12 }),
      prisma.project.findMany({ where: { templateId, isPublished: true, leadId: { not: null } }, orderBy: { createdAt: 'desc' }, take: 6 }),
      prisma.newsPost.findMany({ where: { templateId, isPublished: true }, orderBy: { publishedAt: 'desc' }, take: 8 }),
      prisma.workType.findMany({ where: { enabled: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      templateId === 'manicure' ? prisma.manicureService.findMany({ where: { enabled: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }) : Promise.resolve([]),
    ])
    const settings = currentPage ? { ...getDefaultLandingSettings(templateId), ...(currentPage.settings as Record<string, unknown>), templateId } : getDefaultLandingSettings(templateId)
    response.json({
      ...settings as Record<string, unknown>,
      settings,
      sections: currentPage?.sections ?? getDefaultLandingSections(templateId),
      workTypes,
      manicureServices,
      projects: projects.map((project) => ({ ...project, image_url: project.imageUrl })),
      completedProjects: completedProjects.map((project) => ({ ...project, image_url: project.imageUrl })),
      news: news.map((item) => ({ ...item, published_at: item.publishedAt.toISOString() })),
    })
  } catch (error) { next(error) }
})

const leadSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().regex(/^\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}$/),
  telegramUsername: z.string().trim().transform((value) => value.replace(/^@/, '')).refine((value) => value === '' || /^[A-Za-z0-9_]{5,32}$/.test(value), 'Укажите корректный username Telegram').optional().default(''),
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
  if (!parsed.success) return response.status(400).json({ error: 'Проверьте имя, телефон, username Telegram и описание заявки' })
  try {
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
    const { consent: _consent, service: _service, quantity: _quantity, complexity: _complexity, appointmentSlot, ...leadData } = parsed.data
    const lead = await prisma.lead.create({
      data: {
        ...leadData,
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

app.post('/api/admin/login', adminLoginLimiter, requireSameOrigin, (request, response, next) => {
  const body = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(200) }).safeParse(request.body)
  if (!body.success) return response.status(401).json({ error: 'Неверный логин или пароль' })
  void prisma.adminAccount.findUnique({ where: { username: body.data.username } }).then(async (account) => {
    if (!account || !await bcrypt.compare(body.data.password, account.passwordHash)) {
      return response.status(401).json({ error: 'Неверный логин или пароль' })
    }
    const token = jwt.sign({ sub: account.username }, jwtSecret, { expiresIn: '12h' })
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

app.post('/api/admin/logout', requireAdmin, requireSameOrigin, (_request, response) => {
  response.clearCookie('admin_session', { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true', path: '/' })
  response.status(204).end()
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
        where: { id: 'main' },
        create: { id: 'main', settings, sections },
        update: { settings, sections },
      })
    })
    for (const entry of readdirSync(uploadDirectory, { withFileTypes: true })) {
      if (entry.isFile()) unlinkSync(path.join(uploadDirectory, entry.name))
    }
    response.json({ settings, sections, projectImages: [], newsImages: [] })
  } catch (error) { next(error) }
})

app.get('/api/admin/landing', requireAdmin, async (_request, response, next) => {
  try {
    const page = await prisma.landingPage.findUnique({ where: { id: 'main' } })
    const templateId = ((page?.settings as Record<string, unknown> | undefined)?.templateId as LandingTemplateId | undefined) ?? getConfiguredTemplate()
    const [projects, news] = await Promise.all([
      prisma.project.findMany({ where: { templateId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], select: { id: true, title: true, imageUrl: true } }),
      prisma.newsPost.findMany({ where: { templateId }, orderBy: { publishedAt: 'desc' }, select: { id: true, title: true, imageUrl: true } }),
    ])
    response.json({
      settings: page ? { ...getDefaultLandingSettings(templateId), ...(page.settings as Record<string, unknown>), templateId } : getDefaultLandingSettings(templateId),
      sections: page?.sections ?? getDefaultLandingSections(templateId),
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
    const page = await prisma.$transaction(async (transaction) => {
      const current = await transaction.landingPage.findUnique({ where: { id: 'main' }, select: { settings: true } })
      const currentTemplate = ((current?.settings as Record<string, unknown> | undefined)?.templateId as string | undefined) ?? 'construction'
      if (currentTemplate === body.data.settings.templateId) {
        for (const project of body.data.projectImages) {
          await transaction.project.updateMany({ where: { id: project.id, templateId: currentTemplate }, data: { imageUrl: project.imageUrl } })
        }
        for (const news of body.data.newsImages) {
          await transaction.newsPost.updateMany({ where: { id: news.id, templateId: currentTemplate }, data: { imageUrl: news.imageUrl || null } })
        }
      }
      return transaction.landingPage.upsert({
        where: { id: 'main' },
        create: { id: 'main', settings: body.data.settings, sections: body.data.sections },
        update: { settings: body.data.settings, sections: body.data.sections },
      })
    })
    response.json({ settings: page.settings, sections: page.sections, updatedAt: page.updatedAt })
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

app.get('/api/admin/summary', requireAdmin, async (_request, response, next) => {
  try {
    const groups = await prisma.lead.groupBy({ by: ['status'], where: { templateId: await getActiveTemplateId() }, _count: { _all: true } })
    const counts = { total: 0, NEW: 0, UNDER_REVIEW: 0, IN_WORK: 0, REJECTED: 0, COMPLETED: 0 }
    for (const group of groups) {
      counts[group.status] = group._count._all
      counts.total += group._count._all
    }
    response.json(counts)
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
  sortOrder: z.number().int().min(0).max(10000).optional(),
  enabled: z.boolean().optional(),
}).strict()

app.get('/api/admin/manicure-services', requireAdmin, async (_request, response, next) => {
  try {
    if (await getActiveTemplateId() !== 'manicure') return response.status(404).json({ error: 'Услуги маникюра доступны только в этом шаблоне' })
    response.json(await prisma.manicureService.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }))
  } catch (error) { next(error) }
})
app.post('/api/admin/manicure-services', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = manicureServiceSchema.safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте название и стоимость услуги' })
  try {
    if (await getActiveTemplateId() !== 'manicure') return response.status(404).json({ error: 'Услуги маникюра доступны только в этом шаблоне' })
    response.status(201).json(await prisma.manicureService.create({ data: body.data }))
  } catch (error) { next(error) }
})
app.patch('/api/admin/manicure-services/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const body = manicureServiceSchema.partial().safeParse(request.body)
  if (!body.success) return response.status(400).json({ error: 'Проверьте поля услуги' })
  const id = String(request.params.id ?? '')
  try {
    if (await getActiveTemplateId() !== 'manicure') return response.status(404).json({ error: 'Услуги маникюра доступны только в этом шаблоне' })
    const updated = await prisma.manicureService.updateMany({ where: { id }, data: body.data })
    if (!updated.count) return response.status(404).json({ error: 'Услуга не найдена' })
    response.json(await prisma.manicureService.findUniqueOrThrow({ where: { id } }))
  } catch (error) { next(error) }
})
app.delete('/api/admin/manicure-services/:id', requireAdmin, requireSameOrigin, async (request, response, next) => {
  const id = String(request.params.id ?? '')
  try {
    if (await getActiveTemplateId() !== 'manicure') return response.status(404).json({ error: 'Услуги маникюра доступны только в этом шаблоне' })
    await prisma.manicureService.delete({ where: { id } })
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
      const updated = await transaction.lead.updateMany({ where: { id, templateId, status: current.status }, data: { status: body.data.status } })
      if (!updated.count) return { kind: 'conflict' as const }
      if (body.data.status === 'COMPLETED' && body.data.completedWork) {
        const work = body.data.completedWork
        await transaction.project.upsert({
          where: { leadId: id },
          create: { ...work, templateId, category: current.service, area: current.quantity ? Math.round(current.quantity) : null, leadId: id, isPublished: true },
          update: { ...work, templateId, category: current.service, area: current.quantity ? Math.round(current.quantity) : null, isPublished: true },
        })
      }
      return { kind: 'updated' as const, lead: await transaction.lead.findFirstOrThrow({ where: { id, templateId } }) }
    })
    if (lead.kind === 'missing') return response.status(404).json({ error: 'Заявка не найдена' })
    if (lead.kind === 'invalid') return response.status(409).json({ error: 'Недопустимый переход статуса. Отклоненные и завершенные заявки закрыты.' })
    if (lead.kind === 'conflict') return response.status(409).json({ error: 'Статус заявки уже изменился. Обновите список.' })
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
  const page = await prisma.landingPage.findUnique({ where: { id: 'main' }, select: { settings: true } })
  return ((page?.settings as Record<string, unknown> | undefined)?.templateId as LandingTemplateId | undefined) ?? getConfiguredTemplate()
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
  storage: multer.diskStorage({ destination: uploadDirectory, filename: (_request, _file, callback) => callback(null, randomUUID()) }),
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
  renameSync(request.file.path, path.join(uploadDirectory, filename))
  response.status(201).json({ url: `/uploads/${filename}` })
})

app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  console.error(error)
  if (error instanceof multer.MulterError) return response.status(400).json({ error: 'Не удалось загрузить файл: проверьте его размер и формат' })
  response.status(500).json({ error: 'Внутренняя ошибка сервера' })
})

const server = app.listen(port, '0.0.0.0', () => console.log(`API listening on ${port}`))
async function shutdown() { server.close(); await prisma.$disconnect(); process.exit(0) }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
