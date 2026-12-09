// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImageAiBudget, guardPath } from './imageAiBudget'
import { createImageExecution } from './imageAiExecution'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'
import { createGeminiReceiptProvider } from './geminiReceiptProvider'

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
    const result = execution.attempt('mock', async (options) => { signal = options.signal; return new Promise<never>(() => undefined) })
    const assertion = expect(result).rejects.toMatchObject({ code: 'ai-timeout' })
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
      await budget.start(...args)
      await new Promise<void>((resolve) => setTimeout(resolve, 101))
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
    const result = provider.extract({ image: new Uint8Array([1]), mimeType: 'image/png' }, 'test-model', { signal: new AbortController().signal, timeoutMs: 100 })
    const assertion = expect(result).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(101); await assertion
    expect(transportSignal?.aborted).toBe(true)
    expect(fetch).toHaveBeenCalledOnce()
  })
})
