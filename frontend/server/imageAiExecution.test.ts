// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImageAiBudget, guardPath, type ImageAiBudget } from './imageAiBudget'
import { createImageExecution } from './imageAiExecution'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'
import { createGeminiReceiptProvider } from './geminiReceiptProvider'
import { createGeminiFitnessProvider } from './geminiFitnessProvider'
import { createGeminiBatchTransactionProvider } from './geminiBatchTransactionProvider'
import { createImageRequestTime } from './imageAiTiming'

let store: MemoryGuardStore
beforeEach(() => {
  store = new MemoryGuardStore()
  store.docs.set(guardPath('policy'), testImagePolicy() as unknown as Record<string, unknown>)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
function session(budget: ImageAiBudget = createImageAiBudget(store), read = () => 30000) {
  const execution = createImageExecution(budget, { uid: 'alice', scope: 'production', operation: 'receipt-ocr',
    key: store.now + '.' + randomUUID(), bodyHash: 'synthetic' }, createImageRequestTime(read)!)
  return execution
}
const ledgers = () => [...store.docs.entries()].filter(([key]) => key.startsWith(guardPath('req_'))).map(([, value]) => value)
const transportUrl = 'https://transport.invalid/'

describe('single permit and actual SDK transport', () => {
  const syntheticKey = 'synthetic-placeholder'
  const input = { image: new Uint8Array([1]), mimeType: 'image/png' as const }
  const providers = [
    ['Receipt', createGeminiReceiptProvider(syntheticKey).extract],
    ['Fitness', createGeminiFitnessProvider(syntheticKey)],
    ['Batch', createGeminiBatchTransactionProvider(syntheticKey)],
  ] as const

  it.each(providers)('%s never retries after native fetch fails or logs its error text', async (_kind, provider) => {
    const transport = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('sensitive synthetic text', {
      cause: { code: 'UND_ERR_SOCKET' },
    }))
    vi.stubGlobal('fetch', transport)
    const execution = session()
    await expect(execution.attempt('mock', options => provider(input, 'mock', options))).rejects
      .toMatchObject({ code: 'provider-unknown', status: 503 })
    expect(execution.failure).toMatchObject({ stage: 'fetch', errorType: 'UND_ERR_SOCKET' })
    expect(JSON.stringify(execution.failure)).not.toContain('sensitive synthetic text')
    expect(transport).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ redirect: 'error' }))
    const wireHeaders = new Headers(transport.mock.calls[0][1]?.headers)
    expect(wireHeaders.has('x-server-timeout')).toBe(false)
    await execution.finish('failed')
    expect(ledgers()).toMatchObject([{ state: 'unknown', started: 1, reserved: 0, inFlight: true }])
    const replacement = session()
    await expect(replacement.attempt('mock', options => provider(input, 'mock', options))).rejects.toMatchObject({ code: 'ai-busy' })
    await replacement.finish('failed')
    expect(transport).toHaveBeenCalledOnce()
  })

  it('preserves the known upstream status without treating a 503 as proof of completion', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      error: { code: 503, status: 'UNAVAILABLE', message: 'synthetic failure' },
    }, { status: 503 })))
    const execution = session()
    await expect(execution.attempt('mock', options => providers[0][1](input, 'mock', options))).rejects
      .toMatchObject({ code: 'provider-unknown', status: 503 })
    expect(execution.failure).toMatchObject({ stage: 'response', errorType: 'ApiError', upstreamStatus: 503 })
    await execution.finish('failed')
    expect(ledgers()[0]).toMatchObject({ state: 'unknown', started: 1 })
  })

  it('permits the native fetch once and refuses a second callback', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', transport)
    const execution = session()
    await expect(execution.attempt('mock', async options => {
      await options.fetch(transportUrl)
      return options.fetch(transportUrl)
    })).rejects.toMatchObject({ code: 'provider-unknown' })
    expect(transport).toHaveBeenCalledOnce()
    await execution.finish('failed')
  })

  it('seals a stalled unsent worker before releasing its slot for a new upload', async () => {
    vi.useFakeTimers()
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', transport)
    const old = session()
    let capture!: (send: () => Promise<Response>) => void
    let resume!: () => void
    const callback = new Promise<() => Promise<Response>>(resolve => { capture = resolve })
    const suspended = new Promise<void>(resolve => { resume = resolve })
    const pending = old.attempt('mock', async options => {
      capture(() => options.fetch(transportUrl))
      await suspended
      return 'synthetic'
    })
    const send = await callback
    const timedOut = expect(pending).rejects.toMatchObject({ code: 'ai-timeout' })
    await vi.advanceTimersByTimeAsync(21001)
    await timedOut
    await old.finish('failed')
    store.now = Date.now()
    const replacement = session()
    await expect(replacement.attempt('mock', options => options.fetch(transportUrl))).resolves.toMatchObject({ status: 204 })
    await expect(send()).rejects.toMatchObject({ code: 'request-conflict' })
    await old.finish('failed')
    expect(store.docs.get(guardPath('leases'))?.slots).toHaveLength(1)
    resume()
    await replacement.finish('done')
    expect(transport).toHaveBeenCalledOnce()
    expect(ledgers()).toMatchObject([{ state: 'failed', started: 1 }, { state: 'done', started: 1 }])
  })

  it('prevents an old-day permit from reaching fetch after midnight', async () => {
    vi.useFakeTimers()
    store.now = Date.parse('2026-12-31T15:59:59.900Z')
    vi.setSystemTime(store.now)
    const transport = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', transport)
    const execution = session()
    await expect(execution.attempt('mock', options => {
      vi.setSystemTime(store.now + 101)
      return options.fetch(transportUrl)
    })).rejects.toMatchObject({ code: 'ai-timeout' })
    await execution.finish('failed')
    expect(transport).not.toHaveBeenCalled()
    expect(store.docs.get(guardPath('day_2026-12-31'))).toMatchObject({ spent: 1, reserved: 0 })
    expect(store.docs.has(guardPath('day_2027-01-01'))).toBe(false)
  })
})
