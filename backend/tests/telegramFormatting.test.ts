import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatRussianDate, formatRussianDateTime } from '../src/telegramFormatting.js'

test('formats appointment time before Russian-style date', () => {
  assert.deepEqual(formatRussianDateTime('2026-12-07T09:05'), {
    time: '09:05',
    date: '07.12.2026',
  })
})

test('formats client appointment dates and rejects invalid values', () => {
  assert.equal(formatRussianDate('2026-02-28T15:40'), '28.02.2026')
  assert.equal(formatRussianDateTime('2026-02-30T15:40'), null)
  assert.equal(formatRussianDateTime(null), null)
})
