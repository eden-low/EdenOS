import { afterEach, expect, it, vi } from 'vitest'
import { checkReceiptAccess } from './receiptAccess'
import { readReceiptImage } from './receiptOcrService'

const { auth } = vi.hoisted(() => ({ auth: { currentUser: { uid: 'alice', isAnonymous: false, getIdToken: async () => 'synthetic' } } }))
vi.mock('../lib/firebase', () => ({ firebaseInitialization: { status: 'ready', services: { auth } } }))
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('sends only a bearer check and refuses an account swap at upload', async () => {
  const fetch = vi.fn(async (_path: string, _options: RequestInit) => Response.json({ eligible: true }))
  vi.stubGlobal('fetch', fetch)
  const signal = new AbortController().signal
  expect(await checkReceiptAccess('bob', signal)).toBe(false)
  expect(await checkReceiptAccess('alice', signal)).toBe(true)
  expect(fetch).toHaveBeenCalledOnce()
  const [path, init] = fetch.mock.calls[0]
  expect(path).toBe('/.netlify/functions/receipt-eligibility')
  expect(init.body).toBeUndefined()
  expect(init.redirect).toBe('error')
  await expect(readReceiptImage(new Blob(), signal, 'retry', 'bob')).rejects.toMatchObject({ code: 'auth' })
  expect(fetch).toHaveBeenCalledOnce()
})

it('fails closed on a missing route or malformed response', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>fallback</html>')))
  expect(await checkReceiptAccess('alice', new AbortController().signal)).toBe(false)
})

it('does not start a late upload after a frozen tab resumes credential refresh', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  let expired = false
  vi.spyOn(auth.currentUser, 'getIdToken').mockImplementationOnce(async () => {
    expired = true
    return 'synthetic'
  })
  await expect(readReceiptImage(new Blob(), undefined, 'retry', 'alice', undefined, () => expired))
    .rejects.toMatchObject({ code: 'ai-timeout' })
  expect(fetch).not.toHaveBeenCalled()
})

it('blocks the upload if Firebase changes while refreshing credentials', async () => {
  const initial = auth.currentUser
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(initial, 'getIdToken').mockImplementationOnce(async () => {
    auth.currentUser = { ...initial, uid: 'bob' }
    return 'synthetic'
  })
  try {
    await expect(readReceiptImage(new Blob(), undefined, 'retry', 'alice')).rejects.toMatchObject({ code: 'auth' })
    expect(fetch).not.toHaveBeenCalled()
  } finally { auth.currentUser = initial }
})
