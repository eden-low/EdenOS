import { afterEach, expect, it, vi } from 'vitest'
import { checkReceiptAccess, loadTrialReceipt } from './receiptAccess'
import { receiptResponseEvidence } from '../ocr/receiptRecognition'

const { auth, hash } = vi.hoisted(() => ({
  auth: { currentUser: { uid: 'owner', isAnonymous: false, getIdToken: async () => 'test' } },
  hash: vi.fn(),
}))
vi.mock('../lib/firebase', () => ({ firebaseInitialization: { status: 'ready', services: { auth } } }))
vi.mock('../pwa/stagingBuildInfo', () => ({ stagingBuildInfo: { schema: 1, sha: 'test' } }))
vi.mock('../ocr/receiptSelectionKey', () => ({ receiptSelectionKey: hash }))
const signal = () => new AbortController().signal
const ready = () => ({ eligible: true, trial: 'ready', expiresAt: Date.now() + 60000, sampleBase64: btoa('a'.repeat(38273)) })
afterEach(() => { vi.unstubAllGlobals(); hash.mockReset() })

it('requests a non-cacheable sample only, rechecks the digest and never posts it', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(ready()))
  vi.stubGlobal('fetch', fetch)
  hash.mockResolvedValueOnce('invalid')
  expect((await loadTrialReceipt('owner', signal())).sample).toBeUndefined()
  hash.mockResolvedValueOnce('09e263c3180bb7939acdf610cab3c68edd65629232cd34dab0b587e05318ea2c')
  expect((await loadTrialReceipt('owner', signal())).sample).toMatchObject({ size: 38273, type: 'image/png' })
  expect(fetch).toHaveBeenCalledTimes(2)
  for (const [url, init] of fetch.mock.calls) {
    expect(url).toBe('/.netlify/functions/receipt-eligibility')
    expect(init).toMatchObject({ cache: 'no-store', redirect: 'error', headers: { 'X-EdenOS-Sample': 'phase441-a' } })
    expect(init.method ?? 'GET').toBe('GET')
    expect(init.body).toBeUndefined()
  }
})

it('discards even an exact sample if the account changes while hashing', async () => {
  const original = auth.currentUser
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(ready())))
  hash.mockImplementationOnce(() => {
    auth.currentUser = { ...original, uid: 'different' }
    return '09e263c3180bb7939acdf610cab3c68edd65629232cd34dab0b587e05318ea2c'
  })
  try {
    await expect(loadTrialReceipt('owner', signal())).resolves.toEqual({ eligible: false })
    expect(hash).toHaveBeenCalledOnce()
  } finally { auth.currentUser = original }
})

it.each(['used', 'expired'])('observes a closed trial (%s) without inferring a model request', async trial => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ eligible: false, trial }, { status: 403 })))
  const observe = vi.fn()
  await expect(checkReceiptAccess('owner', signal(), observe)).resolves.toBe(false)
  expect(observe.mock.calls).toEqual([[{ eligibility: true, trial }]])
})

it('does not infer admission from HTTP success, gateway failure, response content or invalid headers', () => {
  for (const status of [200, 504]) {
    const r = Response.json({ admitted: true }, { status, headers: {
      'X-EdenOS-Admission': 'success', 'X-EdenOS-Correlation': 'sensitive-free-text',
    } })
    expect(receiptResponseEvidence(r)).toEqual({ sent: true, http: status })
  }
  expect(receiptResponseEvidence(new Response(null, { status: 504, headers: {
    'X-EdenOS-Admission': 'accepted', 'X-EdenOS-Correlation': '01234567-89ab-4cde-8abc-0123456789ab',
  } }))).toEqual({ sent: true, http: 504, admission: 'Accepted', correlation: '01234567' })
})
