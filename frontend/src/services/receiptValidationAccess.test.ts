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

it.each(['approve', 'review-merchant', 'review-category', 'review-date'] as const)(
  'requires a distinct explicit intent for %s on the original proof', async action => {
    const signal = new AbortController().signal
    const proof = '00000000-0000-4000-8000-000000000000'
    const passed = Number(action === 'approve')
    const validation = { state: 'ready', approved: passed, used: 1, reviewed: 1, failed: 1 - passed, expiresAt: Date.now() + 30000 }
    const fetch = vi.fn(async (_path: string, _init: RequestInit) => Response.json({ eligible: true, validation }))
    vi.stubGlobal('fetch', fetch)
    await receiptValidation('synthetic', signal, action, proof)
    expect(fetch).toHaveBeenCalledOnce()
    const [, request] = fetch.mock.calls[0]
    expect(new Headers(request.headers).get('X-EdenOS-Validation')).toBe(action)
    expect(request.body).toBe((passed ? 'confirm-passed' : action) + ':' + proof)
  })

it('never exposes a blank-review button for a conflicting hold reason', async () => {
  const signal = new AbortController().signal
  const validation = { state: 'held', used: 2, reviewed: 1, failed: 1, approved: 0, expiresAt: Date.now() + 30000,
    withheldRef: 'a'.repeat(64), holdReason: 'withheld' }
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ eligible: true, validation })))
  expect((await receiptValidation('synthetic', signal, 'status')).holdReason).toBe('withheld')
  for (const reason of ['amount-risk', 'direction-risk', 'payment-risk', 'settlement', 'original-required', 'unknown']) {
    validation.holdReason = reason
    await expect(receiptValidation('synthetic', signal, 'status')).rejects.toThrow()
  }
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

it('keeps withholding confirmation distinct from a missing model value and rejects mixed references', async () => {
  const signal = new AbortController().signal
  const ref = 'c'.repeat(64)
  const validation = { state: 'held', approved: 0, used: 2, reviewed: 1, failed: 1,
    withheldRef: ref, failureRef: undefined as string | undefined, expiresAt: Date.now() + 30000 }
  const fetch = vi.fn(async (_path: string, _init: RequestInit) => Response.json({ eligible: true, validation }))
  vi.stubGlobal('fetch', fetch)
  const held = await receiptValidation('synthetic', signal, 'status')
  expect(held.withheldRef).toBe(ref)
  expect(held.failureRef).toBeUndefined()
  expect(await checkReceiptAccess('synthetic', signal, undefined, 2)).toBe(false)
  await receiptValidation('synthetic', signal, 'review-withheld', ref)
  const [, init] = fetch.mock.calls[2]
  expect(init.body).toBe('withheld-checked:' + ref)
  expect(new Headers(init.headers).get('X-EdenOS-Validation')).toBe('review-withheld')
  validation.failureRef = ref
  await expect(receiptValidation('synthetic', signal, 'status')).rejects.toThrow()
})
