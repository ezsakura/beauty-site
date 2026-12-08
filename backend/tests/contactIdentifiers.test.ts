import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeMaxContact, normalizeTelegramContact } from '../src/contactIdentifiers.js'

test('Telegram usernames and supported profile URLs normalize to @username', () => {
  for (const value of ['Studio_User', '@Studio_User', 't.me/Studio_User', 'https://t.me/Studio_User']) {
    assert.equal(normalizeTelegramContact(value), '@studio_user')
  }
})

test('Telegram identifiers reject malformed usernames and non-profile URLs', () => {
  for (const value of ['студия_мейк', 'abc', 'studio user', '1studio', 'https://t.me/studio_user?start=x', 'https://evil.example/studio_user']) {
    assert.equal(normalizeTelegramContact(value), null, value)
  }
})

test('MAX usernames, profile URLs, and phone numbers normalize to stable contacts', () => {
  assert.equal(normalizeMaxContact('@Studio_1'), '@studio_1')
  assert.equal(normalizeMaxContact('max.ru/Studio_1'), '@studio_1')
  assert.equal(normalizeMaxContact('https://max.ru/Studio_1'), '@studio_1')
  assert.equal(normalizeMaxContact('+7 (999) 123-45-67'), '+79991234567')
})

test('MAX rejects malformed usernames, URLs, and phone numbers', () => {
  for (const value of ['abc', 'hello world', 'max.ru/a/b', 'https://max.ru/name?x=1', '+7 (999) abc-45-67', '0000']) {
    assert.equal(normalizeMaxContact(value), null, value)
  }
})
