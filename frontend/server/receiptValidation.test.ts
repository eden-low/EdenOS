// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { validationMs } from '../shared/validationWindow'
import { imageAiBuildFiles } from '../scripts/prepareCosmosDiagnostics'
import { createImageAiBudget, digest, guardPath, imageRequestOwner, receiptTrialModel, validationAccess } from './imageAiBudget'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { createReceiptEligibility } from './receiptEligibility'
import { createImageRequestTime } from './imageAiTiming'
import { createImageAiTimingTrace } from './imageAiTimingTrace'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'

const grant = vi.hoisted(() => Date.now() - 10000)
vi.mock('./validationBuild', () => ({ validationGrant: grant }))
vi.mock('./imageAiBuildContext', () => ({ imageAiBuildScope: 'staging', imageAiReceiptTrialStart: null }))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

function setup() {
  const store = new MemoryGuardStore(), policy = testImagePolicy()
  policy.scopes.staging.allowedUids = ['alice']
  store.docs.set(guardPath('policy'), { ...policy })
  const budget = createImageAiBudget(store)
  const access = (action: 'status' | 'open' | 'approve' | 'review-failed' | 'stop', proof?: string) =>
    validationAccess(store, 'staging', 'alice', grant, action, proof)
  const send = async (index: number, image = String(index), key = store.now + '.' + randomUUID()) => {
    const proof = randomUUID()
    const input = { uid: 'alice', scope: 'staging' as const, operation: 'receipt-ocr' as const, key,
      bodyHash: digest(image), receiptTrial: true as const, validation: { grant, index, proofHash: digest(proof) } }
    const owner = imageRequestOwner(input)
    const permit = await budget.admit(input, owner, receiptTrialModel, () => store.now + 20000)
    const settle = (outcome: 'ended' | 'unknown', qualityMiss = false) => budget.finish(owner, outcome === 'ended' ? 'done' : 'failed',
      { latestAttempt: 1, confirmedAttempt: 1, outcome, admission: input, qualityMiss })
    return { proof, owner, permit, settle, key }
  }
  return { store, policy, access, send, budget }
}

it('only enables the marked Staging merge and excludes both the old sample and old trial start', () => {
  const sha = 'a'.repeat(40)
  const env = { NETLIFY: 'true', BRANCH: 'staging', CONTEXT: 'branch-deploy', COMMIT_REF: sha }
  const mark = 'EdenOS-Receipt-Validation-446: ' + grant
  const commit = (line: string) => sha + ' commit 200\ntree ' + sha + '\nparent ' + sha + '\nparent ' + sha + '\n\nMerge\n' + line + '\n'
  const files = imageAiBuildFiles(env, () => commit(mark + '\nEdenOS-Receipt-A-Trial: ' + grant))
  expect(files.validation).toContain('= ' + grant)
  expect(files.context).toContain('imageAiReceiptTrialStart: number | null = null')
  expect(files.sample).not.toContain('iVBOR')
  for (const context of ['production', 'deploy-preview']) {
    expect(imageAiBuildFiles({ ...env, CONTEXT: context }, () => commit(mark)).validation).toContain('= null')
  }
  expect(imageAiBuildFiles(env, () => commit(mark + '\n' + mark)).validation).toContain('= null')
})

it('carries the original grant across a new merge without restarting the open campaign', async () => {
  const { store, access } = setup()
  const opened = await access('open')
  const docs = structuredClone(store.docs)
  const writes = store.writes
  const sha = 'b'.repeat(40)
  const env = { NETLIFY: 'true', BRANCH: 'staging', CONTEXT: 'branch-deploy', COMMIT_REF: sha }
  const merge = sha + ' commit 200\ntree ' + sha + '\nparent ' + 'a'.repeat(40) + '\nparent ' + 'c'.repeat(40) + '\n\nPicker fix\n'
  expect(imageAiBuildFiles(env, () => merge).validation).toContain('= null')
  const build = imageAiBuildFiles(env, () => merge + 'EdenOS-Receipt-Validation-446: ' + grant + '\n')
  const carried = Number(build.validation.match(/= (\d{13})/)?.[1])
  expect(carried).toEqual(grant)
  expect(build.context).toContain('imageAiRuntimeSampleGrant: string | null = null')
  // Past the original start-by deadline but still before the opened window expires.
  store.now = opened.expiresAt - 1
  expect(store.now).toBeGreaterThan(grant + validationMs)
  expect(await validationAccess(store, 'staging', 'alice', carried, 'status')).toEqual(opened)
  store.now++
  expect((await validationAccess(store, 'staging', 'alice', carried, 'status')).state).toBe('expired')
  expect(store.docs).toEqual(docs)
  expect(store.writes).toBe(writes)
})

