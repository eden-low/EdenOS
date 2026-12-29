// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { createImageAiFunction, createReceiptEligibility, staging } from './publicImageSite'
import { imageFeatureExports } from '../scripts/prepareCosmosDiagnostics'

const scope = vi.hoisted(() => ({ current: 'production' as string | null }))
vi.mock('./imageAiBuildContext', () => ({ get imageAiBuildScope() { return scope.current } }))
afterEach(() => { scope.current = 'production' })

it('selects isolated functions for Production and all previews', () => {
  expect(staging).toBeUndefined()
  for (const context of ['production', 'deploy-preview', 'branch-deploy']) {
    const env = { NETLIFY: 'true', BRANCH: 'main', CONTEXT: context }
    expect(imageFeatureExports(env)).toContain('publicImageSite')
    expect(imageFeatureExports({ ...env, BRANCH: 'staging' }).includes('stagingImageTools')).toBe(context === 'branch-deploy')
  }
})

function auth() {
  return { configured: () => true, verifyToken: vi.fn(async () => ({ uid: 'synthetic', google: true })),
    checkAccess: vi.fn(async () => {}), validation: vi.fn() }
}
const bearer = 'Bearer synthetic'
it('authorizes only a fresh Google identity and budget-policy read on each GET', async () => {
  const guard = auth()
  const check = createReceiptEligibility(guard)
  const get = () => check(new Request('https://local.invalid/', { headers: { Authorization: bearer } }))
  const allowed = await get()
  expect(allowed.status).toBe(200)
  expect(allowed.headers.get('Cache-Control')).toContain('no-store')
  expect(await allowed.json()).toEqual({ eligible: true })
  guard.checkAccess.mockRejectedValueOnce(Error('unavailable'))
  expect((await get()).status).toBe(403)
  guard.verifyToken.mockResolvedValueOnce({ uid: 'guest', google: false })
  expect((await get()).status).toBe(403)
  expect(guard.verifyToken).toHaveBeenCalledTimes(3)
  expect(guard.checkAccess).toHaveBeenCalledTimes(2)
  expect(guard.validation).not.toHaveBeenCalled()
})

it.each(['X-EdenOS-Sample', 'x-edenos-receipt-trial', 'X-EdenOS-Validation', 'x-edenos-runtime-diagnostic',
  'X-EdenOS-Receipt-Timing', 'X-EdenOS-Consent'])('rejects reserved %s requests before access or body parsing', async header => {
  const guard = auth()
  const headers = { Authorization: bearer, [header]: 'synthetic' }
  const endpoint = 'https://local.invalid/'
  for (const method of ['GET', 'POST']) {
    const response = await createReceiptEligibility(guard)(new Request(endpoint, { headers, method }))
    expect(await response.json()).toEqual({ eligible: false })
    expect(response.status).toBe(method === 'GET' ? 403 : 405)
  }
  const inspectAdmin = vi.fn()
  const inner = vi.fn()
  for (const op of ['receipt-ocr', 'fitness-screenshot', 'batch-transactions-screenshot'] as const) {
    const fn = createImageAiFunction(inner, op, { inspectAdmin, hybridReceipt: true })
    const reply = await fn({ headers, httpMethod: 'POST', body: null })
    expect(reply.statusCode).toBe(404)
    expect(reply.headers['cache-control']).toBe('no-store')
  }
  expect(guard.verifyToken).not.toHaveBeenCalled()
  expect(guard.validation).not.toHaveBeenCalled()
  expect(inspectAdmin).not.toHaveBeenCalled()
  expect(inner).not.toHaveBeenCalled()
})

it('preserves the guarded clock, with no trace side channel and no access in previews', async () => {
  const inspectAdmin = vi.fn()
  const fn = createImageAiFunction(async (_request, clock, trace) => {
    expect(trace).toBeUndefined()
    expect(clock!.deadline('model') - Date.now()).toBeLessThanOrEqual(21000)
    return Response.json({ ok: true })
  }, 'receipt-ocr', { inspectAdmin, hybridReceipt: true })
  const event = { headers: {}, httpMethod: 'POST', body: null }
  const reply = await fn(event, { getRemainingTimeInMillis: () => 30000 })
  expect(reply.statusCode).toBe(200)
  expect(reply.headers['x-edenos-correlation']).toBeUndefined()
  scope.current = null
  expect((await fn(event)).statusCode).toBe(404)
  expect(inspectAdmin).not.toHaveBeenCalled()
})
