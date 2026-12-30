// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { validationMs, type ValidationAction } from '../shared/validationWindow'
import { imageAiBuildFiles } from '../scripts/prepareCosmosDiagnostics'
import { createImageAiBudget, digest, guardPath, imageRequestOwner, receiptTrialModel, validationAccess, type ValidationAssessment } from './imageAiBudget'
import { extractSingleReceipt } from './receiptExtraction'
import { openSample } from './stagingImageTools'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { createReceiptEligibility } from './receiptEligibility'
import { createImageRequestTime } from './imageAiTiming'
import { createImageAiTimingTrace } from './imageAiTimingTrace'
import { MemoryGuardStore, testImagePolicy, unitImageExecution } from './testSupport/imageAi'

const grant = vi.hoisted(() => Date.now() - 10000)
vi.mock('./validationBuild', () => ({ validationGrant: grant, diagnosticGrant: null }))
vi.mock('./imageAiBuildContext', () => ({ imageAiBuildScope: 'staging', imageAiReceiptTrialStart: null }))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

function setup() {
  const store = new MemoryGuardStore(), policy = testImagePolicy()
  policy.scopes.staging.allowedUids = ['alice']
  store.docs.set(guardPath('policy'), { ...policy })
  const budget = createImageAiBudget(store)
  const access = (action: ValidationAction, proof?: string) =>
    validationAccess(store, 'staging', 'alice', grant, action, proof)
  const send = async (index: number, image = String(index), key = store.now + '.' + randomUUID()) => {
    const proof = randomUUID()
    const input = { uid: 'alice', scope: 'staging' as const, operation: 'receipt-ocr' as const, key,
      bodyHash: digest(image), receiptTrial: true as const, validation: { grant, index, proofHash: digest(proof) } }
    const owner = imageRequestOwner(input)
    const permit = await budget.admit(input, owner, receiptTrialModel, () => store.now + 20000)
    const settle = (outcome: 'ended' | 'unknown', assessment: ValidationAssessment = 'candidate') => budget.finish(owner, outcome === 'ended' ? 'done' : 'failed',
      { latestAttempt: 1, confirmedAttempt: 1, outcome, admission: input, assessment })
    return { proof, owner, permit, settle, key }
  }
  return { store, policy, access, send, budget }
}

it('permanently rejects the retired 446 grant and any old trial marker', () => {
  const sha = 'a'.repeat(40)
  const env = { NETLIFY: 'true', BRANCH: 'staging', CONTEXT: 'branch-deploy', COMMIT_REF: sha }
  const mark = 'EdenOS-Receipt-Validation-446: ' + grant
  const commit = (line: string) => sha + ' commit 200\ntree ' + sha + '\nparent ' + sha + '\nparent ' + sha + '\n\nMerge\n' + line + '\n'
  const files = imageAiBuildFiles(env, () => commit(mark + '\nEdenOS-Receipt-A-Trial: ' + grant))
  expect(files.validation).not.toContain(String(grant))
  expect(files.validation).toContain('diagnosticGrant: string | null = null')
  expect(files.context).toContain('imageAiReceiptTrialStart: number | null = null')
  expect(files.sample).not.toContain('iVBOR')
  for (const context of ['production', 'deploy-preview']) {
    expect(imageAiBuildFiles({ ...env, CONTEXT: context }, () => commit(mark)).validation).toContain('= null')
  }
  expect(imageAiBuildFiles(env, () => commit(mark + '\n' + mark)).validation).toContain('= null')
})

it('rejects carrying the retired grant while preserving the old campaign clock in historical simulations', async () => {
  const { store, access } = setup()
  const opened = await access('open')
  const docs = structuredClone(store.docs)
  const writes = store.writes
  const sha = 'b'.repeat(40)
  const env = { NETLIFY: 'true', BRANCH: 'staging', CONTEXT: 'branch-deploy', COMMIT_REF: sha }
  const merge = sha + ' commit 200\ntree ' + sha + '\nparent ' + 'a'.repeat(40) + '\nparent ' + 'c'.repeat(40) + '\n\nPicker fix\n'
  expect(imageAiBuildFiles(env, () => merge).validation).toContain('= null')
  const build = imageAiBuildFiles(env, () => merge + 'EdenOS-Receipt-Validation-446: ' + grant + '\n')
  expect(build.validation).toContain('validationGrant: number | null = null')
  expect(build.validation).toContain('diagnosticGrant: string | null = null')
  expect(build.context).toContain('imageAiRuntimeSampleGrant: string | null = null')
  // Past the original start-by deadline but still before the opened window expires.
  store.now = opened.expiresAt - 1
  expect(store.now).toBeGreaterThan(grant + validationMs)
  expect(await validationAccess(store, 'staging', 'alice', grant, 'status')).toEqual(opened)
  store.now++
  expect((await validationAccess(store, 'staging', 'alice', grant, 'status')).state).toBe('expired')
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
  const model = vi.fn(async () => ({ merchant: 'Synthetic', amountSen: 123, currency: 'MYR',
    decision: { direction: 'expense', status: 'paid', evidence: 'matched', reviewSen: 123 },
    amountIssue: null, fallbackUsed: false,
    diagnostics: { modelAmountPresent: true, modelCurrencyPresent: true, finalAmountEvidencePresent: true,
      paymentStatusDetected: 'paid', amountRejectedReason: 'none', serverReviewAmountPresent: true,
      directionConflict: false, currencyConflict: false, manualConfirmationRequired: false } }))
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
  expect((await control('owner', 'approve', result.validationProof)).status).toBe(400)
  expect((await (await control('owner', 'approve', 'confirm-passed:' + result.validationProof)).json()).validation.approved).toBe(1)
})

