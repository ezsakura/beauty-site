import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import { PrismaClient } from '@prisma/client'

const baseUrl = process.env.AUDIT_API_URL ?? 'http://127.0.0.1:3302'
const password = 'AuditPassword_2026'
const prisma = new PrismaClient()
const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', Origin: 'http://localhost:3001' }

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, { ...options, headers: { ...headers, ...options.headers } })
  const body = response.status === 204 ? null : await response.json()
  return { response, body }
}

try {
  const [statusBefore, configBefore] = await Promise.all([request('/setup/status'), request('/config')])
  assert.equal(statusBefore.response.status, 200)
  assert.equal(statusBefore.body.setupRequired, true, 'fresh site must require setup')
  assert.equal(configBefore.body.needsSetup, true)
  assert.equal(configBefore.body.template_type, 'manicure')

  const setup = await request('/setup', { method: 'POST', body: JSON.stringify({
    templateId: 'manicure', username: 'audit_owner', password, telegramBotToken: '',
    studioName: 'Audit Studio', addressInfo: 'Москва', retentionDays: 21,
  }) })
  assert.equal(setup.response.status, 201, JSON.stringify(setup.body))
  const statusAfter = await request('/setup/status')
  assert.equal(statusAfter.body.setupRequired, false)
  const account = await prisma.adminAccount.findFirstOrThrow({ where: { username: 'audit_owner' } })
  assert.notEqual(account.passwordHash, password)
  assert.equal(await bcrypt.compare(password, account.passwordHash), true)

  const login = await request('/admin/login', { method: 'POST', body: JSON.stringify({ username: 'audit_owner', password }) })
  assert.equal(login.response.status, 200)
  const cookie = login.response.headers.get('set-cookie')?.split(';')[0]
  assert.ok(cookie, 'admin login must issue a session cookie')
  const authHeaders = { Cookie: cookie }
  const catalog = await request('/site-config')
  const primary = catalog.body.services.find((service) => !service.isAddon)
  const addons = catalog.body.services.filter((service) => service.isAddon).slice(0, 2)
  assert.ok(primary && addons.length === 2)
  const serviceIds = [primary.id, ...addons.map((service) => service.id)]
  const expectedPrice = [primary, ...addons].reduce((sum, service) => sum + Number(service.price), 0)
  const expectedDuration = [primary, ...addons].reduce((sum, service) => sum + service.durationMinutes, 0)
  const date = '2027-01-04'
  const slotQuery = `/slots?date=${date}&serviceIds=${serviceIds.join(',')}`
  const slots = await request(slotQuery)
  assert.equal(slots.response.status, 200)
  assert.equal(slots.body.durationMinutes, expectedDuration)
  assert.equal(slots.body.price, expectedPrice)
  assert.ok(slots.body.times.every((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + expectedDuration <= 20 * 60), 'slots must end within working hours')
  assert.ok(!slots.body.times.includes('19:00'))

  const payload = (time) => JSON.stringify({ name: 'Тестовый клиент', phone: '+7 (900) 123-45-67', serviceIds, date, time, notes: 'Пожелание для теста', consent: true })
  const concurrent = await Promise.all(['10:00', '10:30'].map((time) => request('/bookings', { method: 'POST', body: payload(time) })))
  assert.equal(concurrent.filter((result) => result.response.status === 201).length, 1, `overlapping concurrent bookings must serialize: ${JSON.stringify(concurrent.map((result) => ({ status: result.response.status, body: result.body })))}`)
  assert.equal(concurrent.filter((result) => result.response.status === 409).length, 1)
  const concurrentWinner = concurrent.find((result) => result.response.status === 201)
  const releaseConcurrent = await request(`/admin/leads/${concurrentWinner.body.booking.id}/status`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({ status: 'REJECTED' }) })
  assert.equal(releaseConcurrent.response.status, 200)
  const firstBooking = await request('/bookings', { method: 'POST', body: payload('10:00') })
  assert.equal(firstBooking.response.status, 201, JSON.stringify(firstBooking.body))
  const afterBooking = await request(slotQuery)
  assert.ok(!afterBooking.body.times.includes('10:00'), 'pending booking must reserve the requested start')
  const duplicate = await request('/bookings', { method: 'POST', body: payload('10:00') })
  assert.equal(duplicate.response.status, 409)

  const blocked = await request('/admin/blocked-slots', { method: 'POST', headers: authHeaders, body: JSON.stringify({ startsAt: `${date}T11:00:00.000Z`, endsAt: `${date}T12:00:00.000Z`, reason: 'audit' }) })
  assert.equal(blocked.response.status, 201)
  const afterBlock = await request(slotQuery)
  assert.ok(!afterBlock.body.times.includes('14:00'), 'manual blocking must remove overlapping slots')

  const rejected = await request(`/admin/leads/${firstBooking.body.booking.id}/status`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({ status: 'REJECTED' }) })
  assert.equal(rejected.response.status, 200)
  const afterCancel = await request(slotQuery)
  assert.ok(afterCancel.body.times.includes('10:00'), 'cancelled booking must release the slot')

  const repeatedBooking = await request('/bookings', { method: 'POST', body: payload('10:00') })
  assert.equal(repeatedBooking.response.status, 201)
  const clients = await request('/admin/clients', { headers: authHeaders })
  assert.equal(clients.body.length, 1, 'repeat bookings must reuse the phone-number CRM record')
  const clientId = clients.body[0].id
  assert.equal(clients.body[0].leads.length, 3)
  const note = await request(`/admin/clients/${clientId}`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({ notes: 'Предпочитает короткую длину' }) })
  assert.equal(note.body.notes, 'Предпочитает короткую длину')

  const removedStatus = await request(`/admin/leads/${repeatedBooking.body.booking.id}/status`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({ status: 'UNDER_REVIEW' }) })
  assert.equal(removedStatus.response.status, 400, 'removed application status must not be accepted')
  const accepted = await request(`/admin/leads/${repeatedBooking.body.booking.id}/status`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({ status: 'IN_WORK' }) })
  assert.equal(accepted.response.status, 200, JSON.stringify(accepted.body))
  const completed = await request(`/admin/leads/${repeatedBooking.body.booking.id}/status`, { method: 'PATCH', headers: authHeaders, body: JSON.stringify({ status: 'COMPLETED', completedWork: { title: 'Визит', description: 'Проверочный завершённый визит', location: 'Москва', duration: '1 час', price: null, imageUrl: 'https://example.com/audit.jpg' } }) })
  assert.equal(completed.response.status, 200, JSON.stringify(completed.body))
  const clientAfterVisit = await prisma.client.findUniqueOrThrow({ where: { id: clientId } })
  assert.equal(Number(clientAfterVisit.totalSpent), expectedPrice)
  assert.ok(clientAfterVisit.lastVisitDate instanceof Date)
  assert.equal(clientAfterVisit.notes, 'Предпочитает короткую длину')

  const updatedConfig = await request('/config')
  assert.equal(updatedConfig.body.needsSetup, false)
  console.log('API audit passed: setup/config, password hashing, duration/pricing, working-hour bounds, booking conflicts/cancellation, CRM deduplication/notes/visit totals.')
} finally {
  await prisma.$disconnect()
}
