import { createHmac } from 'node:crypto'
import type { Request, Response } from 'express'
import { Bot, InlineKeyboard, webhookCallback } from 'grammy'
import cron from 'node-cron'
import { prisma, tenantContext } from './db.js'
import { notifyBooking } from './notificationService.js'
import { isTelegramAdminLinkValid } from './telegramAdminLink.js'
import { isReviewRequestEligible } from './reviewScheduling.js'
import { groupClientsByIdentity } from './clientIdentity.js'
import { formatRussianDate, formatRussianDateTime } from './telegramFormatting.js'
import { getBookingDecisionUpdate } from './bookingDecision.js'

let bot: Bot | undefined
let reminderJobStarted = false
const botCache = new Map<string, Bot>()
const token = process.env.TELEGRAM_BOT_TOKEN
let username = process.env.BOT_USERNAME?.replace(/^@/, '')
const BOOKINGS_PAGE_SIZE = 5

export class TelegramApiError extends Error {
  readonly status = 502

  constructor() {
    super('Не удалось связаться с Telegram или токен бота не принят. Проверьте подключение и повторите попытку.')
    this.name = 'TelegramApiError'
  }
}

export async function validateTelegramBotToken(botToken: string) {
  try {
    const validator = new Bot(botToken, { client: { baseFetchConfig: { signal: AbortSignal.timeout(10_000) } } })
    const me = await validator.api.getMe()
    if (!me.username) throw new Error('Telegram bot username is missing')
    return me.username
  } catch {
    throw new TelegramApiError()
  }
}

function moscowDateTime(slot: string) { return new Date(`${slot}:00+03:00`) }
function validDateTime(day: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return false
  const parsedDay = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(parsedDay.getTime()) && parsedDay.toISOString().slice(0, 10) === day
}

function splitTelegramMessage(lines: string[], maxLength = 3500) {
  const messages: string[] = []
  let message = ''
  for (const line of lines) {
    if (line.length > maxLength) {
      if (message) messages.push(message)
      message = ''
      for (let index = 0; index < line.length; index += maxLength) {
        messages.push(line.slice(index, index + maxLength))
      }
      continue
    }
    const next = message ? `${message}\n${line}` : line
    if (next.length > maxLength && message) {
      messages.push(message)
      message = line
    } else message = next
  }
  if (message) messages.push(message)
  return messages
}

async function getBookingsPage(siteId: string, requestedPage: number) {
  const total = await tenantContext.run(siteId, () => prisma.lead.count({
    where: { appointmentSlot: { not: null }, bookingStatus: { in: ['PENDING', 'CONFIRMED'] } },
  }))
  const totalPages = Math.max(1, Math.ceil(total / BOOKINGS_PAGE_SIZE))
  const page = Math.max(1, Math.min(requestedPage, totalPages))
  const bookings = await tenantContext.run(siteId, () => prisma.lead.findMany({
    where: { appointmentSlot: { not: null }, bookingStatus: { in: ['PENDING', 'CONFIRMED'] } },
    select: { name: true, service: true, appointmentSlot: true, bookingStatus: true },
    orderBy: { appointmentSlot: 'asc' },
    skip: (page - 1) * BOOKINGS_PAGE_SIZE,
    take: BOOKINGS_PAGE_SIZE,
  }))
  const entries = bookings.map((booking, index) => {
    const appointment = booking.appointmentSlot ? formatRussianDateTime(booking.appointmentSlot) : null
    const status = booking.bookingStatus === 'CONFIRMED' ? 'Подтверждена' : 'Ожидает подтверждения'
    return `${(page - 1) * BOOKINGS_PAGE_SIZE + index + 1}. 👤 ${booking.name}\n   ✨ ${booking.service}\n   📅 ${appointment?.date ?? 'Дата не указана'} · ${appointment?.time ?? 'Время не указано'}\n   ${status}`
  })
  const text = [
    `🗓 ЗАПИСИ · ${total}`,
    '━━━━━━━━━━━━━━━━━━',
    entries.length ? entries.join('\n\n') : 'Активных записей пока нет.',
    `Страница ${page}/${totalPages}`,
  ].join('\n')
  const keyboard = new InlineKeyboard()
  if (page > 1) keyboard.text('← Назад', `bookings:page:${page - 1}`)
  if (page < totalPages) keyboard.text('Далее →', `bookings:page:${page + 1}`)
  return { text, keyboard }
}

