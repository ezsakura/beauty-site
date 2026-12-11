export type FinanceLead = {
  appointmentSlot: string | null
  bookingStatus: string
  estimate: number | null
  service: string
  serviceIds: string[]
  status: string
  totalPrice: number | string | null
}

export type FinanceService = {
  id: string
  price: number | string
  title: string
}

export type FinanceExpense = {
  amount: number | string
  category: string
  date: string | Date
}

export type FinanceReport = {
  period: { month: number; year: number; days: number }
  revenue: number
  totalExpenses: number
  netProfit: number
  bookingCount: number
  averageCheck: number
  peakDay: { day: number; revenue: number; bookings: number } | null
  peakBookingsDay: { day: number; revenue: number; bookings: number } | null
  daily: Array<{ day: number; revenue: number; bookings: number }>
  dailyExpenses: Array<{ day: number; expenses: number }>
  expensesByCategory: Array<{ category: string; amount: number }>
  services: Array<{ title: string; bookings: number; revenue: number; sharePercent: number }>
  byHour: Array<{ hour: number; bookings: number }>
  byWeekday: Array<{ weekday: number; bookings: number }>
}

function roundCurrency(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function parseAppointmentSlot(value: string | null) {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):[0-5]\d$/)
  if (!match) return null
  const slotYear = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  if (month < 1 || month > 12 || day < 1 || day > new Date(slotYear, month, 0).getDate() || hour > 23) return null
  return { year: slotYear, month, day, hour }
}

