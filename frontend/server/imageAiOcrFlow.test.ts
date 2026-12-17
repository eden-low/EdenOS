// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImageAiBudget, guardPath, leaseCooldownMs, type ImageAiBudget, type ImageOperation } from './imageAiBudget'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'
import type { ReceiptOcrDependencies } from './receiptOcrHandler'
import { createTimedImageHandler as createReceiptOcrHandler } from './testSupport/timedImageHandler'
import { createReceiptOcrHandler as nativeHandler } from './receiptOcrHandler'
import { createImageAiFunction } from './imageAiFunction'
const mocked = vi.hoisted(() => ({ budget: null as ImageAiBudget | null }))
vi.mock('./imageAiRuntime', () => ({ createImageAiRuntime: () => ({
  configured: () => true, verifyToken: async () => ({ uid: 'alice', google: true }),
  getBudget: () => ({ scope: 'production', budget: mocked.budget }),
}) }))
import { createReceiptOcrRuntime } from './receiptOcrRuntime'
import { createFitnessOcrRuntime } from './fitnessOcrRuntime'
import { createBatchTransactionOcrRuntime } from './batchTransactionOcrRuntime'

let store: MemoryGuardStore
beforeEach(() => {
  store = new MemoryGuardStore(); store.docs.set(guardPath('policy'), testImagePolicy() as unknown as Record<string, unknown>)
  mocked.budget = createImageAiBudget(store); vi.stubEnv('GEMINI_API_KEY', 'test-only-not-a-credential')
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks() })
const cases: Array<[ImageOperation, () => ReceiptOcrDependencies<unknown>, unknown, Record<string, unknown>]> = [
  ['receipt-ocr', createReceiptOcrRuntime, { merchant: 'Synthetic Cafe', amountSen: 1270, receiptDate: '2026-12-10', category: 'food',
    purchaseContext: 'meal', amountEvidence: 'TOTAL RM 12.70', dateEvidence: '2026-12-10', ambiguousAmount: false }, { merchant: 'Synthetic Cafe', amountSen: 1270 }],
  ['fitness-screenshot', createFitnessOcrRuntime, { activity: 'Running', durationSeconds: 1800, distanceMetres: 5000,
    workoutDate: '2026-12-10', workoutTime: '10:00', reportedActiveCaloriesKcal: 300, reportedTotalCaloriesKcal: null,
    reportedAverageHeartRateBpm: null, reportedSteps: null, stepsScope: 'none', metricsSource: 'Apple Fitness', multipleWorkouts: false, uncertain: false }, { activity: 'Running', durationSeconds: 1800 }],
  ['batch-transactions-screenshot', createBatchTransactionOcrRuntime, { rows: [{ date: '2026-12-10', time: '10:00', description: 'Synthetic Lunch', amountSen: 1400,
    amountSign: 'negative', currency: 'MYR', sourceText: '-RM14.00', transactionKind: 'payment', dateInferred: false, uncertain: false, issues: [] }],
  totalVisibleRows: 1, partial: false, issues: [] }, { rows: [{ amountSen: 1400 }] }],
]
function input(id = `${store.now}.${randomUUID()}`) {
  const body = new FormData()
  body.set('image', new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2])], { type: 'image/png' }), 'synthetic.png')
  return new Request('http://localhost/', { method: 'POST', headers: { Authorization: 'Bearer synthetic', 'Idempotency-Key': id }, body })
}
function sdkResponse(output: unknown) {
  return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(output) }] }, finishReason: 'STOP' }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } })
}
describe('three original OCR routers with guarded real SDK and mock transport', () => {
  for (const milliseconds of [30000, 60000]) {
    it.each(cases)(`%s completes through the original Lambda adapter with ${milliseconds}ms remaining`, async (operation, runtime, output, expected) => {
      const fetcher = vi.fn(async () => sdkResponse(output)); vi.stubGlobal('fetch', fetcher)
      const request = input(), bytes = Buffer.from(await request.arrayBuffer())
      const inspectAdmin = vi.fn()
      const handler = createImageAiFunction(nativeHandler(runtime(), operation), operation, { inspectAdmin })
      const entered = performance.now()
      const response = await handler({ rawUrl: request.url, httpMethod: 'POST', headers: Object.fromEntries(request.headers),
        body: bytes.toString('base64'), isBase64Encoded: true }, { getRemainingTimeInMillis: () => milliseconds - (performance.now() - entered) })
      expect(response.statusCode).toBe(200); expect(JSON.parse(response.body)).toMatchObject(expected)
      expect(fetcher).toHaveBeenCalledOnce(); expect(inspectAdmin).not.toHaveBeenCalled()
    })
  }
  it.each(cases)('%s does not mistake a gateway HTML 404 for a model-not-found response', async (operation, runtime) => {
    const fetcher = vi.fn(async () => new Response('<html>synthetic proxy</html>', { status: 404, statusText: 'Not Found', headers: { 'Content-Type': 'text/html' } }))
    vi.stubGlobal('fetch', fetcher)
    const response = await createReceiptOcrHandler(runtime(), operation)(input())
    expect(await response.json()).toEqual({ code: 'provider-unknown' })
    expect(fetcher).toHaveBeenCalledOnce()
    const ledger = [...store.docs.entries()].find(([path]) => path.startsWith(guardPath('req_')))![1]
    expect(ledger).toMatchObject({ state: 'unknown', started: 1, reserved: 0 })
  })
  it.each(cases)('%s counts both explicit model-not-found fallback attempts', async (operation, runtime, output, expected) => {
    const fetcher = vi.fn(async () => sdkResponse(output))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 404, message: 'synthetic model not found', status: 'NOT_FOUND' } }), { status: 404, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetcher)
    const response = await createReceiptOcrHandler(runtime(), operation)(input())
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject(expected)
    expect(fetcher).toHaveBeenCalledTimes(2)
    const daily = [...store.docs.entries()].find(([path]) => path.startsWith(guardPath('day_')))![1]
    expect(daily).toMatchObject({ spent: 2, reserved: 0 })
  })
  it.each(cases)('%s allows two consecutive uploads after a confirmed provider rejection', async (operation, runtime, output, expected) => {
    const fetcher = vi.fn(async () => sdkResponse(output))
      .mockResolvedValueOnce(Response.json({ error: { code: 400, message: 'synthetic rejection', status: 'INVALID_ARGUMENT' } }, { status: 400 }))
    vi.stubGlobal('fetch', fetcher)
    const handler = createReceiptOcrHandler(runtime(), operation)
    const failed = await handler(input())
    expect(failed.status).toBe(503)
    expect(await failed.json()).toEqual({ code: 'provider' })
    expect(store.docs.get(guardPath('leases'))?.slots).toEqual([])
    for (let upload = 0; upload < 2; upload++) {
      const fresh = await handler(input())
      expect(fresh.status).toBe(200)
      expect(await fresh.json()).toMatchObject(expected)
    }
    expect(fetcher).toHaveBeenCalledTimes(3)
    const daily = [...store.docs.entries()].find(([path]) => path.startsWith(guardPath('day_')))![1]
    expect(daily).toMatchObject({ spent: 3, reserved: 0 })
  })
  it.each(cases)('%s completes normally, then recovers a different request after an uncertain gateway outcome', async (operation, runtime, output, expected) => {
    const fetcher = vi.fn(async () => sdkResponse(output)); vi.stubGlobal('fetch', fetcher)
    const handler = createReceiptOcrHandler(runtime(), operation)
    const response = await handler(input())
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject(expected)
    expect(fetcher).toHaveBeenCalledOnce()
    const uncertainKey = `${store.now}.${randomUUID()}`
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 502, message: 'synthetic gateway', status: 'UNAVAILABLE' } }), { status: 502 }))
    const failed = await handler(input(uncertainKey))
    expect(failed.status).toBe(503); expect(await failed.json()).toEqual({ code: 'provider-unknown' })
    expect(fetcher).toHaveBeenCalledTimes(2)
    const lease = (store.docs.get(guardPath('leases'))!.slots as Array<{ requestId: string; until: number }>)[0]
    store.now = lease.until + leaseCooldownMs - 1
    // 夹具同时推进 Cloud Firestore 快照时间及 worker 墙钟。
    vi.spyOn(Date, 'now').mockImplementation(() => store.now)
    expect((await handler(input())).status).toBe(429)
    expect(fetcher).toHaveBeenCalledTimes(2)
    store.now++
    const fresh = await handler(input())
    expect(fresh.status).toBe(200); expect(await fresh.json()).toMatchObject(expected)
    expect((await handler(input(uncertainKey))).status).toBe(409)
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(store.docs.get(guardPath(`req_${lease.requestId}`))).toMatchObject({ state: 'unknown', inFlight: true, reserved: 0, leaseRetiredAt: store.now })
    const daily = [...store.docs.entries()].find(([path]) => path.startsWith(guardPath('day_')))![1]
    expect(daily).toMatchObject({ spent: 3, reserved: 0 })
  })
})
