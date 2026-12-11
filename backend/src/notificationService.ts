import { Bot, InlineKeyboard } from 'grammy'
import { prisma } from './db.js'
import { sendMaxMessage } from './max.js'
import { formatRussianDateTime } from './telegramFormatting.js'

type NotificationEvent = 'created' | 'updated'

const statusNames: Record<string, string> = {
  NEW: 'Новая',
  IN_WORK: 'В работе',
  REJECTED: 'Отклонена',
  COMPLETED: 'Завершена',
}

function retryTelegram<T>(send: () => Promise<T>) {
  return (async () => {
    for (let attempt = 0; ; attempt += 1) {
      try { return await send() }
      catch (error) {
        if (attempt >= 2) throw error
        await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
      }
    }
  })()
}

export async function notifyBooking(bookingId: string, event: NotificationEvent = 'created') {
  const booking = await prisma.lead.findFirst({ where: { id: bookingId }, include: { client: true } })
  if (!booking) return
  const site = await prisma.site.findUnique({
    where: { id: booking.siteId },
    select: { telegramAdminChatId: true, telegramBotToken: true, maxAdminUserId: true, maxBotToken: true },
  })
  if (!site) return

  const appointment = formatRussianDateTime(booking.appointmentSlot)
  const text = [
    event === 'created' ? '✨ НОВАЯ ЗАПИСЬ' : '🔔 ИЗМЕНЕНИЕ ЗАЯВКИ',
    '━━━━━━━━━━━━━━━━━━',
    `👤 ${booking.name}`,
    `📞 ${booking.phone}`,
    booking.telegramUsername ? `✈️ Telegram: ${booking.telegramUsername}` : '',
    booking.maxUsername ? `💬 MAX: ${booking.maxUsername}` : '',
    '',
    `💅 Услуга: ${booking.service}`,
    appointment ? `🕒 Время: ${appointment.time}\n📅 Дата: ${appointment.date}` : '🗓️ Дата и время не указаны',
    booking.totalPrice ? `💰 Стоимость: ${booking.totalPrice} ₽` : '',
    booking.priceChangeReason ? `📝 Изменение стоимости: ${booking.priceChangeReason}` : '',
    booking.discountPercent ? `🎁 Скидка ${booking.discountPercent}% · новый клиент` : '',
    booking.client?.notes ? `📝 Заметки: ${booking.client.notes}` : '',
    event === 'updated' ? `📌 Статус: ${statusNames[booking.status] ?? booking.status}` : '',
  ].filter(Boolean).join('\n')
  const sends: Array<{ channel: string; send: () => Promise<unknown> }> = []

  if (site.telegramAdminChatId) {
    sends.push({
      channel: 'Telegram',
      send: async () => {
        const token = site.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN
        if (!token) throw new Error('Telegram notification token is not configured')
        const api = new Bot(token).api
        const keyboard = event === 'created'
          ? new InlineKeyboard().text('✅ Подтвердить', `booking:confirm:${booking.id}`).text('❌ Отменить', `booking:cancel:${booking.id}`).row().text('✏️ Перенести', `booking:reschedule:${booking.id}`)
          : undefined
        await retryTelegram(() => api.sendMessage(site.telegramAdminChatId!, text, keyboard ? { reply_markup: keyboard } : undefined))
      },
    })
  }

  if (site.maxAdminUserId) {
    sends.push({
      channel: 'MAX',
      send: () => {
        const token = site.maxBotToken || process.env.MAX_BOT_TOKEN
        if (!token) throw new Error('MAX notification token is not configured')
        return sendMaxMessage(token, site.maxAdminUserId!, text)
      },
    })
  }

  const results = await Promise.allSettled(sends.map(({ send }) => send()))
  const failures = results.flatMap((result, index) => result.status === 'rejected' ? [sends[index].channel] : [])
  if (failures.length) throw new Error(`Notification delivery failed for booking ${bookingId}: ${failures.join(', ')}`)
}
