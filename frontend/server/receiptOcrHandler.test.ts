import { randomUUID } from 'node:crypto'
import { createImageAiBudget, guardPath, ImageAiError } from './imageAiBudget'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'
// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReceiptOcrDependencies } from './receiptOcrHandler'
import { createReceiptOcrHandler as createRawReceiptHandler } from './receiptOcrHandler'
import { createTimedImageHandler as createReceiptOcrHandler } from './testSupport/timedImageHandler'
import { createImageRequestTime } from './imageAiTiming'
import { createImageAiTimingTrace } from './imageAiTimingTrace'

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2])

function request(token: string | null = 'valid', bytes: Uint8Array = png, type = 'image/png', key = `${Date.now()}.${randomUUID()}`): Request {
  const body = new FormData()
  const copy = new Uint8Array(bytes.length)
  copy.set(bytes)
  body.append('image', new Blob([copy], { type }), 'receipt.png')
  return new Request('https://example.test/.netlify/functions/receipt-ocr', {
    method: 'POST', headers: token ? { Authorization: `Bearer ${token}`, 'Idempotency-Key': key } : {}, body,
  })
}

function dependencies() {
  const store = new MemoryGuardStore(); store.docs.set(guardPath('policy'), testImagePolicy() as unknown as Record<string, unknown>)
  const model = vi.fn(async () => ({ merchant: 'SHOP', amountSen: 123, receiptDate: null,
    category: 'shopping' as const, amountIssue: null, fallbackUsed: false }))
  const deps: ReceiptOcrDependencies = { verifyToken: vi.fn(async (token) => token === 'valid' ? { uid: 'alice', google: true } : null), isConfigured: () => true,
    getBudget: () => ({ scope: 'production', budget: createImageAiBudget(store) }),
    extract: vi.fn(async (_input, execution) => execution.attempt('mock', model)) }
  return { ...deps, model }
}

describe('receipt OCR endpoint', () => {
  it('verifies auth before invoking provider and returns a no-store candidate', async () => {
    const deps = dependencies()
    const response = await createReceiptOcrHandler(deps)(request())
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({ merchant: 'SHOP', amountSen: 123,
      receiptDate: null, category: 'shopping', amountIssue: null, fallbackUsed: false })
    expect(deps.verifyToken).toHaveBeenCalledWith('valid')
    expect(deps.extract).toHaveBeenCalledOnce()
  })

  it('rejects missing and invalid auth without reading the image', async () => {
    const deps = dependencies()
    const handler = createReceiptOcrHandler(deps)
    expect((await handler(request(null))).status).toBe(401)
    expect((await handler(request('bad'))).status).toBe(401)
    expect(deps.extract).not.toHaveBeenCalled()
  })

  it('returns 401 for an invalid token even when Gemini is unconfigured', async () => {
    const deps = dependencies()
    deps.isConfigured = () => false
    expect((await createReceiptOcrHandler(deps)(request('bad'))).status).toBe(401)
    expect(deps.extract).not.toHaveBeenCalled()
  })

  it('reports provider configuration and failures safely', async () => {
    const deps = dependencies()
    deps.isConfigured = () => false
    expect((await createReceiptOcrHandler(deps)(request())).status).toBe(503)
    expect(deps.extract).not.toHaveBeenCalled()
    deps.isConfigured = () => true
    deps.extract = vi.fn(async () => { throw new Error('private vendor detail') })
    const response = await createReceiptOcrHandler(deps)(request())
    expect(await response.json()).toEqual({ code: 'provider' })
  })

  it('rejects invalid image bytes and unsupported MIME before extraction', async () => {
    const deps = dependencies()
    const handler = createReceiptOcrHandler(deps)
    expect((await handler(request('valid', new Uint8Array([1, 2, 3])))).status).toBe(400)
    expect((await handler(request('valid', png, 'text/plain'))).status).toBe(415)
    expect(deps.extract).not.toHaveBeenCalled()
  })

  it('fails closed before budget admission if an acceptance grant is missing or invalid', async () => {
    const deps = dependencies()
    const budget = vi.spyOn(deps, 'getBudget')
    const handler = createRawReceiptHandler(deps)
    const value = request()
    value.headers.set('X-EdenOS-Receipt-Single-Attempt', 'v1')
    expect((await handler(value, createImageRequestTime(() => 30000))).status).toBe(403)
    const invalid = request()
    invalid.headers.set('X-EdenOS-Receipt-Single-Attempt', 'v2')
    expect((await handler(invalid, createImageRequestTime(() => 30000), createImageAiTimingTrace(randomUUID()))).status).toBe(403)
    expect(budget).not.toHaveBeenCalled()
    expect(deps.extract).not.toHaveBeenCalled()
  })

  it('honors a validated single-attempt grant only in staging', async () => {
    const deps = dependencies()
    const context = deps.getBudget()
    const admit = vi.spyOn(context.budget, 'admit')
    const handler = createRawReceiptHandler(deps)
    const value = () => {
      const valid = request()
      valid.headers.set('X-EdenOS-Receipt-Single-Attempt', 'v1')
      return valid
    }
    const run = () => handler(value(), createImageRequestTime(() => 30000), createImageAiTimingTrace(randomUUID()))
    deps.getBudget = () => context
    expect((await run()).status).toBe(403)
    expect(admit).not.toHaveBeenCalled()
    deps.getBudget = () => ({ ...context, scope: 'staging' })
    expect((await run()).status).toBe(200)
    expect(deps.extract).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.anything(), { singleAttempt: true })
    expect(admit).toHaveBeenCalledOnce()
  })
})