it('requires the only listed Google owner, explicit opening and the immutable original window', async () => {
  const { store, access, policy, send } = setup()
  await expect(validationAccess(store, 'production', 'alice', grant, 'open')).rejects.toThrow()
  await expect(validationAccess(store, 'staging', 'bob', grant, 'open')).rejects.toThrow()
  expect((await access('status')).state).toBe('unopened')
  expect(store.writes).toBe(0)
  await expect(send(0)).rejects.toThrow()
  const first = await access('open')
  store.now += 60000
  expect(await access('open')).toEqual(first)
  store.now = first.expiresAt
  expect((await access('open')).state).toBe('expired')
  await expect(send(0)).rejects.toThrow()
  expect((await validationAccess(store, 'staging', 'alice', store.now, 'status')).state).toBe('expired')
  policy.scopes.staging.allowedUids.push('bob')
  store.docs.set(guardPath('policy'), { ...policy })
  await expect(access('status')).rejects.toThrow()
})

it('fences 8 ordered sends across keys and devices, verifies completion, daily rollover and the old ledger', async () => {
  const { store, access, send, budget } = setup()
  store.now = grant + 5000
  vi.spyOn(Date, 'now').mockImplementation(() => store.now)
  const old = guardPath('req_' + digest('staging:phase441:receipt-a'))
  store.docs.set(old, { state: 'done', started: 1 })
  const opened = await access('open')
  expect(opened.expiresAt).toBe(store.now + validationMs)
  await expect(send(1)).rejects.toThrow()
  const race = await Promise.allSettled(Array.from({ length: 12 }, () => send(0)))
  const winners = race.filter(result => result.status === 'fulfilled')
  expect(winners).toHaveLength(1)
  const first = winners[0].value
  await expect(budget.start(first.owner, receiptTrialModel, first.permit)).rejects.toThrow()
  await expect(access('approve', first.proof)).rejects.toThrow()
  await first.settle('ended')
  await expect(send(1)).rejects.toThrow()
  await expect(access('approve', randomUUID())).rejects.toThrow()
  await access('approve', first.proof)
  await expect(send(1, '0')).rejects.toThrow()
  await expect(send(1, '1', first.key)).rejects.toThrow()
  for (let i = 1; i < 8; i++) {
    if (i === 4) {
      expect((await access('status')).state).toBe('waiting')
      await expect(send(i)).rejects.toMatchObject({ code: 'ai-quota' })
      store.now += 86400000
    }
    const next = await send(i)
    await next.settle('ended')
    await access('approve', next.proof)
  }
  expect(await access('status')).toMatchObject({ used: 8, approved: 8, state: 'complete' })
  await expect(send(0)).rejects.toThrow()
  await expect(send(8)).rejects.toThrow()
  expect(store.docs.get(old)).toEqual({ state: 'done', started: 1 })
})

it('keeps a settled but unverified first result held without consuming or restoring a slot', async () => {
  const { store, access, send } = setup()
  store.now = grant + 5000
  vi.spyOn(Date, 'now').mockImplementation(() => store.now)
  const opened = await access('open')
  const first = await send(0)
  await first.settle('ended')
  const docs = structuredClone(store.docs)
  const held = { state: 'held', used: 1, approved: 0, expiresAt: opened.expiresAt }
  for (const elapsed of [301000, 86400000]) {
    store.now += elapsed
    expect(await access('status')).toMatchObject(held)
    expect(await access('open')).toMatchObject(held)
    await expect(access('approve')).rejects.toThrow()
    await expect(send(0, 'replacement')).rejects.toThrow()
    await expect(send(1)).rejects.toThrow()
  }
  store.now = opened.expiresAt
  expect(await access('status')).toMatchObject({ ...held, state: 'expired' })
  expect(store.docs).toEqual(docs)
})

