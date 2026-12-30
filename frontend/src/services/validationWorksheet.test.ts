import { afterEach, expect, it, vi } from 'vitest'
import { readReceiptImage } from './receiptOcrService'
import { receiptValidation, checkReceiptAccess } from './receiptAccess'

const { auth } = vi.hoisted(() => ({ auth: {
  currentUser: { uid: 'synthetic', isAnonymous: false, getIdToken: async () => 'test' },
} }))
vi.mock('../pwa/stagingBuildInfo', () => ({ stagingBuildInfo: { schema: 1, sha: 'a'.repeat(40) } }))
vi.mock('../lib/firebase', () => ({ firebaseInitialization: { status: 'ready', services: { auth } } }))
afterEach(() => vi.unstubAllGlobals())

const amount = { phase: 'extracted', candidateSen: 1, currency: 'MYR', serverReviewSen: null,
  serverExpenseSen: null, detail: 'number-mismatch' }
const reply = { validationAmount: amount, validationProof: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
  fallbackUsed: false, currency: 'MYR', merchant: null, category: null, receiptDate: null,
  amountIssue: 'ambiguous', amountSen: null }
const read = (onDiagnostic: (value: import('../../shared/validationWindow').ValidationAmount) => void, signal?: AbortSignal) =>
  readReceiptImage(new Blob(['simulated']), signal, { validationIndex: 2, onDiagnostic }, 'synthetic')

it('sends no diagnostic values and never copies an unverified amount to a business field', async () => {
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ...reply,
    validationAmount: { ...amount, unexpected: 'private' } }))
  vi.stubGlobal('fetch', request)
  const diagnostic = vi.fn()
  const candidate = await read(diagnostic)
  expect(diagnostic).toHaveBeenCalledWith(amount)
  expect(Object.keys(diagnostic.mock.calls[0][0]).sort()).toEqual(Object.keys(amount).sort())
  expect(candidate).not.toHaveProperty('validationAmount')
  expect(candidate.amountSen).toBeUndefined()
  const [, init] = request.mock.calls[0]
  expect(init.cache).toBe('no-store')
  expect(new Headers(init.headers).get('X-EdenOS-Amount-View')).toBe('session-only')
  expect([...(init.body as FormData).keys()]).toEqual(['image'])
})

it.each([{ validationProof: undefined }, { fallbackUsed: true }, { validationAmount: undefined },
  { validationAmount: { ...amount, candidateSen: '1' } }, { validationAmount: { ...amount, currency: 'USD' } },
  { validationAmount: { ...amount, serverReviewSen: 1 } }, { validationAmount: { ...amount, phase: 'missing' } }])(
  'hides unbound or inconsistent diagnostics (%j)', async patch => {
    vi.stubGlobal('fetch', async () => Response.json({ ...reply, ...patch }))
    const diagnostic = vi.fn()
    await read(diagnostic)
    expect(diagnostic).not.toHaveBeenCalled()
  })

it('clears a late result after the authenticated session changes', async () => {
  vi.stubGlobal('fetch', async () => {
    auth.currentUser = { ...auth.currentUser }
    return Response.json(reply)
  })
  const diagnostic = vi.fn()
  await expect(read(diagnostic)).rejects.toThrow()
  expect(diagnostic).not.toHaveBeenCalled()
})

it('never treats total or daily availability as permission to send', async () => {
  const signal = new AbortController().signal
  const validation = { approved: 0, used: 3, reviewed: 2, failed: 2, state: 'halted',
    expiresAt: Date.now() + 30000, todayRemaining: 2, sendableNow: 0 }
  vi.stubGlobal('fetch', async () => Response.json({ eligible: true, validation }))
  expect(await receiptValidation('synthetic', signal, 'status')).toMatchObject(validation)
  expect(await checkReceiptAccess('synthetic', signal, undefined, 3)).toBe(false)
  validation.sendableNow = 1
  await expect(receiptValidation('synthetic', signal, 'status')).rejects.toThrow()
})