export function buildFinanceReport(year: number, month: number, leads: FinanceLead[], services: FinanceService[], expenses: FinanceExpense[] = []): FinanceReport {
  const days = new Date(year, month, 0).getDate()
  const daily = Array.from({ length: days }, (_, index) => ({ day: index + 1, revenue: 0, bookings: 0 }))
  const dailyExpenses = Array.from({ length: days }, (_, index) => ({ day: index + 1, expenses: 0 }))
  const expensesByCategory = new Map<string, number>()
  let totalExpenses = 0
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, bookings: 0 }))
  const byWeekday = Array.from({ length: 7 }, (_, weekday) => ({ weekday, bookings: 0 }))
  const servicesById = new Map(services.map((service) => [service.id, service]))
  const serviceTotals = new Map<string, { bookings: number; revenue: number }>()
  let revenue = 0
  let bookingCount = 0
  let serviceSelections = 0

  for (const lead of leads) {
    const isCountableBooking = lead.bookingStatus === 'CONFIRMED' || lead.bookingStatus === 'COMPLETED' || lead.status === 'COMPLETED'
    if (lead.bookingStatus === 'CANCELLED' || !isCountableBooking) continue
    const appointment = parseAppointmentSlot(lead.appointmentSlot)
    if (!appointment || appointment.year !== year || appointment.month !== month || appointment.day > days) continue

    const savedServiceNames = lead.service.split(/\s*,\s*/).map((title) => title.trim()).filter(Boolean)
    const selectedServices = [...new Set(lead.serviceIds)].map((id, index) => (
      servicesById.get(id) ?? { id, title: savedServiceNames[index] ?? id, price: 0 }
    ))
    const serviceNames = selectedServices.length
      ? [...new Map(selectedServices.map((service) => [service.title, service])).values()]
      : [...new Set(savedServiceNames)]
        .map((title) => ({ id: title, title, price: 1 }))

    const savedPrice = lead.totalPrice === null ? Number.NaN : Number(lead.totalPrice)
    const estimatedPrice = lead.estimate === null ? Number.NaN : Number(lead.estimate)
    const catalogPrice = selectedServices.reduce((sum, service) => sum + Number(service.price), 0)
    const bookingRevenue = roundCurrency(Number.isFinite(savedPrice) ? savedPrice : catalogPrice || (Number.isFinite(estimatedPrice) ? estimatedPrice : 0))
    revenue += bookingRevenue
    bookingCount += 1
    daily[appointment.day - 1].revenue += bookingRevenue
    daily[appointment.day - 1].bookings += 1
    byHour[appointment.hour].bookings += 1

    const [yearPart, monthPart, dayPart] = lead.appointmentSlot!.slice(0, 10).split('-').map(Number)
    const weekday = (new Date(Date.UTC(yearPart, monthPart - 1, dayPart)).getUTCDay() + 6) % 7
    byWeekday[weekday].bookings += 1

    if (serviceNames.length) {
      serviceSelections += serviceNames.length
      const weights = serviceNames.map((service) => {
        const price = selectedServices.find((item) => item.title === service.title)
        const weight = price ? Number(price.price) : Number(service.price)
        return Number.isFinite(weight) && weight > 0 ? weight : 0
      })
      const totalWeight = weights.every((weight) => weight > 0) ? weights.reduce((sum, weight) => sum + weight, 0) : 0
      let allocatedRevenue = 0
      serviceNames.forEach((service, index) => {
        const share = index === serviceNames.length - 1
          ? roundCurrency(bookingRevenue - allocatedRevenue)
          : roundCurrency(bookingRevenue * (totalWeight ? weights[index] / totalWeight : 1 / serviceNames.length))
        allocatedRevenue += share
        const current = serviceTotals.get(service.title) ?? { bookings: 0, revenue: 0 }
        current.bookings += 1
        current.revenue += share
        serviceTotals.set(service.title, current)
      })
    }
  }

  for (const expense of expenses) {
    const date = new Date(expense.date)
    if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month) continue
    const amount = roundCurrency(Number(expense.amount))
    if (!Number.isFinite(amount) || amount <= 0) continue
    const day = date.getUTCDate()
    totalExpenses += amount
    dailyExpenses[day - 1].expenses = roundCurrency(dailyExpenses[day - 1].expenses + amount)
    expensesByCategory.set(expense.category, roundCurrency((expensesByCategory.get(expense.category) ?? 0) + amount))
  }

  const roundedDaily = daily.map((item) => ({ ...item, revenue: roundCurrency(item.revenue) }))
  totalExpenses = roundCurrency(totalExpenses)
  const roundedDailyExpenses = dailyExpenses.map((item) => ({ ...item, expenses: roundCurrency(item.expenses) }))
  const peakDay = roundedDaily.reduce<typeof roundedDaily[number] | null>((peak, current) => {
    if (current.bookings === 0) return peak
    if (!peak || current.revenue > peak.revenue || (current.revenue === peak.revenue && current.bookings > peak.bookings)) return current
    return peak
  }, null)
  const peakBookingsDay = roundedDaily.reduce<typeof roundedDaily[number] | null>((peak, current) => {
    if (current.bookings === 0) return peak
    return !peak || current.bookings > peak.bookings || (current.bookings === peak.bookings && current.revenue > peak.revenue) ? current : peak
  }, null)

  return {
    period: { month, year, days },
    revenue: roundCurrency(revenue),
    totalExpenses,
    netProfit: roundCurrency(revenue - totalExpenses),
    bookingCount,
    averageCheck: bookingCount ? roundCurrency(revenue / bookingCount) : 0,
    peakDay,
    peakBookingsDay,
    daily: roundedDaily,
    dailyExpenses: roundedDailyExpenses,
    expensesByCategory: [...expensesByCategory.entries()]
      .map(([category, amount]) => ({ category, amount: roundCurrency(amount) }))
      .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category, 'ru')),
    services: [...serviceTotals.entries()]
      .map(([title, total]) => ({
        title,
        bookings: total.bookings,
        revenue: roundCurrency(total.revenue),
        sharePercent: serviceSelections ? roundCurrency(total.bookings / serviceSelections * 100) : 0,
      }))
      .sort((a, b) => b.bookings - a.bookings || b.revenue - a.revenue || a.title.localeCompare(b.title, 'ru')),
    byHour,
    byWeekday,
  }
}
