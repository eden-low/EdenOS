// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { createImageAiBudget, digest, guardPath, receiptTrialModel, validationAccess, budgetWindow } from './imageAiBudget'
import { createImageRequestTime } from './imageAiTiming'
import { createImageAiTimingTrace } from './imageAiTimingTrace'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { createReceiptEligibility } from './receiptEligibility'
import { extractSingleReceipt, takeValidationAmount } from './receiptExtraction'
import { createGeminiReceiptProvider } from './geminiReceiptProvider'
import { MemoryGuardStore, testImagePolicy, unitImageExecution } from './testSupport/imageAi'
import { checkCloudFields } from '../src/ocr/receiptReview'

const grant = vi.hoisted(() => Date.now() - 60000)
vi.mock('./validationBuild', () => ({ validationGrant: grant, diagnosticGrant: null }))
vi.mock('./imageAiBuildContext', () => ({ imageAiBuildScope: 'staging', imageAiReceiptTrialStart: null }))
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const sample = {
  merchant: null, purchaseContext: 'Wallet', category: null,
  receiptDate: '2026-01-17', dateEvidence: '17/01/2026',
  transactionEvidence: '交易类型：现金回扣', statusEvidence: '状态：成功',
  amountEvidence: '+RM0.01', ambiguousAmount: false, amountSen: 1,
}
const setup = () => {
  const store = new MemoryGuardStore()
  const policy = testImagePolicy()
  policy.scopes.staging.allowedUids = ['owner']
  store.docs.set(guardPath('policy'), { ...policy })
  const budget = createImageAiBudget(store)
  const status = () => validationAccess(store, 'staging', 'owner', grant, 'status')
  const open = () => validationAccess(store, 'staging', 'owner', grant, 'open')
  const verifyToken = async (token: string) => ({ uid: token, google: token !== 'guest' })
  const control = createReceiptEligibility({ configured: () => true, verifyToken, checkAccess: async () => {},
    validation: (uid, start, action, proof) => validationAccess(store, 'staging', uid, start, action, proof) })
  const stop = (body?: string) => control(new Request('https://example.test/', { method: 'POST', body,
    headers: { Authorization: 'Bearer owner', 'X-EdenOS-Validation': 'stop' } }))
  // The real SDK and single-send transport terminate at an in-memory synthetic response.
  const stub = vi.fn(async () => Response.json({ modelVersion: receiptTrialModel,
    candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(sample) }] } }] }))
  vi.stubGlobal('fetch', stub)
  const provider = createGeminiReceiptProvider('offline-only', 'C')
  const handler = createReceiptOcrHandler({ verifyToken, singleReceipt: true,
    isConfigured: () => true, getBudget: () => ({ scope: 'staging', budget }),
    extract: (input, execution) => extractSingleReceipt(provider, input, receiptTrialModel, execution) })
  const trace = createImageAiTimingTrace(randomUUID())
  const send = (uid = 'owner', inspect = true) => {
    const body = new FormData()
    body.set('image', new Blob([new Uint8Array([137,80,78,71,13,10,26,10])], { type: 'image/png' }))
    return handler(new Request('https://example.test/', { method: 'POST', body,
      headers: { Authorization: 'Bearer ' + uid, 'X-EdenOS-Receipt-Trial': 'phase446-0',
        'Idempotency-Key': Date.now() + '.' + randomUUID(), 'X-EdenOS-Consent': 'redacted-single-upload',
        ...(inspect ? { 'X-EdenOS-Amount-View': 'session-only' } : {}) } }),
    createImageRequestTime(() => 30000, trace, true), trace)
  }
  return { store, status, open, stop, send, trace, stub, budget }
}

it('keeps the diagnostic separate through SDK decoding, settlement and client validation', async () => {
  const { store, status, open, send, trace, stub } = setup()
  expect(await open()).toMatchObject({ todayRemaining: 4, sendableNow: 1 })
  for (const uid of ['guest', 'other']) expect((await send(uid)).status).toBe(403)
  expect(stub).not.toHaveBeenCalled()
  const response = await send()
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toContain('no-store')
  const body = await response.json()
  expect(body.validationAmount).toEqual({ phase: 'extracted', candidateSen: 1, currency: 'MYR',
    serverReviewSen: 1, serverExpenseSen: null })
  expect(body.amountSen).toBeNull()
  const checked = checkCloudFields({ title: '', decision: body.decision, diagnostics: body.diagnostics,
    currency: body.currency, amountIssue: body.amountIssue })
  expect(checked.decision).toMatchObject({ direction: 'cashback', reviewSen: 1 })
  expect(checked.amountSen).toBeUndefined()
  expect(checked).not.toHaveProperty('validationAmount')
  expect(JSON.stringify(body)).not.toMatch(/transactionEvidence|statusEvidence|amountEvidence|purchaseContext|现金回扣/)
  expect(JSON.stringify([trace, ...store.docs.values()])).not.toMatch(/candidateSen|serverReviewSen|validationAmount|inspectAmounts|amountSen|0\.01|现金回扣/)
  expect(trace.settlementState).toBe('ended')
  expect(stub).toHaveBeenCalledOnce()
  expect(await status()).toMatchObject({ state: 'held', holdReason: 'direction-risk', todayRemaining: 3, sendableNow: 0 })
  expect((await send()).ok).toBe(false)
  expect(stub).toHaveBeenCalledOnce()
})

