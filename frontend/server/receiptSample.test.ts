// @vitest-environment node
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { imageAiBuildFiles } from '../scripts/prepareCosmosDiagnostics'
import { receiptTrialName, matchesTrialReceipt } from '../shared/receiptTrial'
import { checkImageAccess, digest, guardPath } from './imageAiBudget'
import { createReceiptEligibility } from './receiptEligibility'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'

const build = vi.hoisted(() => ({ scope: 'staging' as string | null, start: null as number | null, sample: null as string | null }))
vi.mock('./imageAiBuildContext', () => ({
  get imageAiBuildScope() { return build.scope },
  get imageAiReceiptTrialStart() { return build.start },
}))
vi.mock('./receiptTrialSample', () => ({ get receiptTrialSample() { return build.sample } }))

const bytes = readFileSync(new URL('./fixtures/receipt-a.png', import.meta.url))
const now = 1_800_000_000_000
const sha = 'a'.repeat(40)
const env = { NETLIFY: 'true', CONTEXT: 'branch-deploy', BRANCH: 'staging', COMMIT_REF: sha }
const marker = 'EdenOS-Receipt-A-Trial: ' + now
const merge = (message = marker) => `${sha} commit 256\ntree ${'e'.repeat(40)}\nparent ${'b'.repeat(40)}\nparent ${'c'.repeat(40)}\n\nMerge\n${message}\n`

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
  Object.assign(build, { scope: 'staging', start: now, sample: bytes.toString('base64') })
})
afterEach(() => { vi.restoreAllMocks() })

describe('private trial build', () => {
  it('embeds only the exact original into the dedicated module, with all probes disabled', () => {
    const grant = now + '.' + (now + 60000) + '.' + 'b'.repeat(64)
    const files = imageAiBuildFiles(env, () => merge(marker + '\nEdenOS-Receipt-Timing-Grant: ' + grant +
      '\nEdenOS-Runtime-Sample-Grant: ' + grant))
    expect(matchesTrialReceipt('image/png', bytes.length, digest(bytes))).toBe(true)
    expect(files.sample.includes(bytes.toString('base64'))).toBe(true)
    expect(files.context).toContain('imageAiReceiptTrialStart: number | null = ' + now)
    expect(files.context).toContain('imageAiRuntimeSampleGrant: string | null = null')
    expect(files.context).toContain('imageAiReceiptTimingGrant: string | null = null')
    expect(files.context).not.toContain('iVBOR')
    const changed = Buffer.from(bytes)
    changed[changed.length - 1] ^= 1
    expect(() => imageAiBuildFiles(env, merge, () => changed)).toThrow(/integrity/)
  })

  it('never reads or includes image bytes for Production, Preview, local, unmarked or ambiguous builds', () => {
    const read = vi.fn(() => bytes)
    for (const [context, record] of [
      [{ ...env, CONTEXT: 'production', BRANCH: 'main' }, merge()],
      [{ ...env, CONTEXT: 'deploy-preview' }, merge()],
      [{}, merge()], [env, merge('no marker')], [env, merge(marker + '\n' + marker)],
      [env, merge().replace(sha, 'f'.repeat(40))], [env, merge().replace(/^parent .+\n/m, '')],
    ] as const) {
      const files = imageAiBuildFiles(context, () => record, read)
      expect(files.sample).toMatch(/receiptTrialSample: string \| null = null\n$/)
      expect(files.context).toContain('imageAiReceiptTrialStart: number | null = null')
    }
    expect(read).not.toHaveBeenCalled()
  })
})

function setup() {
  const store = new MemoryGuardStore()
  const policy = testImagePolicy()
  policy.scopes.staging.allowedUids = ['alice']
  store.docs.set(guardPath('policy'), { ...policy })
  const verifyToken = vi.fn(async (uid: string) => ({ uid, google: uid !== 'guest' }))
  const checkAccess = vi.fn((uid: string) => checkImageAccess(store, 'staging', uid))
  const handler = createReceiptEligibility({ configured: () => true, verifyToken, checkAccess })
  const get = (uid = 'alice', sample: string | null = receiptTrialName) => handler(new Request('https://local.invalid/', {
    headers: { ...(uid ? { Authorization: 'Bearer ' + uid } : {}), ...(sample === null ? {} : { 'X-EdenOS-Sample': sample }) },
  }))
  return { store, get, policy, checkAccess, verifyToken }
}

describe('authenticated synthetic sample retrieval', () => {
  it('requires the explicit sample request every time and sends no trial payload on a normal check', async () => {
    const s = setup()
    expect(await (await s.get('alice', null)).json()).toEqual({ eligible: true })
    const response = await s.get()
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toContain('private, no-store')
    expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false)
    const { sampleBase64, ...metadata } = await response.json()
    expect(metadata).toEqual({ eligible: true, trial: 'ready', expiresAt: now + 86_400_000 })
    expect(Buffer.from(sampleBase64, 'base64').equals(bytes)).toBe(true)
    expect(s.verifyToken).toHaveBeenCalledTimes(2)
    expect(s.checkAccess).toHaveBeenCalledTimes(2)
    expect(s.store.writes).toBe(0)
  })

  it('reports used only after the verified single allowlist member and blocks all existing trial records', async () => {
    const s = setup()
    for (const state of ['active', 'done', 'failed', 'unknown', 'recovered']) {
      s.store.docs.set(guardPath('req_' + digest('staging:phase441:receipt-a')), { state })
      const response = await s.get()
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ eligible: false, trial: 'used' })
      for (const uid of ['', 'guest', 'bob']) expect(await (await s.get(uid)).json()).toEqual({ eligible: false })
    }
    s.policy.scopes.staging.allowedUids.push('bob')
    expect(await (await s.get()).json()).toEqual({ eligible: false })
    expect(s.store.writes).toBe(0)
  })

  it('checks expiry after authorization and does not reveal state to an unauthorized account', async () => {
    const s = setup()
    vi.mocked(Date.now).mockReturnValue(now + 86_400_000 - 10)
    s.checkAccess.mockImplementationOnce(async uid => {
      await checkImageAccess(s.store, 'staging', uid)
      vi.mocked(Date.now).mockReturnValue(now + 86_400_000)
    })
    const response = await s.get()
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ eligible: false, trial: 'expired' })
    expect(await (await s.get('bob')).json()).toEqual({ eligible: false })
    expect(await (await s.get('guest')).json()).toEqual({ eligible: false })
    expect(s.store.writes).toBe(0)
  })

  it('fails closed on incorrect scope, marker, missing sample, invalid policy or failed authorization', async () => {
    const s = setup()
    for (const scope of ['production', null]) {
      build.scope = scope
      expect(await (await s.get()).json()).toEqual({ eligible: false })
    }
    build.scope = 'staging'
    for (const marker of ['', 'other', receiptTrialName + ', ' + receiptTrialName]) {
      expect(await (await s.get('alice', marker)).json()).toEqual({ eligible: false })
    }
    expect(s.verifyToken).not.toHaveBeenCalled()
    for (const start of [null, now + 1000]) {
      build.start = start
      expect(await (await s.get()).json()).toEqual({ eligible: false })
    }
    build.start = now
    build.sample = null
    expect(await (await s.get()).json()).toEqual({ eligible: false })
    build.sample = bytes.toString('base64')
    s.verifyToken.mockRejectedValueOnce(new Error('private verification details'))
    expect(await (await s.get()).json()).toEqual({ eligible: false })
    s.store.docs.clear()
    expect(await (await s.get()).json()).toEqual({ eligible: false })
    expect(s.store.writes).toBe(0)
  })
})