afterEach(() => vi.useRealTimers())
describe('three paid image endpoint guards', () => {
  it.each(['receipt-ocr', 'fitness-screenshot', 'batch-transactions-screenshot'] as const)('enforces authorization and duplicate protection on %s', async (operation) => {
    const deps = dependencies(), handler = createReceiptOcrHandler(deps, operation)
    deps.verifyToken = async () => ({ uid: 'alice', google: false })
    expect((await handler(request())).status).toBe(403)
    deps.verifyToken = async () => ({ uid: 'not-approved', google: true })
    expect((await handler(request())).status).toBe(403)
    expect(deps.model).not.toHaveBeenCalled()
    deps.verifyToken = async () => ({ uid: 'alice', google: true })
    const key = `${Date.now()}.${randomUUID()}`
    expect((await handler(request('valid', png, 'image/png', key))).status).toBe(200)
    const replay = await handler(request('valid', png, 'image/png', key))
    expect(replay.status).toBe(409)
    expect(await replay.json()).toEqual({ code: 'request-processed' })
    expect(deps.model).toHaveBeenCalledOnce()
  })
  it('rejects old clients with no key before creating budget records', async () => {
    const deps = dependencies(), get = vi.fn(deps.getBudget); deps.getBudget = get
    const value = request(); value.headers.delete('Idempotency-Key')
    expect((await createReceiptOcrHandler(deps)(value)).status).toBe(400)
    expect(get).not.toHaveBeenCalled(); expect(deps.extract).not.toHaveBeenCalled()
  })
  it('rejects quota and storage failure before model access', async () => {
    const deps = dependencies(), context = deps.getBudget()
    deps.getBudget = () => context
    vi.spyOn(context.budget, 'admit').mockRejectedValueOnce(new ImageAiError('ai-quota', 429))
      .mockRejectedValueOnce(new ImageAiError('budget-unavailable'))
    const h = createReceiptOcrHandler(deps)
    expect((await h(request())).status).toBe(429)
    expect((await h(request())).status).toBe(503)
    expect(deps.model).not.toHaveBeenCalled()
  })
  it('bounds hanging authentication to the model deadline without initializing a budget', async () => {
    vi.useFakeTimers()
    const deps = dependencies(), get = vi.fn(deps.getBudget); deps.getBudget = get
    deps.verifyToken = async () => new Promise(() => undefined)
    const result = createReceiptOcrHandler(deps)(request())
    await vi.advanceTimersByTimeAsync(41001)
    expect((await result).status).toBe(504)
    expect(get).not.toHaveBeenCalled()
  })
  it('bounds hanging settlement and the complete handler to 45 seconds', async () => {
    const value = request(), form = await value.formData()
    vi.spyOn(value, 'formData').mockResolvedValue(form)
    vi.spyOn(form.get('image') as Blob, 'arrayBuffer').mockResolvedValue(png.slice().buffer)
    vi.useFakeTimers()
    const deps = dependencies(), context = deps.getBudget()
    deps.getBudget = () => context
    vi.spyOn(context.budget, 'finish').mockImplementation(async () => new Promise(() => undefined))
    const result = createReceiptOcrHandler(deps)(value)
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.extract).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(45001)
    expect((await result).status).toBeGreaterThanOrEqual(500)
    expect(deps.extract).toHaveBeenCalledOnce()
  })
})
