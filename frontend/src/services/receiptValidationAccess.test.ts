import { afterEach, expect, it, vi } from 'vitest'
import { checkReceiptAccess, receiptValidation } from './receiptAccess'

vi.mock('../pwa/stagingBuildInfo', () => ({ stagingBuildInfo: { schema: 1, sha: 'a'.repeat(40) } }))
vi.mock('../lib/firebase', () => ({ firebaseInitialization: { status: 'ready', services: { auth: {
  currentUser: { uid: 'synthetic', isAnonymous: false, getIdToken: async () => 'test' },
} } } }))
afterEach(() => vi.unstubAllGlobals())

it('understands old held responses without authorizing a send or inventing a recovery reference', async () => {
  const signal = new AbortController().signal
  const validation = { state: 'held', approved: 0, used: 1, expiresAt: Date.now() + 30000 }
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ eligible: true, validation })))
  const status = await receiptValidation('synthetic', signal, 'status')
  expect(status.failureRef).toBeUndefined()
  expect(await checkReceiptAccess('synthetic', signal, undefined, 1)).toBe(false)
  validation.state = 'ready'
  expect(await checkReceiptAccess('synthetic', signal, undefined, 1)).toBe(false)
  validation.approved = 1
  expect(await checkReceiptAccess('synthetic', signal, undefined, 1)).toBe(true)
})

it('sends no image in a disposition and uses reviewed, never passed, for next eligibility', async () => {
  const signal = new AbortController().signal
  const validation = { state: 'ready', approved: 0, used: 1, reviewed: 1, failed: 1, expiresAt: Date.now() + 30000 }
  const fetch = vi.fn(async (_path: string, _init: RequestInit) => Response.json({ eligible: true, validation }))
  vi.stubGlobal('fetch', fetch)
  const ref = 'a'.repeat(64)
  await receiptValidation('synthetic', signal, 'review-failed', ref)
  const [path, init] = fetch.mock.calls[0]
  expect(path).toBe('/.netlify/functions/receipt-eligibility')
  expect(init.body).toBe('quality-miss-confirmed:' + ref)
  expect(init.cache).toBe('no-store')
  expect(new Headers(init.headers).get('X-EdenOS-Validation')).toBe('review-failed')
  expect(await checkReceiptAccess('synthetic', signal, undefined, 0)).toBe(false)
  expect(await checkReceiptAccess('synthetic', signal, undefined, 1)).toBe(true)
  validation.failed = 0
  expect(await checkReceiptAccess('synthetic', signal, undefined, 1)).toBe(false)
})