async function retryTelegram<T>(send: () => Promise<T>) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await send() }
    catch (error) {
      if (attempt >= 2) throw error
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
    }
  }
}

function configureBot(instance: Bot) {

  instance.command('start', async (ctx) => {
    const payload = ctx.match.trim()
    if (payload.startsWith('admin_')) {
      if (ctx.chat.type !== 'private') return ctx.reply('🔒 Для подключения администратора откройте бота в личном чате и нажмите «Старт» по ссылке из панели.')
      const linkToken = payload.slice(6)
      const now = new Date()
      const site = await prisma.site.findFirst({ where: { telegramLinkToken: linkToken, telegramAdminChatId: null } })
      if (!site || !isTelegramAdminLinkValid(site.telegramLinkExpiresAt, now)) return ctx.reply('⚠️ Ссылка подключения недействительна или истекла. Создайте новую в настройках сайта.')
      const claimed = await prisma.site.updateMany({
        where: { id: site.id, telegramLinkToken: linkToken, telegramLinkExpiresAt: { gt: now }, telegramAdminChatId: null },
        data: { telegramAdminChatId: String(ctx.chat.id), telegramLinkToken: null, telegramLinkExpiresAt: null },
      })
      if (!claimed.count) return ctx.reply('⚠️ Ссылка подключения уже использована или истекла. Создайте новую в настройках сайта.')
      try {
        await ctx.api.setMyCommands([
          { command: 'clients', description: 'Список клиентов и последних записей' },
          { command: 'bookings', description: 'Записи клиентов, по 5 на страницу' },
          { command: 'block', description: 'Закрыть время для записи' },
          { command: 'reschedule', description: 'Перенести запись' },
        ], { scope: { type: 'chat', chat_id: ctx.chat.id }, language_code: 'ru' })
      } catch (error) {
        console.error('Could not register Telegram admin commands', error)
      }
      return ctx.reply([
        '🎉 Telegram администратора подключён!',
        '',
        'Доступные команды:',
        '👥 /clients — список клиентов и даты последних записей',
        '🗓 /bookings — активные записи, по 5 на страницу',
        '🚫 /block YYYY-MM-DD [HH:MM HH:MM] — закрыть день или интервал',
        '📅 /reschedule ID YYYY-MM-DD HH:MM — перенести запись',
        '',
        'Вернитесь в мастер настройки, чтобы продолжить.',
      ].join('\n'))
    }
    if (payload.startsWith('book_')) {
      const id = payload.slice(5)
      const booking = await prisma.lead.findFirst({ where: { id } })
      if (!booking?.clientId) return ctx.reply('⚠️ Запись не найдена.')
      const chatId = String(ctx.chat.id)
      const linked = await tenantContext.run(booking.siteId, async () => {
        const claimed = await prisma.client.updateMany({ where: { id: booking.clientId!, telegramChatId: null }, data: { telegramChatId: chatId } })
        if (claimed.count) return true
        const client = await prisma.client.findFirst({ where: { id: booking.clientId! }, select: { telegramChatId: true } })
        return client?.telegramChatId === chatId
      })
      if (!linked) return ctx.reply('⚠️ К этой записи уже подключён другой Telegram-аккаунт. Напишите мастеру, если нужно изменить привязку.')
      await ctx.reply('✅ Готово! Telegram подключён. Напомним о визите за 24 часа.')
      const site = await prisma.site.findUnique({ where: { id: booking.siteId }, select: { addressInfo: true, nicheSettings: true } })
      const settings = site?.nicheSettings as { addressInfo?: string } | null
      const address = settings?.addressInfo?.trim() || site?.addressInfo?.trim()
      if (address) await ctx.reply(`📍 Адрес студии: ${address}\n🗺 Яндекс Карты: https://yandex.ru/maps/?text=${encodeURIComponent(address)}`)
      return
    }
    await ctx.reply('👋 Бот запущен, но уведомления мастеру ещё не подключены. В панели сайта откройте «Настройки сайта» → «Подключить Telegram» и нажмите «Старт» по персональной ссылке. Напоминания клиенту подключаются по ссылке из подтверждения записи.')
  })

  instance.command('clients', async (ctx) => {
    const site = await prisma.site.findFirst({ where: { telegramAdminChatId: String(ctx.chat.id) } })
    if (!site) return ctx.reply('🔒 Сначала подключите этого бота в настройках сайта.')

    const clients = await tenantContext.run(site.id, () => prisma.client.findMany({
      include: {
        leads: {
          select: {
            id: true,
            name: true,
            phone: true,
            telegramUsername: true,
            maxUsername: true,
            appointmentSlot: true,
            createdAt: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    }))
    const grouped = groupClientsByIdentity(clients)
    if (!grouped.length) return ctx.reply('👥 Пока клиентов нет.')

    const entries = grouped.map((client, index) => {
      const aliases = [...client.phoneAliases, ...client.usernameAliases, ...client.maxAliases]
        .map(({ name }) => name.trim())
        .filter((name) => name && name.toLocaleLowerCase('ru-RU') !== client.name.trim().toLocaleLowerCase('ru-RU'))
      const uniqueAliases = [...new Map(aliases.map((name) => [name.toLocaleLowerCase('ru-RU'), name])).values()]
      const lastAppointment = client.leads
        .map((lead) => lead.appointmentSlot)
        .filter((slot): slot is string => Boolean(slot))
        .sort()
        .at(-1)
      const lastDate = formatRussianDate(lastAppointment) ?? 'нет записей'
      const name = uniqueAliases.length ? `${client.name} (также: ${uniqueAliases.join(', ')})` : client.name
      return `${index + 1}. 👤 ${name}\n   📞 ${client.phone ?? 'номер не указан'}\n   📅 Последняя запись: ${lastDate}`
    })
    const messages = splitTelegramMessage([`👥 КЛИЕНТЫ · ${grouped.length}\n━━━━━━━━━━━━━━━━━━`, ...entries])
    for (const message of messages) await ctx.reply(message)
  })

  instance.command('bookings', async (ctx) => {
    const site = await prisma.site.findFirst({ where: { telegramAdminChatId: String(ctx.chat.id) } })
    if (!site || ctx.chat.type !== 'private') return ctx.reply('🔒 Сначала подключите этого бота в личном чате с сайтом.')
    const { text, keyboard } = await getBookingsPage(site.id, 1)
    await ctx.reply(text, { reply_markup: keyboard })
  })

  instance.callbackQuery(/^bookings:page:(\d+)$/, async (ctx) => {
    const chat = ctx.chat
    if (!chat || chat.type !== 'private') return ctx.answerCallbackQuery({ text: '🔒 Нет доступа к записям.' })
    const site = await prisma.site.findFirst({ where: { telegramAdminChatId: String(chat.id) } })
    if (!site || String(ctx.callbackQuery.from.id) !== site.telegramAdminChatId) {
      return ctx.answerCallbackQuery({ text: '🔒 Нет доступа к записям.' })
    }
    const { text, keyboard } = await getBookingsPage(site.id, Number(ctx.match[1]))
    await ctx.editMessageText(text, { reply_markup: keyboard })
    await ctx.answerCallbackQuery()
  })

  instance.command('block', async (ctx) => {
    const site = await prisma.site.findFirst({ where: { telegramAdminChatId: String(ctx.chat.id) } })
    if (!site) return ctx.reply('🔒 Сначала подключите этого бота в настройках сайта.')
    const parts = ctx.match.trim().split(/\s+/)
    const day = parts[0]
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return ctx.reply('ℹ️ Формат: /block YYYY-MM-DD или /block YYYY-MM-DD HH:MM HH:MM')
    const startTime = parts[1] ?? '00:00'
    const endTime = parts[2] ?? '23:59'
    if (!validDateTime(day, startTime) || !validDateTime(day, endTime)) return ctx.reply('⚠️ Укажите существующую дату и время в формате HH:MM.')
    const startsAt = moscowDateTime(`${day}T${startTime}`)
    const endsAt = moscowDateTime(`${day}T${endTime}`)
    if (endsAt <= startsAt) return ctx.reply('⚠️ Время окончания должно быть позже начала.')
    await tenantContext.run(site.id, () => prisma.blockedSlot.create({ data: { siteId: site.id, startsAt, endsAt, reason: 'Блокировка из Telegram' } }))
    await ctx.reply(`✅ Интервал ${day} ${startTime}–${endTime} закрыт.`)
  })

  instance.command('reschedule', async (ctx) => {
    const ownerSite = await prisma.site.findFirst({ where: { telegramAdminChatId: String(ctx.chat.id) } })
    if (!ownerSite) return ctx.reply('🔒 Сначала подключите бота к сайту.')
    const [id, date, time] = ctx.match.trim().split(/\s+/)
    if (!id || !validDateTime(date ?? '', time ?? '')) return ctx.reply('ℹ️ Формат: /reschedule ID YYYY-MM-DD HH:MM')
    const booking = await tenantContext.run(ownerSite.id, () => prisma.lead.findFirst({ where: { id, bookingStatus: { in: ['PENDING', 'CONFIRMED'] } }, include: { client: true } }))
    if (!booking) return ctx.reply('⚠️ Активная запись не найдена.')
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
    const [hours, settings, others, blocks] = await tenantContext.run(ownerSite.id, () => Promise.all([
      prisma.workingHour.findFirst({ where: { weekday, enabled: true } }),
      prisma.site.findUniqueOrThrow({ where: { id: ownerSite.id }, select: { nicheSettings: true } }),
      prisma.lead.findMany({ where: { id: { not: id }, appointmentSlot: { startsWith: `${date}T` }, bookingStatus: { in: ['PENDING', 'CONFIRMED'] } } }),
      prisma.blockedSlot.findMany({ where: { startsAt: { lt: moscowDateTime(`${date}T23:59`) }, endsAt: { gt: moscowDateTime(`${date}T00:00`) } } }),
    ]))
    const slotStart = moscowDateTime(`${date}T${time}`)
    const duration = booking.durationMinutes ?? 60
    const slotEnd = new Date(slotStart.getTime() + duration * 60_000)
    const startMinute = Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
    const openMinute = hours ? Number(hours.openTime.slice(0, 2)) * 60 + Number(hours.openTime.slice(3)) : 0
    const closeMinute = hours ? Number(hours.closeTime.slice(0, 2)) * 60 + Number(hours.closeTime.slice(3)) : 0
    const step = Number((settings.nicheSettings as { slotStepMinutes?: number }).slotStepMinutes) || 30
    const overlaps = others.some((other) => {
      if (!other.appointmentSlot) return false
      const otherStart = moscowDateTime(other.appointmentSlot)
      return slotStart < new Date(otherStart.getTime() + (other.durationMinutes ?? 60) * 60_000) && slotEnd > otherStart
    }) || blocks.some((block) => slotStart < block.endsAt && slotEnd > block.startsAt)
    if (!hours || slotStart <= new Date() || startMinute < openMinute || startMinute + duration > closeMinute || (startMinute - openMinute) % step !== 0 || overlaps) return ctx.reply('⚠️ Это время недоступно. Проверьте график и свободные окошки.')
    await tenantContext.run(ownerSite.id, () => prisma.lead.updateMany({ where: { id }, data: { appointmentSlot: `${date}T${time}`, reminder24Sent: false, reminder2Sent: false } }))
    const appointment = formatRussianDateTime(`${date}T${time}`)
    if (booking.client?.telegramChatId) await instance.api.sendMessage(booking.client.telegramChatId, `📅 Ваш визит перенесён.\n🕒 Время: ${appointment?.time}\n📅 Дата: ${appointment?.date}`)
    return ctx.reply(`✅ Запись перенесена на ${appointment?.time}, ${appointment?.date}.`)
  })

  instance.callbackQuery(/^booking:/, async (ctx) => {
    const [kind, action, id] = ctx.callbackQuery.data.split(':')
    if (kind !== 'booking' || !id) return ctx.answerCallbackQuery()
    const booking = await prisma.lead.findFirst({ where: { id } })
    if (!booking) return ctx.answerCallbackQuery({ text: '⚠️ Запись не найдена.' })
    const site = await prisma.site.findUnique({ where: { id: booking.siteId } })
    if (!site || site.telegramAdminChatId !== String(ctx.callbackQuery.from.id)) return ctx.answerCallbackQuery({ text: '🔒 Нет доступа к этому сайту.' })
    if (action === 'reschedule') {
      await ctx.reply(`📅 Чтобы перенести запись, отправьте:\n/reschedule ${booking.id} YYYY-MM-DD HH:MM`)
      return ctx.answerCallbackQuery({ text: '⏳ Ожидаю новую дату и время.' })
    }
    const decision = action === 'confirm' ? 'confirm' : 'cancel'
    const updated = await tenantContext.run(site.id, () => prisma.lead.updateMany({
      where: { id, status: { in: ['NEW', 'IN_WORK'] }, bookingStatus: { in: ['PENDING', 'CONFIRMED'] } },
      data: getBookingDecisionUpdate(decision),
    }))
    if (!updated.count) return ctx.answerCallbackQuery({ text: '⚠️ Запись уже обработана или недоступна.' })
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() })
    await ctx.answerCallbackQuery({ text: action === 'confirm' ? '✅ Запись подтверждена.' : '❌ Запись отменена.' })
  })

  if (!reminderJobStarted) {
    reminderJobStarted = true
    cron.schedule('* * * * *', async () => {
    const now = Date.now()
    const moscowParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Moscow',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(now))
    const p = Object.fromEntries(moscowParts.map(({ type, value }) => [type, value]))
    const slotFrom = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
    const toParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Moscow',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(now + 25 * 3_600_000))
    const t = Object.fromEntries(toParts.map(({ type, value }) => [type, value]))
    const slotTo = `${t.year}-${t.month}-${t.day}T${t.hour}:${t.minute}`
    const reminderTargets = await prisma.lead.findMany({
      where: {
        appointmentSlot: { gte: slotFrom, lte: slotTo },
        OR: [{ bookingStatus: { in: ['PENDING', 'CONFIRMED'] } }, { status: 'IN_WORK' }],
      },
      include: { client: true, review: true },
      take: 500,
    })
    for (const lead of reminderTargets) {
      const client = lead.client
      const telegramChatId = client?.telegramChatId
      if (!lead.appointmentSlot || !telegramChatId) continue
      const site = await prisma.site.findUnique({ where: { id: lead.siteId } })
      if (!site?.telegramBotToken && !token) continue
      if (!site) continue
      const botToken = site.telegramBotToken || token!
      let telegramBot = botCache.get(botToken)
      if (!telegramBot) {
        telegramBot = new Bot(botToken)
        botCache.set(botToken, telegramBot)
      }
      const telegramApi = telegramBot.api
      const visitAt = moscowDateTime(lead.appointmentSlot)
      const hoursLeft = (visitAt.getTime() - now) / 3_600_000
      await tenantContext.run(site.id, async () => {
        const settings = site.nicheSettings as { addressInfo?: string } | null
        const address = settings?.addressInfo?.trim() || site.addressInfo?.trim()
        const addressMessage = address ? `📍 Адрес студии: ${address}\n🗺 Яндекс Карты: https://yandex.ru/maps/?text=${encodeURIComponent(address)}` : null
        if (hoursLeft <= 24 && hoursLeft > 0 && !lead.reminder24Sent) {
          const keyboard = new InlineKeyboard().text('✅ Приду', `visit:confirm:${lead.id}`).text('❌ Отменить запись', `visit:cancel:${lead.id}`)
          const claimed = await prisma.lead.updateMany({ where: { id: lead.id, reminder24Sent: false, bookingStatus: { in: ['PENDING', 'CONFIRMED'] } }, data: { reminder24Sent: true } })
          if (claimed.count) {
            const appointment = formatRussianDateTime(lead.appointmentSlot)
            try {
              await retryTelegram(() => telegramApi.sendMessage(telegramChatId, `🔔 Напоминаем о визите.\n🕒 Время: ${appointment?.time ?? 'не указано'}\n📅 Дата: ${appointment?.date ?? 'не указана'}\n\nПодтвердите, пожалуйста.`, { reply_markup: keyboard }))
              if (addressMessage) await retryTelegram(() => telegramApi.sendMessage(telegramChatId, addressMessage))
            }
            catch (error) { await prisma.lead.updateMany({ where: { id: lead.id }, data: { reminder24Sent: false } }); throw error }
          }
        } else if (hoursLeft <= 2 && hoursLeft > 0 && !lead.reminder2Sent) {
          const claimed = await prisma.lead.updateMany({ where: { id: lead.id, reminder2Sent: false, bookingStatus: { in: ['PENDING', 'CONFIRMED'] } }, data: { reminder2Sent: true } })
          if (claimed.count) {
            try {
              await retryTelegram(() => telegramApi.sendMessage(telegramChatId, '⏰ До визита осталось 2 часа.'))
              if (addressMessage) await retryTelegram(() => telegramApi.sendMessage(telegramChatId, addressMessage))
            }
            catch (error) { await prisma.lead.updateMany({ where: { id: lead.id }, data: { reminder2Sent: false } }); throw error }
          }
        }

        if (!lead.review && isReviewRequestEligible({
          bookingStatus: lead.bookingStatus,
          status: lead.status,
          appointmentSlot: lead.appointmentSlot,
          durationMinutes: lead.durationMinutes,
          reviewRequestedAt: lead.reviewRequestedAt,
          telegramChatId,
        }, new Date(now))) {
          const claimedAt = new Date(now)
          const claimed = await prisma.lead.updateMany({
            where: { id: lead.id, reviewRequestedAt: null, appointmentSlot: lead.appointmentSlot, OR: [{ bookingStatus: 'CONFIRMED' }, { status: 'IN_WORK' }] },
            data: { reviewRequestedAt: claimedAt },
          })
          if (claimed.count) {
            const keyboard = new InlineKeyboard().text('Оставить отзыв', `review:${lead.id}`)
            try {
              const appointment = formatRussianDateTime(lead.appointmentSlot)
              await retryTelegram(() => telegramApi.sendMessage(telegramChatId, `💖 Спасибо за визит${appointment ? ` ${appointment.date}` : ''}! Будем благодарны, если вы поделитесь впечатлениями.`, { reply_markup: keyboard }))
            } catch (error) {
              await prisma.lead.updateMany({ where: { id: lead.id, reviewRequestedAt: claimedAt }, data: { reviewRequestedAt: null } })
              console.error(`Could not send review request for booking ${lead.id}`, error)
            }
          }
        }
      })
    }
    }, { timezone: 'Europe/Moscow' })
  }

  instance.callbackQuery(/^review:(.+)$/, async (ctx) => {
    const leadId = ctx.match[1]
    const booking = await prisma.lead.findFirst({ where: { id: leadId }, include: { client: true, review: true } })
    if (!booking?.client || booking.client.telegramChatId !== String(ctx.callbackQuery.from.id) || !booking.reviewRequestedAt) {
      return ctx.answerCallbackQuery({ text: '⚠️ Запрос отзыва недоступен.' })
    }
    if (booking.review) return ctx.answerCallbackQuery({ text: '✅ Отзыв по этому визиту уже получен.' })

    await tenantContext.run(booking.siteId, () => prisma.telegramReviewState.upsert({
      where: { siteId_telegramChatId: { siteId: booking.siteId, telegramChatId: booking.client!.telegramChatId! } },
      create: { siteId: booking.siteId, telegramChatId: booking.client!.telegramChatId!, leadId: booking.id },
      update: { leadId: booking.id },
    }))
    await ctx.answerCallbackQuery({ text: '💬 Напишите отзыв сообщением в этот чат.' })
    await ctx.reply('💬 Расскажите, пожалуйста, как прошёл визит. Отзыв появится на сайте после проверки мастером.')
  })

  instance.on('message:text', async (ctx) => {
    if (ctx.message.text.startsWith('/')) return
    const telegramChatId = String(ctx.chat.id)
    const state = await prisma.telegramReviewState.findFirst({ where: { telegramChatId } })
    if (!state) return

    const body = ctx.message.text.trim()
    if (!body || body.length > 2000) return ctx.reply('⚠️ Отзыв должен содержать от 1 до 2000 символов.')
    const result = await tenantContext.run(state.siteId, async () => {
      const current = await prisma.telegramReviewState.findFirst({
        where: { id: state.id },
        include: { lead: { include: { client: true, review: true } } },
      })
      if (!current || current.lead.client?.telegramChatId !== telegramChatId) return 'unavailable'
      if (current.lead.review) {
        await prisma.telegramReviewState.deleteMany({ where: { id: current.id } })
        return 'duplicate'
      }

      try {
        return await prisma.$transaction(async (tx) => {
          const claimed = await tx.telegramReviewState.deleteMany({ where: { id: current.id } })
          if (!claimed.count) return 'duplicate'
          await tx.review.create({
            data: {
              siteId: current.siteId,
              leadId: current.leadId,
              name: current.lead.name,
              body,
              service: current.lead.service,
              visitAt: current.lead.appointmentSlot ? moscowDateTime(current.lead.appointmentSlot) : null,
              status: 'PENDING',
            },
          })
          return 'saved'
        })
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return 'duplicate'
        throw error
      }
    })
    if (result === 'saved') await ctx.reply('💖 Спасибо за отзыв! Он отправлен мастеру на проверку.')
    else if (result === 'duplicate') await ctx.reply('✅ Спасибо! Отзыв по этому визиту уже получен.')
  })

  instance.callbackQuery(/^visit:(confirm|cancel):(.+)$/, async (ctx) => {
    const [, action, id] = ctx.match
    const booking = await prisma.lead.findFirst({ where: { id }, include: { client: true } })
    if (!booking || booking.client?.telegramChatId !== String(ctx.callbackQuery.from.id)) return ctx.answerCallbackQuery({ text: '⚠️ Запись не найдена.' })
    await tenantContext.run(booking.siteId, async () => {
      if (action === 'cancel') {
        await prisma.lead.updateMany({ where: { id }, data: { bookingStatus: 'CANCELLED', status: 'REJECTED' } })
      } else await prisma.lead.updateMany({ where: { id }, data: { bookingStatus: 'CONFIRMED' } })
    })
    if (action === 'cancel') void notifyBooking(booking.id, 'updated').catch((error) => console.error('Could not notify site owner about client cancellation', error))
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() })
    await ctx.answerCallbackQuery({ text: action === 'cancel' ? '❌ Запись отменена.' : '✅ Спасибо, ждём вас!' })
  })

}

