// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createImageRequestTime } from './imageAiTiming'
import { createImageAiTimingTrace } from './imageAiTimingTrace'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { createImageAiBudget, guardPath } from './imageAiBudget'
import { type ImageExecution, type ModelCallOptions, mayFallback } from './imageAiExecution'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function clock(milliseconds: number) {
  const entered = performance.now()
  return createImageRequestTime(() => milliseconds - (performance.now() - entered))!
}
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const transportUrl = 'https://transport.invalid/'
function setup() {
  vi.useFakeTimers()
  const store = new MemoryGuardStore()
  store.docs.set(guardPath('policy'), testImagePolicy() as unknown as Record<string, unknown>)
  const budget = createImageAiBudget(store)
  const provider = vi.fn(async (_options: ModelCallOptions) => ({ synthetic: true }))
  const deps = { verifyToken: vi.fn(async () => ({ uid: 'alice', google: true })), isConfigured: () => true,
    getBudget: vi.fn(() => ({ budget, scope: 'production' as const })),
    extract: async (_input: unknown, execution: ImageExecution) => execution.attempt('mock', provider) }
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const body = new FormData(), image = new Blob([bytes], { type: 'image/png' })
  vi.spyOn(Blob.prototype, 'arrayBuffer').mockResolvedValue(bytes.buffer)
  body.append('image', image, 'synthetic.png')
  const request = () => {
    const req = new Request('https://example.invalid/', { method: 'POST', body,
      headers: { Authorization: 'Bearer synthetic', 'Idempotency-Key': store.now + '.' + randomUUID() } })
    vi.spyOn(req, 'formData').mockResolvedValue(body)
    return req
  }
  const entries = () => [...store.docs.entries()].filter(([key]) => key.startsWith(guardPath('req_'))).map(([, value]) => value)
  return { store, budget, deps, provider, request, entries }
}

