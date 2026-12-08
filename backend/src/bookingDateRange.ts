function formatMoscowDate(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

function addCalendarMonth(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  const nextMonthStart = new Date(Date.UTC(year, month, 1))
  const lastDay = new Date(Date.UTC(nextMonthStart.getUTCFullYear(), nextMonthStart.getUTCMonth() + 1, 0)).getUTCDate()
  nextMonthStart.setUTCDate(Math.min(day, lastDay))
  return nextMonthStart.toISOString().slice(0, 10)
}

export function getBookingDateRange(now = new Date()): { min: string; max: string } {
  const min = formatMoscowDate(now)
  return { min, max: addCalendarMonth(min) }
}

export function isBookingDateInRange(date: string, now = new Date()): boolean {
  const { min, max } = getBookingDateRange(now)
  return date >= min && date <= max
}
