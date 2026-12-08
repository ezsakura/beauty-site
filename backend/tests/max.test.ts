import assert from 'node:assert/strict'
import test from 'node:test'
import { getMaxBotStartedData, getMaxConnectionUrl, MaxApiError, validateMaxBotToken } from '../src/max.js'

test('MAX bot_started deep links provide the user ID and one-time payload', () => {
  assert.deepEqual(getMaxBotStartedData({
    update_type: 'bot_started',
    user: { user_id: 12345 },
    payload: 'single-use-link-token',
  }), { userId: '12345', payload: 'single-use-link-token' })
})

test('MAX event parsing ignores unrelated or incomplete updates', () => {
  assert.equal(getMaxBotStartedData({ update_type: 'message_created', payload: 'token' }), null)
  assert.equal(getMaxBotStartedData({ update_type: 'bot_started', user: { user_id: 12345 } }), null)
  assert.equal(getMaxBotStartedData(null), null)
})

test('MAX bot validation reads bot details using the Authorization token', async () => {
  const originalFetch = globalThis.fetch
  let requestUrl = ''
  let authorization = ''
  globalThis.fetch = async (input, init) => {
    requestUrl = String(input)
    authorization = new Headers(init?.headers).get('Authorization') ?? ''
    return new Response(JSON.stringify({ username: '@studio_bot', name: 'Studio bot' }), { status: 200 })
  }

  try {
    assert.deepEqual(await validateMaxBotToken('secret-token'), { username: 'studio_bot', name: 'Studio bot' })
    assert.equal(requestUrl, 'https://platform-api2.max.ru/me')
    assert.equal(authorization, 'secret-token')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('MAX connection URL includes the one-time start payload', () => {
  assert.equal(getMaxConnectionUrl('studio_bot', 'single-use-token'), 'https://max.ru/studio_bot?start=single-use-token')
})

test('MAX bot validation rejects tokens the API does not accept', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 })

  try {
    await assert.rejects(validateMaxBotToken('invalid-token'), (error) => {
      assert.ok(error instanceof MaxApiError)
      assert.equal(error.status, 400)
      assert.match(error.message, /MAX не принял токен/)
      return true
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})