const isServerlessRuntime = Boolean(process.env.VERCEL) && process.env.VERCEL_CONTAINER !== 'true'

function getTelegramWebhookSecret(siteId: string) {
  return createHmac('sha256', process.env.JWT_SECRET || 'telegram-webhook')
    .update(siteId)
    .digest('hex')
    .slice(0, 64)
}

function getTelegramPublicBaseUrl() {
  const configured = process.env.SITE_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  const siteDomain = process.env.SITE_DOMAIN?.trim()
  if (process.env.NODE_ENV === 'production' && siteDomain && siteDomain !== 'localhost') return `https://${siteDomain}`
  return null
}

export async function restartBot(nextToken: string, validatedUsername?: string, siteId?: string) {
  if (bot) { try { await bot.stop() } catch {} }
  bot = undefined
  if (!nextToken) {
    username = process.env.BOT_USERNAME?.replace(/^@/, '')
    return
  }
  const instance = new Bot(nextToken)
  configureBot(instance)
  try {
    username = validatedUsername ?? await validateTelegramBotToken(nextToken)
  } catch {
    throw new TelegramApiError()
  }
  if (isServerlessRuntime) {
    const baseUrl = getTelegramPublicBaseUrl()
    if (siteId && baseUrl) {
      try {
        await instance.api.setWebhook(`${baseUrl}/api/telegram/webhook/${encodeURIComponent(siteId)}`, {
          secret_token: getTelegramWebhookSecret(siteId),
        })
      } catch {
        throw new TelegramApiError()
      }
    }
    return
  }
  bot = instance
  void instance.start().catch(() => {
    console.error('Telegram bot polling failed')
    if (bot === instance) bot = undefined
  })
}

