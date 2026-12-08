const reviewDelayMilliseconds = 30 * 60_000

type ReviewBookingState = {
  bookingStatus: string
  status: string
  appointmentSlot: string | null
  durationMinutes: number | null
  reviewRequestedAt: Date | null
  telegramChatId: string | null
}

export function isReviewRequestEligible(booking: ReviewBookingState, now: Date) {
  if (booking.reviewRequestedAt || !booking.telegramChatId || !booking.appointmentSlot) return false
  if (booking.bookingStatus !== 'CONFIRMED' && booking.status !== 'IN_WORK') return false
  if (!booking.durationMinutes || booking.durationMinutes < 1) return false
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(booking.appointmentSlot)) return false

  const startsAt = new Date(`${booking.appointmentSlot}:00+03:00`)
  return Number.isFinite(startsAt.getTime())
    && now.getTime() >= startsAt.getTime() + booking.durationMinutes * 60_000 + reviewDelayMilliseconds
}
