import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseImageAiRetryAfter, requestImageAi } from './imageAiTransport'
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
describe('image request identity and browser deadline', () => {
  it('reuses the same request key on network retries and isolates UID and operation', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}'))
    const image = new Blob(['synthetic']), user = { uid: 'alice', getIdToken: async () => 'synthetic' }
    await requestImageAi('receipt-ocr', image, user); await requestImageAi('receipt-ocr', image, user)
    await requestImageAi('fitness-screenshot', image, user); await requestImageAi('receipt-ocr', image, { ...user, uid: 'bob' })
    const keys = fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
    expect(keys[0]).toBe(keys[1]); expect(new Set(keys).size).toBe(3)
  })
  it('keeps the key even when a response is lost', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('synthetic network'))
    const image = new Blob(['synthetic']), user = { uid: 'alice', getIdToken: async () => 'synthetic' }
    await expect(requestImageAi('receipt-ocr', image, user)).rejects.toThrow()
    await expect(requestImageAi('receipt-ocr', image, user)).rejects.toThrow()
    expect(fetcher.mock.calls[0][1]?.headers).toEqual(fetcher.mock.calls[1][1]?.headers)
  })
  it('only replaces a reused image request key for an explicit new attempt', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ code: 'request-processed' },
      { status: 409, headers: { 'Retry-After': '266', 'X-Image-AI-Request-State': 'unknown' } }))
    const image = new Blob(['synthetic']), user = { uid: 'alice', getIdToken: async () => 'synthetic' }
    const operation = 'receipt-ocr'
    expect(await requestImageAi(operation, image, user)).toMatchObject({ retryAfter: 266, requestState: 'unknown' })
    await requestImageAi(operation, image, user, undefined, 'retry')
    await requestImageAi(operation, image, user, undefined, 'new')
    await requestImageAi(operation, image, user)
    const keys = fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
    expect(keys[3]).toBe(keys[2])
  })
  it('accepts delay seconds and canonical HTTP dates but ignores invalid and excessive delays', () => {
    const now = Date.UTC(2026, 11, 18, 12)
    expect(parseImageAiRetryAfter(' 266 ', now)).toBe(266)
    expect(parseImageAiRetryAfter('Fri, 18 Dec 2026 12:04:26 GMT', now)).toBe(266)
    for (const invalid of [null, '', '-1', '4.2', '1e3', 'Infinity', '90000', '12, 14',
      'Fri, 18 Dec 2026 11:00:00 GMT', 'Thu, 18 Dec 2026 12:04:26 GMT']) {
      expect(parseImageAiRetryAfter(invalid, now)).toBeUndefined()
    }
  })
  it('has a 50 second browser ceiling including token acquisition, without a later upload', async () => {
    vi.useFakeTimers()
    const fetcher = vi.spyOn(globalThis, 'fetch')
    let resolveToken!: (token: string) => void
    const result = requestImageAi('receipt-ocr', new Blob(['synthetic']), { uid: 'alice', getIdToken: () => new Promise((resolve) => { resolveToken = resolve }) })
    const assertion = expect(result).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(50001); await assertion
    resolveToken('synthetic'); await Promise.resolve(); await Promise.resolve()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
