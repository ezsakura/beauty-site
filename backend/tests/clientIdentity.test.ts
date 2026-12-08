import assert from 'node:assert/strict'
import test from 'node:test'
import { groupClientsByIdentity, normalizeMaxIdentity, normalizePhone, normalizeTelegramUsername } from '../src/clientIdentity.js'

test('Russian phone spellings 8 and +7 produce one client phone', () => {
  assert.equal(normalizePhone('8 (927) 999-59-75'), '+79279995975')
  assert.equal(normalizePhone('+7 927 999 59 75'), '+79279995975')
  assert.equal(normalizePhone(null), '')
  assert.equal(normalizePhone(''), '')
})

test('Telegram names ignore case and repeated @ prefixes', () => {
  assert.equal(normalizeTelegramUsername('@@BigIshMot'), 'bigishmot')
})

test('MAX usernames and phone identities normalize for client matching', () => {
  assert.equal(normalizeMaxIdentity('@Studio_User'), 'studio_user')
  assert.equal(normalizeMaxIdentity('+7 (999) 123-45-67'), '+79991234567')
})

test('client history groups records by a shared MAX contact', () => {
  const grouped = groupClientsByIdentity([
    { id: 'first', name: 'Клиент 1', phone: null, telegramUsername: null, maxUsername: '@Studio_User', notes: '', totalSpent: '0', lastVisitDate: null, leads: [] },
    { id: 'repeat', name: 'Клиент 2', phone: null, telegramUsername: null, maxUsername: 'studio_user', notes: '', totalSpent: '0', lastVisitDate: null, leads: [] },
  ])
  assert.equal(grouped.length, 1)
  assert.deepEqual(grouped[0]?.sourceIds, ['first', 'repeat'])
})

test('client history merges names only when phone and Telegram both match', () => {
  const grouped = groupClientsByIdentity([
    { id: 'first', name: 'Костя', phone: '+7 (927) 999-59-75', telegramUsername: '@BigIshMot', notes: 'Первый визит', totalSpent: '1200', lastVisitDate: null, leads: [{ id: 'lead-1', createdAt: '2026-12-01T10:00:00.000Z' }] },
    { id: 'repeat', name: 'Елена', phone: '8 927 999 59 75', telegramUsername: 'bigishmot', notes: '', totalSpent: '800', lastVisitDate: null, leads: [{ id: 'lead-2', createdAt: '2026-12-02T10:00:00.000Z' }] },
    { id: 'other-user', name: 'Костя', phone: '+79279995975', telegramUsername: 'different', notes: '', totalSpent: '0', lastVisitDate: null, leads: [{ id: 'lead-3', createdAt: '2026-12-03T10:00:00.000Z' }] },
    { id: 'other-phone', name: 'Костя', phone: '+79270000000', telegramUsername: 'bigishmot', notes: '', totalSpent: '0', lastVisitDate: null, leads: [{ id: 'lead-4', createdAt: '2026-12-04T10:00:00.000Z' }] },
  ])

  assert.equal(grouped.length, 3)
  const repeat = grouped.find((client) => client.id === 'first')
  assert.equal(repeat?.leads.length, 2)
  assert.deepEqual(repeat?.sourceIds, ['first', 'repeat'])
  assert.equal(repeat?.totalSpent, 2000)
  assert.equal(repeat?.notes, 'Первый визит')
})

test('missing Telegram usernames do not bridge clients with conflicting identities', () => {
  const grouped = groupClientsByIdentity([
    { id: 'known', name: 'Клиент 1', phone: '+79279995975', telegramUsername: 'client_one', notes: '', totalSpent: '0', lastVisitDate: null, leads: [] },
    { id: 'unknown', name: 'Клиент 2', phone: '+79279995975', telegramUsername: null, notes: '', totalSpent: '0', lastVisitDate: null, leads: [] },
    { id: 'other', name: 'Клиент 3', phone: '+79279995975', telegramUsername: 'client_three', notes: '', totalSpent: '0', lastVisitDate: null, leads: [] },
    { id: 'no-contact-a', name: 'Клиент 4', phone: null, telegramUsername: null, notes: '', totalSpent: '0', lastVisitDate: null, leads: [] },
    { id: 'no-contact-b', name: 'Клиент 5', phone: null, telegramUsername: null, notes: '', totalSpent: '0', lastVisitDate: null, leads: [] },
  ])

  assert.equal(grouped.length, 5)
  assert.equal(grouped.find((client) => client.id === 'known')?.sourceIds.length, 1)
  assert.equal(grouped.find((client) => client.id === 'other')?.sourceIds.length, 1)
  assert.equal(grouped.find((client) => client.id === 'unknown')?.sourceIds.length, 1)
  assert.notEqual(grouped.find((client) => client.id === 'no-contact-a')?.id, grouped.find((client) => client.id === 'no-contact-b')?.id)
})

test('a missing Telegram username can share a phone when there is no conflicting identity', () => {
  const grouped = groupClientsByIdentity([
    { id: 'known', name: 'Клиент 1', phone: '+79279995975', telegramUsername: 'client_one', notes: '', totalSpent: '0', lastVisitDate: null, leads: [] },
    { id: 'unknown', name: 'Клиент 1', phone: '+79279995975', telegramUsername: null, notes: '', totalSpent: '0', lastVisitDate: null, leads: [] },
  ])

  assert.equal(grouped.length, 1)
  assert.deepEqual(grouped[0]?.sourceIds, ['known', 'unknown'])
})
