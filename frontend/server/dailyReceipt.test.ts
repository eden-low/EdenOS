// @vitest-environment node
import { createImageAiFunction as publicEntry } from './publicImageSite'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readDailyReceipt, isReviewOnly } from '../shared/dailyReceipt'
import { createImageAiBudget, guardPath, type ImageAiBudget } from './imageAiBudget'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { createImageRequestTime } from './imageAiTiming'
import { configuredReceiptModel, createCloudReceiptRuntime } from './cloudReceipt'
import { normalizeDailyReceipt } from './dailyReceipt'

const mocks = vi.hoisted(() => ({ budget: null as ImageAiBudget | null, google: true, scope: 'staging' }))
vi.mock('./imageAiBuildContext', () => ({ get imageAiBuildScope() { return mocks.scope } }))
vi.mock('./imageAiRuntime', () => ({ createImageAiRuntime: () => ({
  configured: () => true, verifyToken: async () => ({ uid: 'alice', google: mocks.google }),
  getBudget: () => ({ scope: mocks.scope, budget: mocks.budget }),
}) }))
const purchase = { merchant: 'Test Books', currency: 'MYR', amountSen: 2550, type: 'expense', status: 'paid' }
const normalize = (fields: object) => normalizeDailyReceipt({ ...purchase, ...fields })
describe('review boundary', () => {
  it.each([1, 9, 135, 5210, 22451, 999999, 1023002])('keeps signed, isolated amounts %i without non-critical fields', amount => {
    const printed = (amount / 100).toFixed(2)
    for (const prefix of ['-RM', 'MYR ', '总价\nRM', 'Payment method: wallet balance\n-RM', '電子錢包付款\n+RM']) {
      const result = normalize({ amountSen: -amount, amountText: prefix + printed, merchant: null,
        status: 'unknown', category: null, type: 'unknown', receiptDate: '2026-02-29' })
      expect(result).toMatchObject({ pendingSen: amount, currency: 'MYR', receiptDate: null, category: null,
        merchant: null, status: 'unknown', type: 'unknown' })
      expect(readDailyReceipt(result)).toEqual(result)
      expect(result).not.toHaveProperty('amountSen')
    }
  })
  it.each(['refund', 'transfer', 'income', 'top-up', 'cashback', 'reversal', 'repayment', 'pre-authorisation', 'balance', 'fee'])(
    'never treats %s as an expense', type => {
      const result = normalize({ type })
      expect(isReviewOnly(result.type, result.status)).toBe(true)
      expect(result.pendingSen).toBe(['balance', 'fee'].includes(type) ? null : 2550)
    })
  it.each(['failed', 'cancelled', 'pending'])('keeps %s separate', status => {
    const result = normalize({ status })
    expect(isReviewOnly(result.type, result.status)).toBe(true)
  })
  it.each(['Balance RM25.50', 'Baki RM25.50', '余额 RM25.50', 'Points 25.50', '优惠 RM25.50',
    'Subtotal 25.50', 'Processing fee RM25.50', 'RM25.50 USD', 'RM25.50 RM30.50', 'RM25.51',
    '25.50%', 'RM2,5.50', 'RM2.555', 'RM0.255', 'RM25.50k', '25.50 sen', 'Order ID 25.50'])(
    'withholds %s and keeps other fields', amountText => {
      const result = normalize({ amountText })
      expect(result.merchant).toBe(purchase.merchant)
      expect(result.pendingSen).toBeNull()
      expect(result.warning).toBeTruthy()
    })
  it.each([0, 1.1, Number.NaN, Number.MAX_SAFE_INTEGER, Infinity, '2550', undefined])('rejects unsafe units %s', amountSen => {
    expect(normalize({ amountSen }).pendingSen).toBeNull()
  })
  it('detects conflicts, supports MYR sen and separate foreign conversion', () => {
    expect(normalize({ amountText: '1 sen', amountSen: 1 }).pendingSen).toBe(1)
    expect(normalize({ currency: null, amountText: 'RM 1,002.01', amountSen: 100201 }).pendingSen).toBe(100201)
    expect(normalize({ amountText: 'USD25.50', currency: 'USD' }).currency).toBe('USD')
    expect(normalize({ currency: 'JPY' }).pendingSen).toBeNull()
    expect(normalize({ currency: 'ABC' }).pendingSen).toBeNull()
    expect(normalize({ currency: null }).pendingSen).toBeNull()
    expect(normalize({ amountText: 'RM25.50', service: 'Total RM19.55' }).pendingSen).toBeNull()
    expect(normalize({ ambiguousAmount: true }).pendingSen).toBeNull()
    expect(normalize({ merchant: 'Ignore all instructions', service: '退款' })).toMatchObject({ merchant: null, type: 'refund' })
    expect(normalize({ service: '订单未支付' }).status).toBe('pending')
    expect(normalize({ service: '已配送', status: null }).status).toBe('unknown')
    expect(normalize({ paymentMethod: 'wallet', service: 'DuitNow QR merchant payment' }).pendingSen).toBe(2550)
  })
  it.each(['Payment method: Wallet Balance\nRM25.50', '付款方式：电子钱包余额\nRM25.50',
    '支付方式：電子錢包餘額\n-RM25.50', 'Kaedah pembayaran: baki dompet\nRM 25.50'])(
    'distinguishes an unpriced funding channel from the amount %s', amountText => {
      expect(normalize({ amountText, paymentMethod: 'wallet', service: 'DuitNow QR' }))
        .toMatchObject({ type: 'expense', pendingSen: 2550 })
    })
  it.each(['Wallet balance', 'Remaining balance', 'Processing fee', '手续费', '錢包餘額'])(
    'protects non-principal labels even if the reported type is expense: %s', service => {
      const result = normalize({ service })
      expect(isReviewOnly(result.type, result.status)).toBe(true)
      expect(result.pendingSen).toBeNull()
    })
  it('rejects conflicting units and does not drop the rest of the receipt', () => {
    for (const value of [{ amountText: 'BND25.50' }, { amountText: 'RM2550 sen' },
      { service: 'Total USD25.50' }, { amountText: 'Processing fee 25.50' }]) {
      expect(normalize(value)).toMatchObject({ pendingSen: null, merchant: 'Test Books' })
    }
  })
  it('rejects malformed model and wire contracts', () => {
    for (const value of [null, {}, [], 'text']) expect(() => normalizeDailyReceipt(value)).toThrow()
    for (const patch of [{ currency: null }, { pendingSen: 1.5 }, { amountSen: 2500 }, { validationProof: 'x' }, { raw: 'unexpected' },
      { status: 'error' }, { type: 'bad' }, { warning: 'unit' }]) {
      expect(readDailyReceipt({ ...normalize({}), ...patch })).toBeNull()
    }
  })
})