export async function handleTelegramWebhook(siteId: string, request: Request, response: Response) {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, telegramBotToken: true } })
  const botToken = site?.telegramBotToken || token
  if (!site || !botToken) return response.sendStatus(404)
  const instance = new Bot(botToken)
  configureBot(instance)
  const handler = webhookCallback(instance, 'express', { secretToken: getTelegramWebhookSecret(site.id) })
  return handler(request, response)
}

export async function sendTelegramAdminMessage(siteId: string, message: string) {
  const site = await prisma.site.findUniqueOrThrow({ where: { id: siteId }, select: { telegramBotToken: true, telegramAdminChatId: true } })
  const botToken = site.telegramBotToken || token
  if (!botToken || !site.telegramAdminChatId || !/^\d+$/.test(site.telegramAdminChatId)) throw new TelegramApiError()
  try {
    const sender = new Bot(botToken, { client: { baseFetchConfig: { signal: AbortSignal.timeout(10_000) } } })
    await retryTelegram(() => sender.api.sendMessage(site.telegramAdminChatId!, message, { link_preview_options: { is_disabled: true } }))
  } catch {
    throw new TelegramApiError()
  }
}

if (!isServerlessRuntime) {
  void prisma.site.findFirst({ select: { telegramBotToken: true } }).then((site) => restartBot(site?.telegramBotToken || token || '')).catch(() => console.error('Telegram bot failed to start'))
}
export function getTelegramBotUsername() { return username }