describe('platform-bound OCR lifecycle', () => {
  it.each([[30000, 25000, 21000], [60000, 45000, 41000]])('keeps return and settlement margins for %s ms', (time, response, model) => {
    vi.useFakeTimers()
    const native = clock(time)
    expect(native.deadline('response') - Date.now()).toBe(response)
    expect(native.deadline('model') - Date.now()).toBe(model)
  })
  it.each([undefined, () => NaN, () => Infinity, () => -1, () => 9000, () => 900001,
    () => { throw Error('context unavailable') }])('fails closed without a usable native budget', read => {
    expect(createImageRequestTime(read)).toBeNull()
  })
  it('shrinks the budget on lower samples and ignores upward samples and a wall-clock rollback', async () => {
    vi.useFakeTimers()
    let remaining = 30000
    const time = createImageRequestTime(() => remaining)!
    await vi.advanceTimersByTimeAsync(2000)
    remaining = 60000
    vi.setSystemTime(Date.now() - 3600000)
    expect(time.deadline('response') - Date.now()).toBe(23000)
    remaining = 10000
    expect(time.deadline('model') - Date.now()).toBe(1000)
    remaining = NaN
    expect(() => time.deadline('model', true)).toThrow('ai-timeout')
    expect(time.deadline('response') - Date.now()).toBe(5000)
  })
  it('fails closed before auth, Firestore or provider if native context is absent', async () => {
    const s = setup()
    expect((await createReceiptOcrHandler(s.deps)(s.request())).status).toBe(503)
    expect(s.deps.verifyToken).not.toHaveBeenCalled()
    expect(s.deps.getBudget).not.toHaveBeenCalled()
    expect(s.provider).not.toHaveBeenCalled()
  })
  it('can tolerate a 9.116s admission with a 30s platform sample, using only two transactions', async () => {
    const s = setup(), transact = s.store.transact.bind(s.store)
    const spy = vi.spyOn(s.store, 'transact').mockImplementationOnce(work => transact(async tx => {
      await wait(9116)
      return work(tx)
    }))
    s.provider.mockImplementationOnce(async () => { await wait(9000); return { synthetic: true } })
    const response = createReceiptOcrHandler(s.deps)(s.request(), clock(30000))
    await vi.advanceTimersByTimeAsync(18116)
    expect((await response).status).toBe(200)
    expect(s.provider).toHaveBeenCalledOnce()
    expect(spy).toHaveBeenCalledTimes(2)
    expect(s.entries()).toMatchObject([{ state: 'done', started: 1, reserved: 0 }])
    expect(s.store.docs.get(guardPath('leases'))?.slots).toEqual([])
  })
  it('allows a 23s model response when actual native time permits it', async () => {
    const s = setup()
    s.provider.mockImplementationOnce(async () => { await wait(23000); return { synthetic: true } })
    const result = createReceiptOcrHandler(s.deps)(s.request(), clock(60000))
    await vi.advanceTimersByTimeAsync(23000)
    expect((await result).status).toBe(200)
  })
  it('makes a near-deadline native fetch fit by saving one admission read round', async () => {
    const s = setup(), transact = s.store.transact.bind(s.store)
    let readRounds = 0
    vi.spyOn(s.store, 'transact').mockImplementationOnce(work => transact(tx => work({
      ...tx,
      get: async path => { readRounds++; await wait(500); return tx.get(path) },
      getAll: async paths => { readRounds++; await wait(500); return tx.getAll(paths) },
    })))
    const transport = vi.fn<typeof fetch>().mockImplementation(async () => {
      await wait(19250)
      return Response.json({ synthetic: true })
    })
    vi.stubGlobal('fetch', transport)
    s.provider.mockImplementationOnce(async options => (await options.fetch(transportUrl)).json())
    const result = createReceiptOcrHandler(s.deps)(s.request(), clock(30000))
    await vi.advanceTimersByTimeAsync(21001)
    expect((await result).status).toBe(200)
    expect(readRounds).toBe(3)
    expect(19250 + readRounds * 500).toBeLessThan(21000)
    expect(19250 + (readRounds + 1) * 500).toBeGreaterThan(21000)
    expect(transport).toHaveBeenCalledOnce()
    expect(s.entries()).toMatchObject([{ state: 'done', started: 1, reserved: 0 }])
  })
  it.each([[30000, 504], [60000, 200]])('records auth, admission, fetch and settlement with a %d ms context', async (window, status) => {
    const s = setup(), trace = createImageAiTimingTrace('test-correlation'), start = performance.now()
    const time = createImageRequestTime(() => window - (performance.now() - start), trace)
    s.deps.verifyToken.mockImplementationOnce(async () => { await wait(500); return { uid: 'alice', google: true } })
    const transact = s.store.transact.bind(s.store)
    vi.spyOn(s.store, 'transact').mockImplementationOnce(work => transact(async tx => { await wait(2400); return work(tx) }))
    const native = vi.fn<typeof fetch>().mockImplementation(async () => {
      await wait(19500)
      return Response.json({ synthetic: true })
    })
    vi.stubGlobal('fetch', native)
    s.provider.mockImplementationOnce(async options => {
      const response = await options.fetch(transportUrl)
      const data: unknown = await response.json()
      options.markSdkDecoded?.()
      return data as { synthetic: boolean }
    })
    const response = createReceiptOcrHandler(s.deps)(s.request(), time, trace)
    await vi.advanceTimersByTimeAsync(23000)
    expect((await response).status).toBe(status)
    expect(native).toHaveBeenCalledOnce()
    expect(trace.entryRemainingMs).toBe(window)
    expect(trace.requestMs).toMatchObject({ authStart: 0, authEnd: 500, settlementEnd: expect.any(Number) })
    expect(trace.attempts).toHaveLength(1)
    const attempt = trace.attempts[0]
    expect(attempt.atMs).toMatchObject({ admissionStart: 500, admissionCommitAck: 2900, fetchStart: 2900 })
    expect(attempt.nativeRemainingAtFetchMs).toBe(window - 2900)
    expect(attempt.modelTimeAtFetchMs).toBe((window === 30000 ? 21000 : 41000) - 2900)
    if (status === 504) {
      expect(attempt.atMs.failure).toBe(21000)
      expect(attempt.atMs.upstreamHeaders).toBeUndefined()
      expect(s.entries()).toMatchObject([{ state: 'unknown', started: 1, inFlight: true }])
    } else {
      expect(attempt.atMs).toMatchObject({ upstreamHeaders: 22400, sdkDecoded: 22400, providerEnd: 22400 })
      expect(attempt.upstreamStatus).toBe(200)
      expect(s.entries()).toMatchObject([{ state: 'done', started: 1, inFlight: false }])
    }
    expect(JSON.stringify(trace)).not.toMatch(/alice|synthetic|transport\.invalid/)
  })
  it('ends a hanging native request at the shared deadline without retry or refund', async () => {
    const s = setup()
    let signal: AbortSignal | undefined
    const transport = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}))
    vi.stubGlobal('fetch', transport)
    s.provider.mockImplementationOnce(async options => {
      signal = options.signal
      await options.fetch(transportUrl)
      return { synthetic: true }
    })
    const result = createReceiptOcrHandler(s.deps)(s.request(), clock(30000))
    await vi.advanceTimersByTimeAsync(21001)
    const response = await result
    expect(response.status).toBe(504)
    expect(await response.json()).toEqual({ code: 'provider-unknown' })
    expect(signal?.aborted).toBe(true)
    expect(transport).toHaveBeenCalledOnce()
    expect(s.entries()).toMatchObject([{ state: 'unknown', inFlight: true, started: 1, reserved: 0 }])
  })
  it('shortens an in-flight wait to preserve settlement after the native sample drops before fetch', async () => {
    const s = setup()
    const started = performance.now()
    let platformEnd = 30000
    const time = createImageRequestTime(() => platformEnd - (performance.now() - started))
    let signal: AbortSignal | undefined
    const transport = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}))
    vi.stubGlobal('fetch', transport)
    s.provider.mockImplementationOnce(async options => {
      await wait(1000)
      platformEnd = 11000
      signal = options.signal
      await options.fetch(transportUrl)
      return { synthetic: true }
    })
    const result = createReceiptOcrHandler(s.deps)(s.request(), time)
    await vi.advanceTimersByTimeAsync(2001)
    const response = await result
    expect(response.status).toBe(504)
    expect(await response.json()).toEqual({ code: 'provider-unknown' })
    expect(signal?.aborted).toBe(true)
    expect(transport).toHaveBeenCalledOnce()
    expect(s.entries()).toMatchObject([{ state: 'unknown', started: 1, reserved: 0 }])
  })
  it('releases a committed but unacknowledged debit without sending or refunding', async () => {
    const s = setup(), admit = s.budget.admit.bind(s.budget)
    vi.spyOn(s.budget, 'admit').mockImplementationOnce(async (...args) => {
      await admit(...args)
      throw Error('synthetic lost acknowledgement')
    })
    const handler = createReceiptOcrHandler(s.deps)
    expect((await handler(s.request(), clock(30000))).status).toBe(503)
    expect(s.provider).not.toHaveBeenCalled()
    expect(s.entries()).toMatchObject([{ state: 'failed', started: 1, inFlight: false, reserved: 0, terminalOutcome: 'not-sent' }])
    expect((await handler(s.request(), clock(30000))).status).toBe(200)
    expect(s.provider).toHaveBeenCalledOnce()
    const day = [...s.store.docs.entries()].find(([key]) => key.startsWith(guardPath('day_')))![1]
    expect(day).toMatchObject({ spent: 2, reserved: 0 })
  })
  it('fences a delayed admission that has not committed and admits a fresh request', async () => {
    const s = setup(), admit = s.budget.admit.bind(s.budget)
    vi.spyOn(s.budget, 'admit').mockImplementationOnce(async (...args) => { await wait(22000); return admit(...args) })
    const handler = createReceiptOcrHandler(s.deps)
    const pending = handler(s.request(), clock(30000))
    await vi.advanceTimersByTimeAsync(21001)
    expect((await pending).status).toBe(504)
    expect(s.entries()).toMatchObject([{ state: 'failed', started: 0, inFlight: false }])
    expect((await handler(s.request(), clock(30000))).status).toBe(200)
    await vi.advanceTimersByTimeAsync(1000)
    expect(s.provider).toHaveBeenCalledOnce()
  })
  it('does not dispatch when a live platform sample disappears after admission', async () => {
    const s = setup(), admit = s.budget.admit.bind(s.budget)
    let valid = true
    vi.spyOn(s.budget, 'admit').mockImplementationOnce(async (...args) => {
      const permit = await admit(...args)
      valid = false
      return permit
    })
    const result = await createReceiptOcrHandler(s.deps)(s.request(), createImageRequestTime(() => valid ? 30000 : NaN))
    expect(result.status).toBe(504)
    expect(s.provider).not.toHaveBeenCalled()
    expect(s.entries()).toMatchObject([{ state: 'failed', started: 1, inFlight: false }])
    expect(s.store.docs.get(guardPath('leases'))?.slots).toEqual([])
  })
  it.each([[12000, true], [14000, false]])('checks remaining time before a second debit after %sms', async (elapsed, fallback) => {
    const s = setup()
    s.provider.mockImplementationOnce(async () => {
      await wait(elapsed)
      throw { status: 404, message: JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }) }
    })
    s.deps.extract = async (_input, execution) => {
      try { return await execution.attempt('primary', s.provider) }
      catch (error) { if (!mayFallback(error)) throw error; return execution.attempt('fallback', s.provider) }
    }
    const result = createReceiptOcrHandler(s.deps)(s.request(), clock(30000))
    await vi.advanceTimersByTimeAsync(elapsed)
    expect((await result).status).toBe(fallback ? 200 : 504)
    expect(s.provider).toHaveBeenCalledTimes(fallback ? 2 : 1)
    expect(s.entries()).toMatchObject([{ state: fallback ? 'done' : 'failed', started: fallback ? 2 : 1 }])
  })
  it('releases a known primary after a fallback commit loses its acknowledgement', async () => {
    const s = setup(), start = s.budget.start.bind(s.budget)
    vi.spyOn(s.budget, 'start').mockImplementationOnce(async (...args) => {
      await start(...args)
      throw Error('synthetic fallback acknowledgement failure')
    })
    s.deps.extract = async (_image, execution) => {
      await execution.attempt('primary', s.provider)
      return execution.attempt('fallback', s.provider)
    }
    const result = await createReceiptOcrHandler(s.deps)(s.request(), clock(30000))
    expect(result.status).toBe(503)
    expect(s.provider).toHaveBeenCalledOnce()
    expect(s.entries()).toMatchObject([{ state: 'failed', started: 2, inFlight: false, reserved: 0 }])
    expect(s.store.docs.get(guardPath('leases'))?.slots).toEqual([])
  })
})
