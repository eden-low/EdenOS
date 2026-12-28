// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { receiptTrialHeader, receiptTrialName } from '../shared/receiptTrial'
import { createImageAiBudget, guardPath, receiptTrialModel } from './imageAiBudget'
import { createImageAiFunction } from './imageAiFunction'
import type { ImageExecution } from './imageAiExecution'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'

const build = vi.hoisted(() => ({ scope: 'staging', start: 0 }))
vi.mock('./imageAiBuildContext', () => ({
  get imageAiBuildScope() { return build.scope },
  get imageAiReceiptTrialStart() { return build.start },
  imageAiReceiptTimingGrant: null, imageAiRuntimeSampleGrant: null,
}))
const sample = readFileSync(new URL('./fixtures/receipt-a.png', import.meta.url))
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

beforeEach(() => {
  build.scope = 'staging'
  build.start = Date.now() - 1000
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json({})))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

function fixture() {
  const store = new MemoryGuardStore()
  const policy = testImagePolicy()
  policy.scopes.staging.allowedUids = ['alice']
  store.docs.set(guardPath('policy'), { ...policy })
  const budget = createImageAiBudget(store)
  const dependencies = {
    isConfigured: () => true,
    verifyToken: vi.fn(async () => ({ uid: 'alice', google: true })),
    getBudget: () => ({ budget, scope: build.scope === 'production' ? 'production' as const : 'staging' as const }),
    extract: (_input: unknown, execution: ImageExecution) => execution.attempt(receiptTrialModel, async options => {
      await options.fetch('https://transport.invalid/', { method: 'POST', signal: options.signal })
      options.markSdkDecoded?.({ promptTokenCount: 123, candidatesTokenCount: 45 }, receiptTrialModel)
      options.markJsonParseStart?.()
      options.markJsonParseEnd?.(true)
      return { merchant: 'SYNTHETIC CAFE', currency: 'MYR', amountSen: 1470 }
    }),
  }
  const handler = createImageAiFunction(createReceiptOcrHandler(dependencies), 'receipt-ocr',
    { inspectAdmin: vi.fn(), hybridReceipt: true })
  async function submit(extraField?: string) {
    const form = new FormData()
    form.set('image', new Blob([new Uint8Array(sample)], { type: 'image/png' }), 'synthetic.png')
    if (extraField) form.append(extraField, new Blob(['extra']), 'extra.png')
    const request = new Request('https://app.invalid/', { method: 'POST', body: form })
    return handler({ httpMethod: 'POST', headers: {
      'content-type': request.headers.get('content-type')!, authorization: 'Bearer fake-private-token',
      'Idempotency-Key': store.now + '.' + randomUUID(), [receiptTrialHeader]: receiptTrialName,
      'X-EdenOS-Correlation': 'client-provided', 'X-EdenOS-Admission': 'accepted',
    }, body: Buffer.from(await request.arrayBuffer()).toString('base64'), isBase64Encoded: true },
    { getRemainingTimeInMillis: () => 30000 })
  }
  return { store, budget, submit, dependencies, handler }
}

