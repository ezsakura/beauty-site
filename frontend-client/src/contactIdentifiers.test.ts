import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeMaxContact, normalizeTelegramContact } from './contactIdentifiers'

test('public form accepts and canonicalizes Telegram username and profile URLs', () => {
  for (const value of ['Studio_User', '@Studio_User', 't.me/Studio_User', 'https://t.me/Studio_User']) {
    assert.equal(normalizeTelegramContact(value), '@studio_user')
  }
  assert.equal(normalizeTelegramContact('студия_мейк'), null)
  assert.equal(normalizeTelegramContact('https://t.me/studio_user?start=x'), null)
})

test('public form accepts MAX usernames, MAX profile URLs, and phone numbers', () => {
  assert.equal(normalizeMaxContact('@Studio_1'), '@studio_1')
  assert.equal(normalizeMaxContact('max.ru/Studio_1'), '@studio_1')
  assert.equal(normalizeMaxContact('+7 (999) 123-45-67'), '+79991234567')
  assert.equal(normalizeMaxContact('bad contact'), null)
})
