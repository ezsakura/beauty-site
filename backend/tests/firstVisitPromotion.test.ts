import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateFirstVisitPrice } from '../src/firstVisitPromotion.js'

test('the first-visit promotion discounts only a requested offer for a new client', () => {
  assert.deepEqual(calculateFirstVisitPrice(1200, true, false), {
    totalPrice: 1020,
    discountPercent: 15,
    discountReason: 'FIRST_VISIT',
  })
  assert.deepEqual(calculateFirstVisitPrice(1200, true, true), {
    totalPrice: 1200,
    discountPercent: 0,
    discountReason: null,
  })
  assert.deepEqual(calculateFirstVisitPrice(1200, false, false), {
    totalPrice: 1200,
    discountPercent: 0,
    discountReason: null,
  })
})

test('the first-visit promotion rounds the discounted total to cents', () => {
  assert.equal(calculateFirstVisitPrice(100.01, true, false).totalPrice, 85.01)
})