it('proves admission and correlates a successful dispatch with the same sanitized timing log', async () => {
  const s = fixture()
  const success = await s.submit()
  expect(success.statusCode).toBe(200)
  const id = success.headers['x-edenos-correlation']
  expect(id).toMatch(uuid)
  expect(success.headers['x-edenos-admission']).toBe('accepted')
  expect(console.info).toHaveBeenCalledOnce()
  const timing = vi.mocked(console.info).mock.calls[0][1]
  expect(JSON.parse(timing)).toMatchObject({ correlation: id, admission: 'accepted', settlementState: 'ended',
    trialMerchantMatch: true, trialAmountMatch: true, trialMyrEvidence: true, httpStatus: 200,
    attempts: [{ requestedModel: receiptTrialModel, modelVersion: receiptTrialModel, jsonParseOk: true,
      tokens: { promptTokenCount: 123, candidatesTokenCount: 45 } }],
    stages: { authenticationMs: expect.any(Number), settlementMs: expect.any(Number),
      attempts: [{ firestoreAdmissionMs: expect.any(Number), firstResponseMs: expect.any(Number) }] } })
  expect(timing).not.toMatch(/client-provided|alice|fake-private-token|SYNTHETIC CAFE|iVBOR|synthetic.png/)
  const repeat = await s.submit()
  expect(repeat.statusCode).toBe(409)
  expect(repeat.headers['x-edenos-admission']).toBe('rejected')
  expect(repeat.headers['x-edenos-correlation']).toMatch(uuid)
  expect(repeat.headers['x-edenos-correlation']).not.toBe(id)
  expect(fetch).toHaveBeenCalledOnce()
  expect(console.info).toHaveBeenCalledOnce()
})

it('never infers rejection when a transaction commits but its acknowledgement is lost', async () => {
  const s = fixture()
  const admit = s.budget.admit
  vi.spyOn(s.budget, 'admit').mockImplementation(async (...args) => {
    await admit(...args)
    throw Error('synthetic missing acknowledgement')
  })
  const response = await s.submit()
  expect(response.statusCode).toBe(503)
  expect(response.headers['x-edenos-admission']).toBeUndefined()
  expect(response.headers['x-edenos-correlation']).toMatch(uuid)
  expect(fetch).not.toHaveBeenCalled()
  expect(console.info).not.toHaveBeenCalled()
  expect(s.store.writes).toBeGreaterThan(0)
})

it.each(['image', 'other'])('rejects an extra multipart field named %s before admission', async field => {
  const s = fixture()
  const response = await s.submit(field)
  expect(response.statusCode).toBe(403)
  expect(response.headers['x-edenos-admission']).toBe('rejected')
  expect(fetch).not.toHaveBeenCalled()
  expect(s.store.reads).toBe(0)
  expect(s.store.writes).toBe(0)
})

it('reports a committed admission independently of an unknown provider outcome', async () => {
  const s = fixture()
  vi.mocked(fetch).mockRejectedValueOnce(new Error('synthetic transport failure'))
  const response = await s.submit()
  expect(response.statusCode).toBe(503)
  expect(response.headers['x-edenos-admission']).toBe('accepted')
  expect(response.headers['x-image-ai-request-state']).toBe('unknown')
  expect(response.headers['x-edenos-correlation']).toMatch(uuid)
  expect(fetch).toHaveBeenCalledOnce()
  expect((await s.submit()).statusCode).toBe(409)
  expect(fetch).toHaveBeenCalledOnce()
})

it('does not expose trial headers, correlation or timing in Production even with a supplied marker', async () => {
  build.scope = 'production'
  const response = await fixture().submit()
  expect(response.statusCode).toBe(200)
  expect(response.headers['x-edenos-admission']).toBeUndefined()
  expect(response.headers['x-edenos-correlation']).toBeUndefined()
  expect(console.info).not.toHaveBeenCalled()
})

it('rejects a Guest before admission and does not enable timing probes', async () => {
  const s = fixture()
  s.dependencies.verifyToken.mockResolvedValueOnce({ uid: 'guest', google: false })
  const response = await s.submit()
  expect(response.statusCode).toBe(403)
  expect(response.headers['x-edenos-admission']).toBe('rejected')
  expect(response.headers['x-edenos-correlation']).toMatch(uuid)
  expect(console.info).not.toHaveBeenCalled()
  for (const mode of ['v1', 'timing-v2']) {
    const probe = await s.handler({ httpMethod: 'POST', body: null, headers: { 'x-edenos-runtime-diagnostic': mode } })
    expect(probe.statusCode).toBe(404)
  }
  expect(s.store.reads).toBe(0)
  expect(fetch).not.toHaveBeenCalled()
})
