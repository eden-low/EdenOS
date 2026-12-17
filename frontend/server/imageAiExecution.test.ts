// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImageAiBudget, guardPath } from './imageAiBudget'
import { createImageExecution } from './imageAiExecution'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'
import { createGeminiReceiptProvider } from './geminiReceiptProvider'
import { createGeminiFitnessProvider } from './geminiFitnessProvider'
import { createGeminiBatchTransactionProvider } from './geminiBatchTransactionProvider'
import { createImageRequestTime } from './imageAiTiming'

let store: MemoryGuardStore
beforeEach(() => { store = new MemoryGuardStore(); store.docs.set(guardPath('policy'), testImagePolicy() as unknown as Record<string, unknown>) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
async function session() {
  const budget = createImageAiBudget(store)
  const handle = await budget.reserve({ uid: 'alice', scope: 'production', operation: 'receipt-ocr',
    key: `${store.now}.${randomUUID()}`, bodyHash: 'synthetic', remainingMs: 45000 })
  return { budget, handle, execution: createImageExecution(budget, handle, Date.now() + 30000) }
}
describe('guarded model execution and actual SDK transport', () => {
  it('quarantines a hanging provider at its single-attempt deadline and propagates cancellation', async () => {
    vi.useFakeTimers()
    const { budget, handle, execution } = await session()
    let signal: AbortSignal | undefined
    vi.stubGlobal('fetch', vi.fn(() => new Promise<never>(() => undefined)))
    const result = execution.attempt('mock', async (options) => { signal = options.signal; return options.fetch('https://transport.invalid/') })
    const assertion = expect(result).rejects.toMatchObject({ code: 'provider-unknown', status: 504 })
    await vi.advanceTimersByTimeAsync(15001); await assertion
    expect(signal?.aborted).toBe(true)
    await budget.finish(handle, 'failed')
    expect(store.docs.get(guardPath(`req_${handle.requestId}`))).toMatchObject({ state: 'unknown', started: 1, reserved: 0 })
  })
  it('will not call a model on unknown datastore failure or an expired deadline', async () => {
    const { budget, handle } = await session()
    const provider = vi.fn(async () => 'synthetic')
    const stopped = { ...budget, start: async () => { throw Error('synthetic datastore failure') } }
    await expect(createImageExecution(stopped, handle, Date.now() + 30000).attempt('mock', provider)).rejects.toThrow()
    expect(provider).not.toHaveBeenCalled()
    await expect(createImageExecution(budget, handle, Date.now() - 1).attempt('mock', provider)).rejects.toMatchObject({ code: 'ai-timeout' })
    expect(provider).not.toHaveBeenCalled()
  })
  it('does not dispatch after a delayed start commit completes beyond the local deadline', async () => {
    vi.useFakeTimers()
    const { budget, handle } = await session()
    const provider = vi.fn(async () => 'synthetic')
    const delayed = { ...budget, start: async (...args: Parameters<typeof budget.start>) => {
      const permit = await budget.start(...args)
      await new Promise<void>((resolve) => setTimeout(resolve, 101))
      return permit
    } }
    const result = createImageExecution(delayed, handle, Date.now() + 100).attempt('mock', provider)
    const assertion = expect(result).rejects.toMatchObject({ code: 'ai-timeout' })
    await vi.advanceTimersByTimeAsync(102); await assertion
    expect(provider).not.toHaveBeenCalled()
    await budget.finish(handle, 'failed')
    expect(store.docs.get(guardPath(`req_${handle.requestId}`))).toMatchObject({ state: 'unknown', started: 1 })
  })
  it.each([429, 408, 504])('does not hide SDK retries or issue fallback for HTTP %s', async (status) => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: { code: status, message: 'synthetic', status: 'RESOURCE_EXHAUSTED' } }), { status, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetcher)
    const provider = createGeminiReceiptProvider('test-only-not-a-credential')
    await expect(provider.extract({ image: new Uint8Array([1]), mimeType: 'image/png' }, 'test-model')).rejects.toThrow()
    expect(fetcher).toHaveBeenCalledOnce()
  })
  it('actual SDK fetch receives a bounded timeout and aborts instead of continuing in the background', async () => {
    vi.useFakeTimers()
    let transportSignal: AbortSignal | undefined
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
      transportSignal = init?.signal ?? undefined
      return new Promise<Response>((_resolve, reject) => transportSignal?.addEventListener('abort', () => reject(new DOMException('synthetic abort', 'AbortError'))))
    }))
    const provider = createGeminiReceiptProvider('test-only-not-a-credential')
    const result = provider.extract({ image: new Uint8Array([1]), mimeType: 'image/png' }, 'test-model',
      { signal: new AbortController().signal, timeoutMs: 100, fetch })
    const assertion = expect(result).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(101); await assertion
    expect(transportSignal?.aborted).toBe(true)
    expect(fetch).toHaveBeenCalledOnce()
  })
  const apiKey = 'synthetic-placeholder'
  const input = { image: new Uint8Array([1]), mimeType: 'image/png' as const }
  const providers = [
    ['Receipt', createGeminiReceiptProvider(apiKey).extract],
    ['Fitness', createGeminiFitnessProvider(apiKey)],
    ['Batch', createGeminiBatchTransactionProvider(apiKey)],
  ] as const
  it.each(providers)('%s SDK rechecks time at fetch and never retries unknown HTTP errors or follows redirects', async (_kind, provider) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ error: {
      code: 503, message: 'synthetic', status: 'UNAVAILABLE',
    } }, { status: 503 }))
    vi.stubGlobal('fetch', transport)
    const first = await session()
    await expect(first.execution.attempt('mock', options => provider(input, 'mock', options))).rejects.toMatchObject({ code: 'provider-unknown' })
    expect(transport).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ redirect: 'error' }))

    await first.budget.finish(first.handle, 'failed')
    const budget = first.budget
    const handle = await budget.reserve({ uid: 'bob', scope: 'production', operation: 'receipt-ocr',
      key: `${store.now}.${randomUUID()}`, bodyHash: 'synthetic', remainingMs: 45000 })
    let runtimeRemaining = 30000
    const time = createImageRequestTime(() => runtimeRemaining)!
    await expect(createImageExecution(budget, handle, time).attempt('mock', options => {
      runtimeRemaining = 8000
      return provider(input, 'mock', options)
    })).rejects.toMatchObject({ code: 'ai-timeout' })
    expect(transport).toHaveBeenCalledOnce()
    await budget.finish(handle, 'failed')
    expect(store.docs.get(guardPath(`req_${handle.requestId}`))).toMatchObject({ state: 'failed', started: 1, reserved: 0 })
  })
  it('only hands a permit to the transport once, even when the SDK callback is invoked twice', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', transport)
    const { execution, handle, budget } = await session()
    await expect(execution.attempt('mock', async options => {
      await options.fetch('https://transport.invalid/')
      return options.fetch('https://transport.invalid/')
    })).rejects.toMatchObject({ code: 'provider-unknown' })
    expect(transport).toHaveBeenCalledOnce()
    await budget.finish(handle, 'failed')
    expect(store.docs.get(guardPath(`day_${handle.day}`))).toMatchObject({ spent: 1, reserved: 0 })
  })
  it('refuses an acknowledged permit across local midnight before the SDK dispatches', async () => {
    vi.useFakeTimers()
    store.now = Date.parse('2026-12-31T15:59:59.900Z')
    vi.setSystemTime(store.now)
    const { execution, handle, budget } = await session()
    const transport = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', transport)
    await expect(execution.attempt('mock', options => {
      // Move the wall clock without running queued timers, as when resuming an overdue worker.
      vi.setSystemTime(store.now + 101)
      return options.fetch('https://transport.invalid/')
    })).rejects.toMatchObject({ code: 'ai-timeout' })
    expect(transport).not.toHaveBeenCalled()
    await budget.finish(handle, 'failed')
    expect(store.docs.get(guardPath(`day_${handle.day}`))).toMatchObject({ spent: 1, reserved: 0 })
  })
  it('seals an unsent SDK callback before settlement and admits a replacement without cooldown', async () => {
    vi.useFakeTimers()
    const { budget, handle, execution } = await session()
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', transport)
    let captureSend!: (send: () => Promise<Response>) => void
    let resumeWorker!: () => void
    const paused = new Promise<() => Promise<Response>>(resolve => { captureSend = resolve })
    const resumed = new Promise<void>(resolve => { resumeWorker = resolve })
    const suspended = execution.attempt('old', async options => {
      captureSend(() => options.fetch('https://transport.invalid/old'))
      await resumed
      return 'synthetic'
    })
    const sendsLate = await paused
    const timedOut = expect(suspended).rejects.toMatchObject({ code: 'ai-timeout' })
    await vi.advanceTimersByTimeAsync(15001)
    await timedOut
    await budget.finish(handle, 'failed')

    store.now = Date.now()
    const replacement = await session()
    await expect(sendsLate()).rejects.toMatchObject({ code: 'provider-unknown' })
    resumeWorker()
    expect(transport).not.toHaveBeenCalled()
    const result = await replacement.execution.attempt('new', options => options.fetch('https://transport.invalid/new'))
    expect(result.status).toBe(204)
    await replacement.budget.finish(replacement.handle, 'done')
    expect(transport).toHaveBeenCalledExactlyOnceWith('https://transport.invalid/new', expect.anything())
    expect(store.docs.get(guardPath(`req_${handle.requestId}`))).toMatchObject({ state: 'failed', started: 1, reserved: 0 })
    expect(store.docs.get(guardPath(`day_${replacement.handle.day}`))?.spent).toBe(2)
  })
})
