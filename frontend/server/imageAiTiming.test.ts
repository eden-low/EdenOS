// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createImageRequestTime } from './imageAiTiming'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { createImageAiBudget, guardPath } from './imageAiBudget'
import { createImageExecution, mayFallback, type ModelCallOptions } from './imageAiExecution'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function clock(milliseconds: number) {
  const entered = performance.now()
  return createImageRequestTime(() => milliseconds - (performance.now() - entered))!
}
function setup(milliseconds = 30000) {
  vi.useFakeTimers()
  const store = new MemoryGuardStore()
  store.docs.set(guardPath('policy'), testImagePolicy() as unknown as Record<string, unknown>)
  const budget = createImageAiBudget(store)
  const provider = vi.fn(async (_options?: ModelCallOptions) => ({ synthetic: true }))
  const deps = { verifyToken: vi.fn(async () => ({ uid: 'alice', google: true })), isConfigured: () => true,
    getBudget: vi.fn(() => ({ budget, scope: 'production' as const })),
    extract: async (_input: unknown, execution: ReturnType<typeof createImageExecution>) => execution.attempt('mock', provider) }
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const body = new FormData(), image = new Blob([bytes], { type: 'image/png' })
  vi.spyOn(Blob.prototype, 'arrayBuffer').mockResolvedValue(bytes.buffer)
  body.append('image', image, 'synthetic.png')
  const request = () => {
    const req = new Request('https://example.invalid/', { method: 'POST', body,
      headers: { Authorization: 'Bearer synthetic', 'Idempotency-Key': `${store.now}.${randomUUID()}` } })
    vi.spyOn(req, 'formData').mockResolvedValue(body)
    return req
  }
  return { store, budget, deps, provider, request, time: clock(milliseconds) }
}
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const notFound = { status: 404, message: JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }) }
describe('native invocation dynamic budget', () => {
  it.each([30000, 60000])('reserves model, accounting, settlement and response margins for %sms', ms => {
    vi.useFakeTimers(); const time = clock(ms)
    expect(time.deadline('response') - Date.now()).toBe(ms === 30000 ? 25000 : 45000)
    expect(time.deadline('preflight') - Date.now()).toBe(ms === 30000 ? 4000 : 8000)
    expect(time.deadline('model') - Date.now()).toBe(ms === 30000 ? 21000 : 41000)
    expect(time.beforeProvider(15000)).toBe(15000)
  })
  it.each([undefined, () => NaN, () => Infinity, () => -1, () => 26000, () => 900001,
    () => { throw Error('context unavailable') }])('has no guessed budget for missing/invalid/low context', read => {
    expect(createImageRequestTime(read)).toBeNull()
  })
  it('never extends a budget for an increasing context value or wall-clock rollback', async () => {
    vi.useFakeTimers(); let native = 30000
    const time = createImageRequestTime(() => native)!
    await vi.advanceTimersByTimeAsync(2000); native = 60000
    const responseLeft = time.deadline('response') - Date.now()
    vi.setSystemTime(Date.now() - 3600000)
    expect(time.deadline('response') - Date.now()).toBe(responseLeft)
    expect(responseLeft).toBe(23000)
  })
  it('shrinks for unexpectedly low live remaining time and refuses provider dispatch', () => {
    vi.useFakeTimers(); let native = 30000
    const time = createImageRequestTime(() => native)!
    native = 10000
    expect(() => time.beforeAttempt(15000)).toThrow('ai-timeout')
    expect(() => time.beforeProvider(15000)).toThrow('ai-timeout')
    expect(time.deadline('response') - Date.now()).toBe(5000)
  })
  it('requires fresh native time for dispatch, retaining only initial trusted bounds for cleanup', () => {
    vi.useFakeTimers(); let valid = true
    const time = createImageRequestTime(() => valid ? 30000 : NaN)!
    valid = false
    expect(() => time.beforeAttempt(15000)).toThrow('ai-timeout')
    expect(() => time.beforeProvider(15000)).toThrow('ai-timeout')
    expect(time.deadline('response') - Date.now()).toBe(25000)
  })
  it('fails closed without context before Auth, Firestore or provider', async () => {
    const s = setup()
    const response = await createReceiptOcrHandler(s.deps)(s.request())
    expect(response.status).toBe(503)
    expect(s.deps.verifyToken).not.toHaveBeenCalled(); expect(s.deps.getBudget).not.toHaveBeenCalled()
    expect(s.provider).not.toHaveBeenCalled()
  })
  it.each([30000, 60000])('allows a normal authorized request in a %sms invocation', async ms => {
    const s = setup(ms)
    const result = await createReceiptOcrHandler(s.deps)(s.request(), s.time)
    expect(result.status).toBe(200); expect(await result.json()).toEqual({ synthetic: true })
    expect(s.provider).toHaveBeenCalledOnce()
    expect(s.provider.mock.calls[0]).toMatchObject([{ timeoutMs: 15000 }])
  })
  it('bounds slow authentication at 4s on a 30s invocation; late authentication cannot resume', async () => {
    const s = setup(); s.deps.verifyToken.mockImplementation(async () => { await wait(6000); return { uid: 'alice', google: true } })
    const result = createReceiptOcrHandler(s.deps)(s.request(), s.time)
    await vi.advanceTimersByTimeAsync(4001)
    expect((await result).status).toBe(504)
    await vi.advanceTimersByTimeAsync(2000)
    expect(s.deps.getBudget).not.toHaveBeenCalled(); expect(s.provider).not.toHaveBeenCalled()
  })
  it('declines a reserve still reading when the preflight deadline has passed', async () => {
    const s = setup(), transact = s.store.transact.bind(s.store)
    vi.spyOn(s.store, 'transact').mockImplementationOnce(work => transact(tx => work({
      ...tx, getAll: async paths => { await wait(6000); return tx.getAll(paths) },
    })))
    const result = createReceiptOcrHandler(s.deps)(s.request(), s.time)
    await vi.advanceTimersByTimeAsync(4001); expect((await result).status).toBe(504)
    await vi.advanceTimersByTimeAsync(2000); expect(s.provider).not.toHaveBeenCalled()
    expect(s.store.docs.has(guardPath('leases'))).toBe(false)
  })
  it('reaccepts a newly selected image immediately after a 9.116s commit races a preflight timeout', async () => {
    const s = setup(60000), transact = s.store.transact.bind(s.store)
    vi.spyOn(s.store, 'transact').mockImplementationOnce(work => transact(async tx => {
      const value = await work(tx)
      await wait(9116)
      return value
    }))
    const handler = createReceiptOcrHandler(s.deps)
    const first = handler(s.request(), s.time)
    await vi.advanceTimersByTimeAsync(8000)
    expect((await first).status).toBe(504)
    expect(s.provider).not.toHaveBeenCalled()
    s.store.now = Date.now()
    const replacement = handler(s.request(), clock(60000))
    await vi.advanceTimersByTimeAsync(1116)
    expect((await replacement).status).toBe(200)
    expect(s.provider).toHaveBeenCalledOnce()
    const ledgers = [...s.store.docs.entries()].filter(([p]) => p.startsWith(guardPath('req_'))).map(([, value]) => value)
    expect(ledgers).toMatchObject([{ state: 'failed', started: 0, reserved: 0 }, { state: 'done', started: 1, reserved: 0 }])
    expect(s.store.docs.get(guardPath('leases'))?.slots).toEqual([])
  })
  it('never spends a second attempt when fallback has insufficient full-attempt headroom', async () => {
    const s = setup()
    s.provider.mockImplementationOnce(async () => { await wait(8000); throw notFound })
    s.deps.extract = async (_input, execution) => {
      try { return await execution.attempt('primary', s.provider) }
      catch (error) { if (!mayFallback(error)) throw error; return execution.attempt('fallback', s.provider) }
    }
    const result = createReceiptOcrHandler(s.deps)(s.request(), s.time)
    await vi.advanceTimersByTimeAsync(8001); expect((await result).status).toBe(504)
    expect(s.provider).toHaveBeenCalledOnce()
    const day = [...s.store.docs.entries()].find(([p]) => p.startsWith(guardPath('day_')))![1]
    expect(day).toMatchObject({ spent: 1, reserved: 0 })
  })
  it('can complete a safely budgeted fallback in a 60s invocation, charging both attempts', async () => {
    const s = setup(60000)
    s.provider.mockImplementationOnce(async () => { await wait(14000); throw notFound })
    s.deps.extract = async (_input, execution) => {
      try { return await execution.attempt('primary', s.provider) }
      catch (error) { if (!mayFallback(error)) throw error; return execution.attempt('fallback', s.provider) }
    }
    const result = createReceiptOcrHandler(s.deps)(s.request(), s.time)
    await vi.advanceTimersByTimeAsync(14001)
    expect((await result).status).toBe(200); expect(s.provider).toHaveBeenCalledTimes(2)
    expect([...s.store.docs.entries()].find(([p]) => p.startsWith(guardPath('day_')))![1]).toMatchObject({ spent: 2, reserved: 0 })
  })
  it.each([30000, 60000])('aborts a 15s main-model timeout without fallback in %sms, retaining spent', async ms => {
    const s = setup(ms)
    const transport = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}))
    vi.stubGlobal('fetch', transport)
    s.provider.mockImplementation(async (options) => { await options!.fetch('https://transport.invalid/'); return { synthetic: true } })
    s.deps.extract = async (_input, execution) => {
      try { return await execution.attempt('primary', s.provider) }
      catch (error) { if (!mayFallback(error)) throw error; return execution.attempt('fallback', s.provider) }
    }
    const result = createReceiptOcrHandler(s.deps)(s.request(), s.time)
    await vi.advanceTimersByTimeAsync(15001)
    expect((await result).status).toBe(504); expect(s.provider).toHaveBeenCalledOnce()
    expect(transport).toHaveBeenCalledOnce()
    expect([...s.store.docs.entries()].find(([p]) => p.startsWith(guardPath('req_')))![1]).toMatchObject({ state: 'unknown', started: 1, reserved: 0 })
  })
  it('does not call a provider after start acknowledgement arrives late and does not refund spent', async () => {
    const s = setup(), start = s.budget.start.bind(s.budget)
    vi.spyOn(s.budget, 'start').mockImplementation(async (...args) => { const permit = await start(...args); await wait(7000); return permit })
    const result = createReceiptOcrHandler(s.deps)(s.request(), s.time)
    await vi.advanceTimersByTimeAsync(5001); expect((await result).status).toBe(504)
    await vi.advanceTimersByTimeAsync(3000)
    expect(s.provider).not.toHaveBeenCalled()
    expect([...s.store.docs.entries()].find(([p]) => p.startsWith(guardPath('req_')))![1]).toMatchObject({ state: 'unknown', started: 1, reserved: 0 })
  })
  it('does not dispatch if native context becomes unavailable after the charged start', async () => {
    const s = setup(), start = s.budget.start.bind(s.budget)
    let valid = true
    const time = createImageRequestTime(() => valid ? 30000 : NaN)!
    vi.spyOn(s.budget, 'start').mockImplementation(async (...args) => { const permit = await start(...args); valid = false; return permit })
    const result = await createReceiptOcrHandler(s.deps)(s.request(), time)
    expect(result.status).toBe(504); expect(s.provider).not.toHaveBeenCalled()
    expect([...s.store.docs.entries()].find(([p]) => p.startsWith(guardPath('req_')))![1]).toMatchObject({ state: 'failed', started: 1, reserved: 0 })
    expect(s.store.docs.get(guardPath('leases'))?.slots).toEqual([])
  })
  it('fails closed on a start transaction error without invoking the provider', async () => {
    const s = setup(); vi.spyOn(s.budget, 'start').mockRejectedValue(Error('synthetic unavailable'))
    expect((await createReceiptOcrHandler(s.deps)(s.request(), s.time)).status).toBe(503)
    expect(s.provider).not.toHaveBeenCalled()
  })
  it('fences late completed work after the handler has quarantined an unknown outcome', async () => {
    const s = setup(), completed = s.budget.completed.bind(s.budget)
    vi.spyOn(s.budget, 'completed').mockImplementation(async (...args) => { await wait(22000); await completed(...args) })
    const result = createReceiptOcrHandler(s.deps)(s.request(), s.time)
    await vi.advanceTimersByTimeAsync(21001)
    expect((await result).status).toBeGreaterThanOrEqual(500)
    const request = [...s.store.docs.entries()].find(([p]) => p.startsWith(guardPath('req_')))![1]
    expect(request).toMatchObject({ state: 'unknown', inFlight: true, started: 1 })
    await vi.advanceTimersByTimeAsync(2000)
    expect([...s.store.docs.entries()].find(([p]) => p.startsWith(guardPath('req_')))![1]).toEqual(request)
    expect(s.provider).toHaveBeenCalledOnce()
  })
  it('bounds hanging settlement to 25s, keeping five seconds for platform return', async () => {
    const s = setup(); vi.spyOn(s.budget, 'finish').mockImplementation(async () => new Promise(() => {}))
    const result = createReceiptOcrHandler(s.deps)(s.request(), s.time)
    await vi.advanceTimersByTimeAsync(25001)
    expect((await result).status).toBeGreaterThanOrEqual(500); expect(s.provider).toHaveBeenCalledOnce()
  })
})
