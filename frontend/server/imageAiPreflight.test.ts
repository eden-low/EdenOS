// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createImageAiBudget, guardPath, readImagePolicy } from './imageAiBudget'
import { createTimedImageHandler as createReceiptOcrHandler } from './testSupport/timedImageHandler'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'
import { createGeminiReceiptProvider } from './geminiReceiptProvider'
import { createGeminiFitnessProvider } from './geminiFitnessProvider'
import { createGeminiBatchTransactionProvider } from './geminiBatchTransactionProvider'

afterEach(() => vi.unstubAllGlobals())
describe('deployment preflight isolation', () => {
  it.each(['receipt-ocr', 'fitness-screenshot', 'batch-transactions-screenshot'] as const)('rejects a legacy request without a key before budget/provider on %s', async (operation) => {
    const budget = vi.fn(), extract = vi.fn()
    const handler = createReceiptOcrHandler({ verifyToken: async () => ({ uid: 'alice', google: true }),
      isConfigured: () => true, getBudget: budget, extract }, operation)
    const result = await handler(new Request('http://localhost/', { method: 'POST', headers: { Authorization: 'Bearer synthetic' } }))
    expect(result.status).toBe(400)
    expect(await result.json()).toEqual({ code: 'request-key' })
    expect(result.headers.get('Cache-Control')).toBe('no-store')
    expect(budget).not.toHaveBeenCalled(); expect(extract).not.toHaveBeenCalled()
  })
  it.each([0, -1, 1.5, NaN, Infinity, true, '20', 1_000_001])('fails closed for invalid numeric policy %s', (value) => {
    const policy = testImagePolicy()
    expect(() => readImagePolicy({ ...policy, limits: { ...policy.limits, uidDaily: value } })).toThrow('budget-unavailable')
  })
  it('keeps both uncertain slots blocked after expiry and cannot recover without terminal evidence', async () => {
    const store = new MemoryGuardStore(), policy = testImagePolicy()
    store.docs.set(guardPath('policy'), policy as unknown as Record<string, unknown>)
    const b = createImageAiBudget(store)
    const reserve = (uid: string) => b.reserve({ uid, operation: 'receipt-ocr', scope: 'production',
      key: `${store.now}.${randomUUID()}`, bodyHash: 'synthetic', remainingMs: 45000 })
    const handles = await Promise.all([reserve('alice'), reserve('bob')])
    for (const handle of handles) { await b.start(handle, 'mock'); await b.finish(handle, 'failed') }
    store.now += 90001
    await expect(reserve('charlie')).rejects.toMatchObject({ code: 'ai-busy' })
    policy.enabled = false
    for (const handle of handles) await expect(b.recover(handle, 'preflight_incident', false)).rejects.toMatchObject({ code: 'recovery-not-safe' })
    expect(store.docs.get(guardPath('leases'))?.slots).toHaveLength(2)
  })
  it('demonstrates residual read cost for repeatedly rejected approved UID without invoking a provider', async () => {
    const store = new MemoryGuardStore(), policy = testImagePolicy(); policy.limits.uidDaily = 1
    store.docs.set(guardPath('policy'), policy as unknown as Record<string, unknown>)
    const b = createImageAiBudget(store)
    const reserve = () => b.reserve({ uid: 'alice', operation: 'receipt-ocr', scope: 'production',
      key: `${store.now}.${randomUUID()}`, bodyHash: 'synthetic', remainingMs: 45000 })
    const first = await reserve(); await b.start(first, 'mock'); await b.completed(first); await b.finish(first, 'done')
    const initialReads = store.reads, initialWrites = store.writes
    for (let i = 0; i < 3; i++) await expect(reserve()).rejects.toMatchObject({ code: 'ai-quota' })
    expect(store.reads - initialReads).toBe(9)
    expect(store.writes).toBe(initialWrites)
  })
  it.each(['receipt', 'fitness', 'batch'] as const)('uses exactly one SDK transmission on recoverable error for %s', async (kind) => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: { code: 503, message: 'synthetic', status: 'UNAVAILABLE' } }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetcher)
    const input = { image: new Uint8Array([1]), mimeType: 'image/png' as const }
    const key = 'test-only-not-a-credential'
    const provider = kind === 'receipt' ? createGeminiReceiptProvider(key).extract : kind === 'fitness' ? createGeminiFitnessProvider(key) : createGeminiBatchTransactionProvider(key)
    await expect(provider(input, 'test-model')).rejects.toThrow()
    expect(fetcher).toHaveBeenCalledOnce()
  })
})