export async function runRetentionJob() {
  const sites = await prisma.site.findMany()
  for (const site of sites) {
    const botToken = site.telegramBotToken || token
    if (!botToken) continue
    const sender = bot ?? new Bot(botToken, { client: { baseFetchConfig: { signal: AbortSignal.timeout(10_000) } } })
    await tenantContext.run(site.id, async () => {
      const settings = site.nicheSettings as { retentionDays?: number }
      const days = Number(settings.retentionDays) || 21
      const from = new Date(Date.now() - (days + 1) * 86_400_000)
      const until = new Date(Date.now() - days * 86_400_000)
      const clients = await prisma.client.findMany({ where: { telegramChatId: { not: null }, lastVisitDate: { gte: from, lt: until }, lastRetentionNotifiedAt: null } })
      for (const client of clients) {
        const upcoming = await prisma.lead.count({ where: { clientId: client.id, bookingStatus: { in: ['PENDING', 'CONFIRMED'] }, appointmentSlot: { gte: new Date().toISOString().slice(0, 16) } } })
        if (upcoming) continue
        const link = `https://${site.domain}`
        await sender.api.sendMessage(client.telegramChatId!, `💅 После вашего визита прошло ${days} дней. Пора обновить покрытие!\n🔗 Записаться можно здесь: ${link}`)
        await prisma.client.update({ where: { id: client.id }, data: { lastRetentionNotifiedAt: new Date() } })
      }
    })
  }
}

export function startRetentionJob() {
  if (isServerlessRuntime) return
  cron.schedule('10 10 * * *', () => {
    void runRetentionJob().catch((error) => console.error('Retention job failed', error))
  }, { timezone: 'Europe/Moscow' })
}
