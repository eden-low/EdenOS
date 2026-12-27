// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { receiptTrialHeader, receiptTrialName, matchesTrialReceipt } from '../shared/receiptTrial'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { createImageRequestTime } from './imageAiTiming'
import { createImageAiBudget, guardPath, receiptTrialModel, type ImageOperation } from './imageAiBudget'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'
import type { ImageExecution } from './imageAiExecution'

const build = vi.hoisted(() => ({ start: Date.now() - 1000 as number | null }))
vi.mock('./imageAiBuildContext', () => ({ imageAiBuildScope: 'staging', get imageAiReceiptTrialStart() { return build.start } }))
vi.mock('../shared/receiptTrial', async original => {
  const real = await original<typeof import('../shared/receiptTrial')>()
  return { ...real, matchesTrialReceipt: vi.fn(real.matchesTrialReceipt) }
})
afterEach(() => { vi.mocked(matchesTrialReceipt).mockReset(); vi.restoreAllMocks(); build.start = Date.now() - 1000 })

function fixture(operation: ImageOperation = 'receipt-ocr', uid = 'alice', google = true) {
  const store = new MemoryGuardStore(), policy = testImagePolicy()
  policy.scopes.staging.allowedUids = ['alice']
  store.docs.set(guardPath('policy'), { ...policy })
  const budget = createImageAiBudget(store)
  const model = vi.fn(async () => ({ amountSen: 1470 }))
  const deps = { verifyToken: async () => ({ uid, google }), isConfigured: () => true,
    getBudget: () => ({ budget, scope: 'staging' as const }),
    extract: vi.fn(async (_input, execution: ImageExecution) => execution.attempt(receiptTrialModel, model)) }
  const handler = createReceiptOcrHandler(deps, operation)
  function submit(marker: string | null = receiptTrialName) {
    const body = new FormData()
    body.set('image', new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' }))
    return handler(new Request('https://example.test/', { method: 'POST', body, headers: {
      Authorization: 'Bearer synthetic', 'Idempotency-Key': Date.now() + '.' + randomUUID(),
      ...(marker ? { [receiptTrialHeader]: marker } : {}) } }), createImageRequestTime(() => 30000, undefined, true))
  }
  return { model, submit, store, deps }
}
it('accepts only the original file fingerprint and a bounded trial marker', async () => {
  const s = fixture()
  expect((await s.submit(null)).status).toBe(403)
  expect((await s.submit('other')).status).toBe(403)
  expect((await s.submit()).status).toBe(403)
  vi.mocked(matchesTrialReceipt).mockReturnValue(true)
  for (const start of [Date.now() - 86400000, Date.now() + 30000, null]) {
    build.start = start
    expect((await s.submit()).status).toBe(403)
  }
  expect(s.deps.extract).not.toHaveBeenCalled()
  expect(s.store.writes).toBe(0)
})
it.each(['fitness-screenshot', 'batch-transactions-screenshot'] as const)('prevents a Staging %s model call', async op => {
  const s = fixture(op)
  vi.mocked(matchesTrialReceipt).mockReturnValue(true)
  expect((await s.submit()).status).toBe(403)
  expect(s.model).not.toHaveBeenCalled()
  expect(s.store.writes).toBe(0)
})
it.each([['alice', false], ['other', true]] as const)('does not grant a trial by marker alone', async (uid, google) => {
  const s = fixture('receipt-ocr', uid, google)
  vi.mocked(matchesTrialReceipt).mockReturnValue(true)
  expect((await s.submit()).status).toBe(403)
  expect(s.model).not.toHaveBeenCalled()
  expect(s.store.writes).toBe(0)
})
it('admits only one attempt across different browser keys, even after settlement', async () => {
  const s = fixture()
  vi.mocked(matchesTrialReceipt).mockReturnValue(true)
  const results = await Promise.all([s.submit(), s.submit()])
  expect(results.map(r => r.status).sort()).toEqual([200, 409])
  expect((await s.submit()).status).toBe(409)
  expect(s.model).toHaveBeenCalledTimes(1)
  expect(Array.from(s.store.docs).filter(([k]) => k.includes('/req_')).map(([, r]) => r.started)).toEqual([1])
})
