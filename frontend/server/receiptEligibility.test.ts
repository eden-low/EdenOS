import { expect, it, vi } from 'vitest'
import { createReceiptEligibility } from './receiptEligibility'
import { checkImageAccess, digest, guardPath } from './imageAiBudget'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'

it('verifies Google and the correct v3 allowlist without admission, writes or public policy data', async () => {
  const store = new MemoryGuardStore()
  const policy = testImagePolicy()
  policy.scopes.staging.allowedUids = ['alice']
  store.docs.set(guardPath('policy'), { ...policy })
  const verifyToken = vi.fn(async (uid: string) => ({ uid, google: uid !== 'guest' }))
  const handler = createReceiptEligibility({ configured: () => true, verifyToken,
    checkAccess: uid => checkImageAccess(store, 'staging', uid) })
  const request = (token = '', method = 'GET') => handler(new Request('http://localhost/', {
    method, headers: token ? { Authorization: 'Bearer ' + token } : {},
  }))
  expect((await request('alice', 'POST')).status).toBe(405)
  expect((await request()).status).toBe(403)
  expect(verifyToken).not.toHaveBeenCalled()
  expect((await request('guest')).status).toBe(403)
  expect(store.reads).toBe(0)
  const allowed = await request('alice')
  expect(await allowed.json()).toEqual({ eligible: true })
  expect(allowed.headers.get('Cache-Control')).toContain('no-store')
  expect(await (await request('bob')).json()).toEqual({ eligible: false })
  const prior = guardPath('req_' + digest('staging:phase441:receipt-a'))
  store.docs.set(prior, { state: 'unknown' })
  expect((await request('alice')).status).toBe(403)
  store.docs.delete(prior)
  store.docs.set(guardPath('policy'), { ...policy, enabled: false })
  expect((await request('alice')).status).toBe(403)
  store.docs.set(guardPath('policy'), { ...policy, version: 2 })
  expect((await request('alice')).status).toBe(403)
  store.docs.clear()
  expect((await request('alice')).status).toBe(403)
  expect(store.writes).toBe(0)
})