it('keeps unknown and unreviewed attempts closed after cooldown, stop or re-login', async () => {
  const { store, access, send } = setup()
  await access('open')
  const first = await send(0)
  await first.settle('unknown')
  store.now += 400000
  await expect(access('approve', first.proof)).rejects.toThrow()
  expect((await access('open')).state).toBe('held')
  await expect(send(1)).rejects.toThrow()
  await access('stop')
  expect((await access('open')).state).toBe('halted')
})

it('never forwards the management label, category or receipt A diagnostics to the model or logs', async () => {
  const { store, budget } = setup()
  const verifyToken = async (token: string) => ({ uid: token === 'other' ? 'bob' : 'alice', google: token !== 'guest' })
  const status = createReceiptEligibility({ configured: () => true, verifyToken, checkAccess: async () => {},
    validation: (uid, start, action, proof) => validationAccess(store, 'staging', uid, start, action, proof) })
  const control = (token: string, action?: string, proof?: string) => status(new Request('https://example.test/', {
    method: action ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token,
      ...(action ? { 'X-EdenOS-Validation': action } : {}) }, body: proof }))
  for (const token of ['guest', 'other']) expect((await control(token, 'open')).status).toBe(403)
  expect((await control('owner', 'open')).status).toBe(200)
  const model = vi.fn(async () => ({ merchant: 'Synthetic', amountSen: 123 }))
  const handler = createReceiptOcrHandler({ verifyToken, isConfigured: () => true, getBudget: () => ({ budget, scope: 'staging' }),
    extract: (input, execution) => {
      expect(Object.keys(input).sort()).toEqual(['image', 'mimeType'])
      return execution.attempt(receiptTrialModel, model)
    } })
  const trace = createImageAiTimingTrace(randomUUID())
  const request = (marker: string, consent: string, uid = 'owner') => {
    const body = new FormData()
    body.set('image', new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' }))
    return handler(new Request('https://example.test/', { method: 'POST', body, headers: { Authorization: 'Bearer ' + uid,
      'Idempotency-Key': Date.now() + '.' + randomUUID(), 'X-EdenOS-Receipt-Trial': marker, 'X-EdenOS-Consent': consent } }),
      createImageRequestTime(() => 30000, trace, true), trace)
  }
  const consent = 'redacted-single-upload'
  for (const marker of ['phase441-a', 'phase446-8', 'other']) expect((await request(marker, consent)).status).toBe(403)
  expect((await request('phase446-0', '')).status).toBe(403)
  expect((await request('phase446-0', consent, 'guest')).status).toBe(403)
  expect(model).not.toHaveBeenCalled()
  const response = await request('phase446-0', consent)
  expect(response.status).toBe(200)
  const result = await response.json()
  expect(model).toHaveBeenCalledOnce()
  expect(response.headers.get('Cache-Control')).toContain('no-store')
  expect(JSON.stringify(trace)).not.toMatch(/Synthetic|GrabFood|trialAmountMatch|trialMerchantMatch|trialMyrEvidence/)
  expect(JSON.stringify([...store.docs])).not.toMatch(/Synthetic|amountSen|GrabFood/)
  expect((await (await control('owner', 'approve', result.validationProof)).json()).validation.approved).toBe(1)
})