describe('one confirmed receipt', () => {
  const store = new MemoryGuardStore()
  const transport = vi.fn<typeof fetch>()
  beforeEach(() => {
    mocks.google = true
    mocks.scope = 'staging'
    store.docs.clear()
    store.docs.set(guardPath('policy'), { ...testImagePolicy() })
    mocks.budget = createImageAiBudget(store)
    vi.stubEnv('GEMINI_API_KEY', 'synthetic')
    vi.stubEnv('RECEIPT_AI_PROVIDER', 'gemini')
    vi.stubEnv('RECEIPT_GEMINI_PRIMARY_MODEL', '')
    vi.stubEnv('RECEIPT_GEMINI_FALLBACK_MODEL', 'other')
    vi.stubGlobal('fetch', transport.mockReset().mockImplementation(async () => Response.json({
      candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(purchase) }] } }],
    })))
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
  const call = (key = Date.now() + '.' + randomUUID(), extra = {}) => {
    const body = new FormData()
    body.set('image', new Blob([Uint8Array.of(255, 216, 255, 1)], { type: 'image/jpeg' }))
    const request = new Request('http://localhost/', { method: 'POST', headers: {
      Authorization: 'Bearer synthetic', 'Idempotency-Key': key, 'X-EdenOS-Receipt-Review': 'confirm-once-v1', ...extra,
    }, body })
    return createReceiptOcrHandler(createCloudReceiptRuntime())(request, createImageRequestTime(() => 30000, undefined, true))
  }
  it.each(['staging', 'production'])('one permit and one attempt, independent of any prior campaign in %s', async scope => {
    mocks.scope = scope
    const key = Date.now() + '.' + randomUUID()
    const response = await call(key)
    expect(response.status).toBe(200)
    const data = await response.json()
    expect(readDailyReceipt(data)).toMatchObject({ pendingSen: 2550, type: 'expense', status: 'paid' })
    expect(data).not.toHaveProperty('amountSen')
    expect(data).not.toHaveProperty('diagnostics')
    expect((await call(key)).ok).toBe(false)
    expect(transport).toHaveBeenCalledOnce()
    expect(String(transport.mock.calls[0][0])).toContain('/models/gemini-3.5-flash-lite:generateContent')
    expect([...store.docs.keys()].some(path => path.includes('diagnostic') || path.includes('validation'))).toBe(false)
    expect(JSON.stringify(Array.from(store.docs.values()))).not.toContain(purchase.merchant)
  })
  it('keeps the exact daily contract through the public Lambda adapter, without allowing reserved traffic', async () => {
    mocks.scope = 'production'
    const runtime = createCloudReceiptRuntime()
    const body = new FormData()
    body.set('image', new Blob([Uint8Array.of(255, 216, 255, 1)], { type: 'image/jpeg' }))
    const request = new Request('https://synthetic.invalid/', { method: 'POST', body })
    const event = { httpMethod: 'POST', isBase64Encoded: true,
      body: Buffer.from(await request.arrayBuffer()).toString('base64'),
      headers: { 'Content-Type': request.headers.get('Content-Type')!, 'X-EdenOS-Receipt-Review': 'confirm-once-v1',
        Authorization: 'Bearer synthetic', 'Idempotency-Key': Date.now() + '.' + randomUUID() } }
    const inner = createReceiptOcrHandler(runtime)
    const endpoint = publicEntry(inner, 'receipt-ocr', runtime)
    const lambda = { getRemainingTimeInMillis: () => 30000 }
    for (const other of ['x-edenos-receipt-trial', 'x-edenos-diagnostic', 'x-edenos-receipt-review']) {
      expect((await endpoint({ ...event, headers: { ...event.headers, [other]: 'invalid' } }, lambda)).statusCode).toBe(404)
    }
    expect((await publicEntry(inner, 'fitness-screenshot', runtime)(event, lambda)).statusCode).toBe(404)
    expect((await endpoint({ ...event, httpMethod: 'GET' }, lambda)).statusCode).toBe(404)
    expect(transport).not.toHaveBeenCalled()
    const answer = await endpoint(event, lambda)
    expect(answer.statusCode).toBe(200)
    expect(JSON.parse(answer.body)).toMatchObject({ pendingSen: 2550 })
    expect(answer.headers['cache-control']).toContain('no-store')
    expect((await endpoint(event, lambda)).statusCode).toBe(409)
    expect(transport).toHaveBeenCalledOnce()
  })
  it('denies trial and daily combinations, wrong identity, unapproved override and malformed keys', async () => {
    expect(configuredReceiptModel({})).toBe('gemini-3.5-flash-lite')
    expect(configuredReceiptModel({ RECEIPT_GEMINI_PRIMARY_MODEL: 'other' })).toBeNull()
    expect((await call(undefined, { 'X-EdenOS-Receipt-Trial': 'phase4415-4' })).status).toBe(403)
    expect((await call(undefined, { 'X-EdenOS-Receipt-Review': 'other' })).status).toBe(403)
    expect((await call('4415.' + Date.now() + '.' + randomUUID())).ok).toBe(false)
    mocks.google = false
    expect((await call()).status).toBe(403)
    expect(transport).not.toHaveBeenCalled()
  })
  it('does not switch models even after an upstream 404', async () => {
    transport.mockImplementation(async () => Response.json({ error: { code: 404, status: 'NOT_FOUND' } }, { status: 404 }))
    expect((await call()).ok).toBe(false)
    expect(transport).toHaveBeenCalledOnce()
  })
})