it('atomically reviews a settled omission across devices, never approves it or restores a send', async () => {
  const { store, access, send } = setup()
  const opened = await access('open')
  const first = await send(0)
  expect((await access('status')).failureRef).toBeUndefined()
  await first.settle('ended', 'model-missing')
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
    await first.settle('ended', 'model-missing')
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
  if (state !== 'active') await first.settle(state === 'unknown' ? 'unknown' : 'ended', state === 'unverified' ? 'unverified' : 'model-missing')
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
  await attempt.settle('ended', 'model-missing')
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

async function assessedTransfer(amountEvidence: string, purchaseContext = 'DuitNow Transfer', amountSen: number | null = 4380) {
  const sample = openSample(new Request('https://example.test/', { headers: {
    'X-EdenOS-Receipt-Trial': 'phase446-1', 'X-EdenOS-Consent': 'redacted-single-upload',
  } }), 'receipt-ocr')!
  const result = await extractSingleReceipt({ extract: async () => ({
    merchant: 'Synthetic counterpart', receiptDate: null, dateEvidence: null, purchaseContext, amountEvidence,
    amountSen, ambiguousAmount: false, category: null,
  }) }, { image: new Uint8Array(), mimeType: 'image/png' }, receiptTrialModel, unitImageExecution)
  return { result, assess: sample.assess }
}

it('never treats a copied unsafe-line flag, fee, mismatch, wrong direction or pending state as a reviewable miss', async () => {
  for (const [line, context] of [['Wallet balance RM43.80', 'DuitNow Transfer'], ['Fee RM43.80', 'DuitNow Transfer'],
    ['Transfer RM77.00', 'DuitNow Transfer'], ['Refund RM43.80', 'Refund'], ['Transfer RM43.80', 'Pending transfer']]) {
    const { result, assess } = await assessedTransfer(line, context)
    expect(['amount-risk', 'direction-risk', 'payment-risk']).toContain(assess(result))
  }
  const { result, assess } = await assessedTransfer('Transfer RM43.80')
  expect(assess(result)).toBe('candidate')
  expect(assess({ ...result, amountSen: null, originalAmount: undefined, amountIssue: 'ambiguous',
    diagnostics: { ...result.diagnostics, amountRejectedReason: 'unsafe-line',
      serverReviewAmountPresent: false, finalAmountEvidencePresent: false },
    decision: { ...result.decision, evidence: 'unsafe', reviewSen: undefined } })).toBe('amount-risk')
  const omission = await assessedTransfer('', 'DuitNow Transfer', null)
  expect(omission.assess(omission.result)).toBe('model-missing')
})

async function firstOmission() {
  const ctx = setup()
  const opened = await ctx.access('open')
  const first = await ctx.send(0)
  await first.settle('ended', 'model-missing')
  await ctx.access('review-failed', (await ctx.access('status')).failureRef!)
  return { ...ctx, opened }
}

it('requires distinct Owner confirmation after a checked withholding and records failure once with six remaining', async () => {
  const { store, access, send, opened } = await firstOmission()
  const second = await send(1)
  await second.settle('ended', 'amount-withheld')
  const before = structuredClone(store.docs)
  const held = await access('status')
  expect(held).toMatchObject({ state: 'held', used: 2, approved: 0, failed: 1, reviewed: 1 })
  expect(held.failureRef).toBeUndefined()
  expect(held.withheldRef).toMatch(/^[a-f0-9]{64}$/)
  const ref = held.withheldRef!
  await expect(access('approve', second.proof)).rejects.toThrow()
  await expect(access('review-failed', ref)).rejects.toThrow()
  await expect(access('review-withheld', second.proof)).rejects.toThrow()
  await expect(send(2)).rejects.toThrow()
  const control = createReceiptEligibility({
    configured: () => true, verifyToken: async token => ({ uid: token === 'other' ? 'bob' : 'alice', google: token !== 'guest' }),
    checkAccess: async () => {}, validation: (uid, start, action, proof) =>
      validationAccess(store, 'staging', uid, start, action, proof),
  })
  const post = (token: string, body: string) => control(new Request('https://example.test/', { method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'X-EdenOS-Validation': 'review-withheld' }, body }))
  for (const token of ['guest', 'other']) expect((await post(token, 'withheld-checked:' + ref)).status).toBe(403)
  expect((await post('owner', 'quality-miss-confirmed:' + ref)).status).toBe(400)
  expect((await post('owner', 'withheld-checked:' + digest('different'))).status).toBe(403)
  expect(store.docs).toEqual(before)
  const outcomes = await Promise.all(Array.from({ length: 5 }, () => post('owner', 'withheld-checked:' + ref)))
  for (const response of outcomes) expect((await response.json()).validation).toMatchObject({
    state: 'ready', used: 2, reviewed: 2, failed: 2, approved: 0, expiresAt: opened.expiresAt })
  const key = guardPath('receipt_validation_446')
  expect(store.docs.get(key)?.failures).toEqual([...(before.get(key)!.failures as unknown[]),
    expect.objectContaining({ index: 1, withheld: true, reason: 'quality-miss' })])
  before.delete(key)
  for (const [id, data] of before) expect(store.docs.get(id)).toEqual(data)
  await expect(send(1)).rejects.toThrow()
  const next = await send(2)
  await next.settle('ended', 'unverified')
  expect(await access('review-withheld', ref)).toMatchObject({ state: 'held', used: 3, reviewed: 2 })
})

it.each(['legacy', 'boolean-only', 'unknown', 'tampered', 'unverified', 'wrong', 'replaced', 'lease', 'stopped', 'expired'])(
  'fails closed for a %s withholding even with the old proof or review reference', async reason => {
    const { store, access, send, opened } = await firstOmission()
    const second = await send(1)
    await second.settle(reason === 'unknown' ? 'unknown' : 'ended',
      reason === 'unverified' ? 'unverified' : reason === 'wrong' ? 'amount-risk' : 'amount-withheld')
    const key = guardPath('req_' + second.owner.requestId)
    const row = store.docs.get(key)!
    const ref = (await access('status')).withheldRef ?? digest('no-ref')
    if (reason === 'legacy' || reason === 'boolean-only') {
      delete row.assessment
      delete row.assessmentBinding
      if (reason === 'legacy') delete row.qualityMiss
    }
    if (reason === 'tampered') row.assessment = 'candidate'
    if (reason === 'replaced') row.correlation = String(row.correlation).slice(0, 8) + randomUUID().slice(8)
    if (reason === 'lease') store.docs.set(guardPath('leases'), { slots: [
      { ...second.owner, inFlight: false, quarantined: false, until: store.now + 4000 }] })
    if (reason === 'stopped') await access('stop')
    if (reason === 'expired') store.now = opened.expiresAt
    const snapshot = structuredClone(store.docs)
    const held = await access('status')
    expect(held.withheldRef).toBeUndefined()
    expect(held.failureRef).toBeUndefined()
    if (reason === 'expired' || reason === 'stopped') {
      expect((await access('review-withheld', ref)).state).toBe(held.state)
    } else {
      await expect(access('review-withheld', ref)).rejects.toThrow()
      await expect(access('approve', second.proof)).rejects.toThrow()
    }
    await expect(send(2)).rejects.toThrow()
    expect(store.docs).toEqual(snapshot)
  })

it('recognizes only extractor-verified withheld principals without allowing a serialized substitute', async () => {
  const line = 'Amount: -RM 43.80'
  const context = 'Transaction type: DuitNow Transfer'
  const { result, assess } = await assessedTransfer(line, context)
  expect(result.amountSen).toBeNull()
  expect(result.decision?.reviewSen).toBeUndefined()
  expect(result.diagnostics).toMatchObject({ amountRejectedReason: 'unsafe-line', modelAmountPresent: true })
  expect(assess(result)).toBe('amount-withheld')
  expect(assess(structuredClone(result))).toBe('amount-risk')
  for (const [evidence, contextText] of [[line, 'Refund'], [line, context + '\nBalance RM43.80'],
    [line, context + '\nFee RM43.80'], ['Amount: -RM66.10', context], ['Amount: -43.80', context],
    ['Wallet balance: -RM43.80', context], [line, context + '\nFailed']]) {
    const check = await assessedTransfer(evidence, contextText)
    expect(check.assess(check.result), contextText + ' ' + evidence).not.toBe('amount-withheld')
  }
})

it.each(['review-date', 'review-category', 'review-merchant'] as const)(
  'records only a non-critical %s dispute on the original server candidate', async action => {
    const { store, send, access } = setup()
    const opened = await access('open')
    const first = await send(0)
    await first.settle('ended')
    const snapshot = structuredClone(store.docs)
    expect(await access('status')).toMatchObject({ state: 'held', holdReason: 'original-required' })
    const control = createReceiptEligibility({
      configured: () => true, verifyToken: async () => ({ uid: 'alice', google: true }),
      checkAccess: async () => {}, validation: (uid, start, mode, proof) =>
        validationAccess(store, 'staging', uid, start, mode, proof),
    })
    const post = (body: string) => control(new Request('https://example.test/', { method: 'POST',
      headers: { Authorization: 'Bearer synthetic', 'X-EdenOS-Validation': action }, body }))
    expect((await post(first.proof)).status).toBe(400)
    expect((await post('confirm-passed:' + first.proof)).status).toBe(400)
    expect((await post(action + ':' + randomUUID())).status).toBe(403)
    const posts = await Promise.all(Array.from({ length: 4 }, () => post(action + ':' + first.proof)))
    for (const response of posts) expect((await response.json()).validation).toMatchObject({
      state: 'ready', used: 1, reviewed: 1, failed: 1, approved: 0, expiresAt: opened.expiresAt })
    await expect(access('approve', first.proof)).rejects.toThrow()
    const campaign = guardPath('receipt_validation_446')
    expect(store.docs.get(campaign)?.failures).toEqual([expect.objectContaining({ index: 0, kind: action })])
    snapshot.delete(campaign)
    for (const [id, row] of snapshot) expect(store.docs.get(id)).toEqual(row)
  })

it.each(['direction-risk', 'payment-risk', 'amount-risk', 'unverified'] as const)(
  'never accepts a candidate proof for %s', async risk => {
    const { store, send, access } = setup()
    await access('open')
    const first = await send(0)
    await first.settle('ended', risk)
    const snapshot = structuredClone(store.docs)
    expect(await access('status')).toMatchObject({ state: 'held', holdReason: risk })
    for (const action of ['approve', 'review-date', 'review-merchant', 'review-category', 'review-failed', 'review-withheld'] as const) {
      await expect(access(action, first.proof)).rejects.toThrow()
    }
    expect(store.docs).toEqual(snapshot)
  })

it.each([['-43.80', 'insufficient-evidence', 'evidence'], ['Amount: -RM 43.80', 'amount-withheld', 'withheld']] as const)(
  'uses a classified blank only after server verification for %s', async (text, kind, reason) => {
    const { store, access, send } = await firstOmission()
    const { result, assess } = await assessedTransfer(text)
    expect(assess(result)).toBe(kind)
    const second = await send(1)
    await second.settle('ended', assess(result))
    const held = await access('status')
    expect(held.holdReason).toBe(reason)
    expect(held.withheldRef).toBeDefined()
    await expect(access('review-category', second.proof)).rejects.toThrow()
    await expect(access('review-failed', held.withheldRef)).rejects.toThrow()
    await expect(access('approve', second.proof)).rejects.toThrow()
    const outcome = await access('review-withheld', held.withheldRef)
    expect(outcome).toMatchObject({ approved: 0, reviewed: 2, failed: 2, used: 2, state: 'ready' })
    expect(store.docs.get(guardPath('receipt_validation_446'))?.failures).toContainEqual(expect.objectContaining({ kind }))
  })

it('allows an independently verified empty worksheet while retaining conflicts as risks', async () => {
  const sample = openSample(new Request('https://example.test/', { headers: {
    'X-EdenOS-Receipt-Trial': 'phase446-0', 'X-EdenOS-Consent': 'redacted-single-upload',
  } }), 'receipt-ocr')!
  const extract = (amountSen: number) => extractSingleReceipt({ extract: async () => ({
    merchant: 'Synthetic Cafe', receiptDate: null, dateEvidence: null, purchaseContext: 'Balance',
    amountSen, amountEvidence: 'Paid RM 9.94', ambiguousAmount: false, category: null,
  }) }, { image: new Uint8Array(), mimeType: 'image/png' }, receiptTrialModel, unitImageExecution)
  const row = await extract(994)
  expect(row.amountSen).toBeNull()
  expect(row.decision?.reviewSen).toBeUndefined()
  expect(sample.assess(row)).toBe('no-review')
  expect(sample.assess(await extract(995))).not.toBe('no-review')
})

it.each(['leases', 'charge'])('missing %s documentation blocks a quality disposition', async which => {
  const { store, send, access } = setup()
  await access('open')
  const first = await send(0)
  await first.settle('ended', 'amount-withheld')
  const held = await access('status')
  expect(held.withheldRef).toBeDefined()
  const day = store.docs.get(guardPath('req_' + first.owner.requestId))!.day
  store.docs.delete(guardPath(which === 'leases' ? 'leases' : 'day_' + day))
  expect((await access('status')).withheldRef).toBeUndefined()
  await expect(access('review-withheld', held.withheldRef)).rejects.toThrow()
})