it('does not return diagnostics for legacy callers or unconfirmed settlement', async () => {
  const { open, send } = setup()
  await open()
  const previous = await send('owner', false)
  expect(previous.status).toBe(200)
  expect(await previous.json()).not.toHaveProperty('validationAmount')
  const failed = setup()
  await failed.open()
  vi.spyOn(failed.budget, 'finish').mockRejectedValueOnce(new Error('offline'))
  const res = await failed.send()
  expect(res.status).toBe(503)
  expect(await res.text()).not.toMatch(/validationAmount|candidateSen|reviewSen|validationProof/)
})

it.each([1, 0, -1, 10, 100, 27600, 2300, 2389, null, '0.01', 0.01])(
  'keeps raw integer minor units display-only even with conflicting evidence (%s)', async raw => {
    const extract = (diagnose: boolean) => extractSingleReceipt({
      extract: async () => ({ ...sample, amountSen: raw, amountEvidence: 'Wallet balance RM999.98' }),
    }, { image: new Uint8Array(), mimeType: 'image/png' }, receiptTrialModel,
    { ...unitImageExecution, validationAmounts: diagnose })
    expect(takeValidationAmount(await extract(false))).toBeUndefined()
    const result = await extract(true)
    expect(result.amountSen).toBeNull()
    expect(result.decision?.reviewSen).toBeUndefined()
    expect(JSON.stringify(result)).not.toMatch(/candidateSen|validationAmount/)
    expect(takeValidationAmount(structuredClone(result))).toBeUndefined()
    expect(takeValidationAmount(result)).toMatchObject({
      candidateSen: Number.isSafeInteger(raw) ? raw : null,
      phase: raw === null ? 'missing' : typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 ? 'extracted' : 'invalid',
      serverReviewSen: null, serverExpenseSen: null,
    })
    expect(takeValidationAmount(result)).toBeUndefined()
  })

it.each([
  [{ amountSen: 10 }, 'number-mismatch'],
  [{ amountSen: 1, amountEvidence: 'RM0.01 / 0.10' }, 'multiple-numbers'],
  [{ ambiguousAmount: true }, 'model-ambiguous'],
  [{ amountSen: -1 }, 'schema-invalid'],
  [{ amountEvidence: '' }, 'no-number'],
] as const)('reports a bounded cause for %j', async (patch, detail) => {
  const result = await extractSingleReceipt({ extract: async () => ({ ...sample, ...patch }) },
    { image: new Uint8Array(), mimeType: 'image/png' }, receiptTrialModel,
    { ...unitImageExecution, validationAmounts: true })
  expect(takeValidationAmount(result)?.detail).toBe(detail)
  expect(result.diagnostics).not.toHaveProperty('detail')
  expect(result.amountSen).toBeNull()
})

it('requires distinct stop intent and keeps halted usage separate from the budget', async () => {
  const { open, status, stop, store, send, stub } = setup()
  await open()
  expect((await stop()).status).toBe(400)
  expect((await stop('exit')).status).toBe(400)
  expect((await status()).state).toBe('ready')
  expect((await stop('stop-entire-window')).status).toBe(200)
  const before = structuredClone(store.docs)
  expect(await status()).toMatchObject({ state: 'halted', sendableNow: 0, todayRemaining: 4 })
  expect((await send()).ok).toBe(false)
  expect(stub).not.toHaveBeenCalled()
  expect(store.docs).toEqual(before)
})

it('observes live reservation and slot limits without spending or releasing a lease', async () => {
  const { open, status, store } = setup()
  // Start at 08:00 MYT so the cooldown never crosses a budget day.
  store.now = (Math.floor(store.now / 86400000) + 1) * 86400000
  await open()
  const { day } = budgetWindow(store.now)
  const uidHash = digest('owner')
  store.docs.set(guardPath('uid_' + uidHash + '_' + day), { spent: 1, stagingSpent: 1, reserved: 1,
    stagingReserved: 1, retainUntilMs: store.now + 100000 })
  store.docs.set(guardPath('leases'), { slots: [{ uidHash, scope: 'staging', until: store.now + 90000,
    requestId: 'occupied', owner: 'other', inFlight: true, quarantined: false }] })
  const writes = store.writes
  expect(await status()).toMatchObject({ state: 'waiting', sendableNow: 0, todayRemaining: 2 })
  store.now += 390001
  expect(await status()).toMatchObject({ state: 'ready', sendableNow: 1, todayRemaining: 2 })
  expect(store.docs.get(guardPath('leases'))?.slots).toHaveLength(1)
  store.docs.set(guardPath('leases'), { slots: [] })
  expect(await status()).toMatchObject({ state: 'ready', sendableNow: 1, todayRemaining: 2 })
  expect(store.writes).toBe(writes)
})