it('atomically reviews a settled omission across devices, never approves it or restores a send', async () => {
  const { store, access, send } = setup()
  const opened = await access('open')
  const first = await send(0)
  expect((await access('status')).failureRef).toBeUndefined()
  await first.settle('ended', true)
  const held = await access('status')
  expect(held).toMatchObject({ state: 'held', used: 1, approved: 0, reviewed: 0, failed: 0 })
  const ref = held.failureRef!
  expect(ref).toMatch(/^[a-f0-9]{64}$/)
  await expect(access('approve', first.proof)).rejects.toThrow()
  await expect(access('review-failed', digest('other'))).rejects.toThrow()
  await expect(validationAccess(store, 'staging', 'bob', grant, 'review-failed', ref)).rejects.toThrow()
  await expect(validationAccess(store, 'production', 'alice', grant, 'review-failed', ref)).rejects.toThrow()
  const docs = structuredClone(store.docs)
  const outcomes = await Promise.all(Array.from({ length: 8 }, () => access('review-failed', ref)))
  for (const result of outcomes) expect(result).toMatchObject({ state: 'ready', used: 1, reviewed: 1,
    approved: 0, failed: 1, expiresAt: opened.expiresAt })
  const key = guardPath('receipt_validation_446')
  docs.delete(key)
  for (const [id, data] of docs) expect(store.docs.get(id)).toEqual(data)
  expect(store.docs.get(key)?.failures).toHaveLength(1)
  await expect(send(0)).rejects.toThrow()
  await expect(send(1, '0')).rejects.toThrow()
  const next = await send(1)
  await next.settle('ended')
  expect(await access('review-failed', ref)).toMatchObject({ state: 'held', used: 2, approved: 0, reviewed: 1 })
  await expect(access('approve', first.proof)).rejects.toThrow()
  expect(await access('approve', next.proof)).toMatchObject({ used: 2, approved: 1, reviewed: 2, failed: 1 })
})

it.each([{ started: 2 }, { reserved: 1 }, { state: 'unknown' }, { inFlight: true }, { leaseRetiredAt: 1 },
  { terminalOutcome: 'not-sent' }, { state: 'recovered' }, { bodyHash: digest('different') },
  { correlation: randomUUID() }, { finishedAt: 0 }, { uidHash: digest('bob') }, { qualityMiss: false }])(
  'rejects changed or unsafe receipt settlement %o', async change => {
    const { store, access, send } = setup()
    await access('open')
    const first = await send(0)
    await first.settle('ended', true)
    const ref = (await access('status')).failureRef!
    const key = guardPath('req_' + first.owner.requestId)
    store.docs.set(key, { ...store.docs.get(key), ...change })
    await expect(access('review-failed', ref)).rejects.toThrow()
    expect(store.docs.get(guardPath('receipt_validation_446'))?.approved).toBe(0)
  })

it.each(['expired','halted','unknown','active','unverified'])('keeps %s closed to quality review', async state => {
  const { store, access, send } = setup()
  const { expiresAt } = await access('open')
  const first = await send(0)
  if (state !== 'active') await first.settle(state === 'unknown' ? 'unknown' : 'ended', state !== 'unverified')
  const ref = (await access('status')).failureRef ?? digest('unavailable')
  if (state === 'expired') store.now = expiresAt
  if (state === 'halted') await access('stop')
  const before = structuredClone(store.docs)
  if (state === 'expired' || state === 'halted') expect((await access('review-failed', ref)).state).toBe(state)
  else await expect(access('review-failed', ref)).rejects.toThrow()
  expect(store.docs).toEqual(before)
})

it('requires a Google owner, the bound omission and explicit quality confirmation, even after proof loss', async () => {
  const { store, send, access } = setup()
  await access('open')
  const attempt = await send(0)
  await attempt.settle('ended', true)
  const control = createReceiptEligibility({
    configured: () => true, verifyToken: async token => ({ uid: token === 'other' ? 'bob' : 'alice', google: token !== 'guest' }),
    checkAccess: async () => {}, validation: (uid, start, action, proof) =>
      validationAccess(store, 'staging', uid, start, action, proof),
  })
  const post = (token: string, body: string) => control(new Request('https://example.test/', { method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'X-EdenOS-Validation': 'review-failed' }, body }))
  const held = await access('status')
  const body = 'quality-miss-confirmed:' + held.failureRef
  for (const token of ['guest', 'other']) expect((await post(token, body)).status).toBe(403)
  expect((await post('owner', attempt.proof)).status).toBe(400)
  expect((await post('owner', 'quality-miss-confirmed:' + digest('wrong'))).status).toBe(403)
  expect((await access('status')).state).toBe('held')
  const response = await post('owner', body)
  expect(response.headers.get('Cache-Control')).toContain('no-store')
  const result = await response.json()
  expect(result.validation).toMatchObject({ state: 'ready', used: 1, reviewed: 1, failed: 1, approved: 0 })
  expect(JSON.stringify(result)).not.toContain(held.failureRef)
})
