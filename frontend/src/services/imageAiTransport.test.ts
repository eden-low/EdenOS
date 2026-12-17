import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestImageAi } from './imageAiTransport'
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
