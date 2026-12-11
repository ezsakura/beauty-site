import assert from 'node:assert/strict'
import test from 'node:test'
import { buildFinanceReport } from '../src/financeAnalytics.js'

test('aggregates completed bookings using saved totals and excludes cancellations', () => {
  const report = buildFinanceReport(2026, 12, [
    { appointmentSlot: '2026-12-03T10:30', bookingStatus: 'COMPLETED', status: 'COMPLETED', service: 'Маникюр', serviceIds: ['manicure'], totalPrice: '1500.00', estimate: null },
    { appointmentSlot: '2026-12-08T11:00', bookingStatus: 'CONFIRMED', status: 'IN_WORK', service: 'Маникюр', serviceIds: ['manicure'], totalPrice: '1000.00', estimate: null },
    { appointmentSlot: '2026-12-03T11:00', bookingStatus: 'CANCELLED', status: 'REJECTED', service: 'Маникюр', serviceIds: ['manicure'], totalPrice: '900.00', estimate: null },
    { appointmentSlot: '2026-12-04T12:00', bookingStatus: 'PENDING', status: 'NEW', service: 'Маникюр', serviceIds: ['manicure'], totalPrice: '800.00', estimate: null },
    { appointmentSlot: '2026-11-30T12:00', bookingStatus: 'COMPLETED', status: 'COMPLETED', service: 'Маникюр', serviceIds: ['manicure'], totalPrice: '700.00', estimate: null },
  ], [{ id: 'manicure', title: 'Маникюр', price: 1200 }])

  assert.equal(report.revenue, 2500)
  assert.equal(report.bookingCount, 2)
  assert.equal(report.averageCheck, 1250)
  assert.deepEqual(report.peakDay, { day: 3, revenue: 1500, bookings: 1 })
  assert.equal(report.daily.length, 31)
  assert.deepEqual(report.services, [{ title: 'Маникюр', bookings: 2, revenue: 2500, sharePercent: 100 }])
})

test('uses catalog prices as a fallback and splits a saved total by service value', () => {
  const report = buildFinanceReport(2024, 2, [
    { appointmentSlot: '2024-02-29T14:00', bookingStatus: 'COMPLETED', status: 'IN_WORK', service: 'Маникюр, Дизайн', serviceIds: ['manicure', 'design'], totalPrice: '900.00', estimate: null },
    { appointmentSlot: '2024-02-29T15:00', bookingStatus: 'COMPLETED', status: 'COMPLETED', service: 'Маникюр', serviceIds: ['manicure'], totalPrice: null, estimate: null },
  ], [
    { id: 'manicure', title: 'Маникюр', price: 600 },
    { id: 'design', title: 'Дизайн', price: 300 },
  ])

  assert.equal(report.period.days, 29)
  assert.equal(report.revenue, 1500)
  assert.equal(report.bookingCount, 2)
  assert.deepEqual(report.services, [
    { title: 'Маникюр', bookings: 2, revenue: 1200, sharePercent: 66.67 },
    { title: 'Дизайн', bookings: 1, revenue: 300, sharePercent: 33.33 },
  ])
  assert.deepEqual(report.byWeekday[3], { weekday: 3, bookings: 2 })
  assert.deepEqual(report.byHour[14], { hour: 14, bookings: 1 })
})

test('returns zeroed daily metrics when the month has no completed bookings', () => {
  const report = buildFinanceReport(2026, 1, [], [])

  assert.equal(report.revenue, 0)
  assert.equal(report.averageCheck, 0)
  assert.equal(report.peakDay, null)
  assert.equal(report.peakBookingsDay, null)
  assert.equal(report.daily.length, 31)
  assert.equal(report.services.length, 0)
})

test('adds monthly expenses, category totals and a daily expense comparison', () => {
  const report = buildFinanceReport(2026, 12, [
    { appointmentSlot: '2026-12-03T10:30', bookingStatus: 'COMPLETED', status: 'COMPLETED', service: 'Маникюр', serviceIds: ['manicure'], totalPrice: '3000.00', estimate: null },
  ], [{ id: 'manicure', title: 'Маникюр', price: 3000 }], [
    { amount: '1500.50', category: 'Расходники', date: '2026-12-02T12:00:00.000Z' },
    { amount: '500', category: 'Аренда', date: '2026-12-03T12:00:00.000Z' },
    { amount: '499.50', category: 'Расходники', date: '2026-12-03T12:00:00.000Z' },
  ])

  assert.equal(report.totalExpenses, 2500)
  assert.equal(report.netProfit, 500)
  assert.deepEqual(report.expensesByCategory, [
    { category: 'Расходники', amount: 2000 },
    { category: 'Аренда', amount: 500 },
  ])
  assert.deepEqual(report.dailyExpenses[0], { day: 1, expenses: 0 })
  assert.deepEqual(report.dailyExpenses[1], { day: 2, expenses: 1500.5 })
  assert.deepEqual(report.dailyExpenses[2], { day: 3, expenses: 999.5 })
})
