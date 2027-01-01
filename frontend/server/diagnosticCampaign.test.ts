// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import type { DiagnosticAction, Outcome, Sample } from '../shared/diagnosticValidation'
import { samples, stopReasons } from '../shared/diagnosticValidation'
import { budgetWindow, createImageAiBudget, digest, guardPath, imageRequestOwner, singleReceiptModel,
  type ImageAdmission, type ValidationAssessment } from './imageAiBudget'
import { diagnosticAccess, diagnosticPath, diagnosticRequest } from './diagnosticCampaign'
import { createImageRequestTime } from './imageAiTiming'
import { createImageAiTimingTrace } from './imageAiTimingTrace'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { createReceiptEligibility } from './receiptEligibility'
import { createGeminiReceiptProvider } from './geminiReceiptProvider'
import { extractSingleReceipt } from './receiptExtraction'
import { historicalDocs } from './testSupport/diagnosticHistory'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'

vi.mock('./validationBuild', () => ({ validationGrant: null, diagnosticGrant: 'owner-final-five-v1' }))
vi.mock('./imageAiBuildContext', () => ({ imageAiBuildScope: 'staging', imageAiReceiptTrialStart: null }))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

const user = 'synthetic-owner'
const grant = 'owner-final-five-v1'
const legacy = guardPath('receipt_validation_446')
const predecessor = guardPath('receipt_diagnostic_4413')
const oldRequest = (index: number) => guardPath('req_' + digest('staging:phase446:slot:' + index))
const requestPath = (index: number) => guardPath('req_' + diagnosticRequest(index))
const dayMs = 86400000
const start = { action: 'open', confirm: true } as const
const review = (proof: string, outcome: Outcome): DiagnosticAction => ({ action: 'review', proof, outcome, confirm: true })

function fixture() {
  const store = new MemoryGuardStore()
  store.now = Date.UTC(2031, 0, 15, 4)
  vi.spyOn(Date, 'now').mockImplementation(() => store.now)
  const policy = testImagePolicy()
  policy.scopes.staging.allowedUids = [user]
  store.docs = historicalDocs(user, store.now)
  store.docs.set(guardPath('policy'), { ...policy })
  store.docs.set(guardPath('leases'), { slots: [] })
  const access = (action: DiagnosticAction | 'status' = 'status') =>
    diagnosticAccess(store, 'staging', user, grant, action)
  // A fresh adapter per request simulates a new device or a fresh function instance.
  async function claim(index: number, sample: Sample = 'GrabCar',
    imageHash = digest('mock-photo-' + index), key = '4415.' + store.now + '.' + randomUUID()) {
    const proof = randomUUID()
    const input: ImageAdmission = { scope: 'staging', uid: user, operation: 'receipt-ocr', singleReceipt: true,
      key, receiptTrial: true, correlation: randomUUID(), bodyHash: imageHash,
      diagnostic: { index, grant, sample, proofHash: digest(proof) } }
    const owner = imageRequestOwner(input)
    const budget = createImageAiBudget(store)
    const permit = await budget.admit(input, owner, singleReceiptModel, () => store.now + 20000)
    const settle = (assessment: ValidationAssessment, outcome: 'ended' | 'unknown' = 'ended') =>
      budget.finish(owner, outcome === 'ended' ? 'done' : 'failed',
        { latestAttempt: 1, confirmedAttempt: 1, outcome, admission: input, assessment })
    return { proof, input, owner, budget, permit, settle }
  }
  const archive = () => structuredClone([legacy, oldRequest(0), oldRequest(1), oldRequest(2), predecessor].map(k => store.docs.get(k)))
  return { store, policy, access, claim, archive }
}

it('keeps grant, namespaces, historical image fence and the 72-hour clock independent', async () => {
  const { store, archive, access, claim } = fixture()
  const before = archive()
  expect(before[0]).toMatchObject({ used: 3, approved: 0, halted: true })
  expect(diagnosticPath()).not.toBe(legacy)
  expect(diagnosticPath()).not.toBe(predecessor)
  expect(diagnosticPath()).toBe(guardPath('receipt_diagnostic_4415'))
  expect(before[4]?.attempts).toHaveLength(5)
  const ids = Array.from({ length: 5 }, (_, i) => requestPath(i))
  expect(new Set(ids).size).toBe(5)
  for (let i = 0; i < 5; i++) expect(ids).not.toContain(guardPath('req_' + digest('staging:phase4413:attempt:' + i)))
  for (let index = 0; index < 8; index++) expect(ids).not.toContain(oldRequest(index))
  expect(await access()).toMatchObject({ state: 'unopened', used: 0, remaining: 5, sendableNow: 0 })
  expect(store.docs.has(diagnosticPath())).toBe(false)
  await expect(claim(0)).rejects.toThrow()
  for (const [scope, uid, token] of [['production', user, grant], ['staging', 'another', grant],
    ['staging', user, 'owner-five-v1'], ['staging', user, 'owner-five-v2'], ['staging', user, '1798509236273']] as const) {
    await expect(diagnosticAccess(store, scope, uid, token, start)).rejects.toThrow()
  }
  expect(store.writes).toBe(0)
  const opened = await access(start)
  expect(opened).toMatchObject({ used: 0, remaining: 5, state: 'ready', expiresAt: store.now + 3 * dayMs })
  store.now += 1000
  expect(await access(start)).toEqual(opened)
  const historyImages = before[0]!.images as string[]
  for (let index = 0; index < 5; index++) await expect(claim(0, 'GrabCar', digest('archived-image-' + index))).rejects.toThrow()
  for (const hash of historyImages) await expect(claim(0, 'Other', hash)).rejects.toThrow()
  await expect(claim(0, 'GrabMart', digest('fresh'), '4413.' + store.now + '.' + randomUUID())).rejects.toThrow()
  await expect(claim(0, 'GrabMart', digest('fresh'), store.now + '.' + randomUUID())).rejects.toThrow()
  expect((await access()).used).toBe(0)
  store.now = opened.expiresAt!
  expect(await access(start)).toMatchObject({ state: 'expired', sendableNow: 0, expiresAt: opened.expiresAt })
  await expect(claim(0)).rejects.toThrow()
  expect(archive()).toEqual(before)
})

it.each(['actor', 'incomplete', 'pending', 'stopped', 'duplicate', 'changed-after-open'])(
  'never reuses a damaged or changed predecessor archive (%s)', async defect => {
    const { access, store, claim } = fixture()
    const archive = store.docs.get(predecessor)!
    const attempts = archive.attempts as Record<string, unknown>[]
    if (defect === 'actor') archive.actor = digest('someone else')
    if (defect === 'incomplete') attempts.pop()
    if (defect === 'pending') delete attempts[4].review
    if (defect === 'stopped') archive.stop = { reason: 'owner' }
    if (defect === 'duplicate') attempts[1].image = attempts[0].image
    if (defect === 'changed-after-open') {
      await access(start)
      attempts[4].image = digest('substitution')
    }
    const before = structuredClone(store.docs)
    await expect(access(start)).rejects.toThrow()
    await expect(claim(0)).rejects.toThrow()
    expect(store.docs).toEqual(before)
  })

it('uses a single snapshot of the lease and day, month and owner counters per admission', async () => {
  const { access, claim, store } = fixture()
  await access(start)
  store.reads = 0
  await claim(0)
  // policy + request; three journals, lease, three frozen and five new ledgers;
  // three current counters plus two distinct previous-day counters.
  expect(store.reads).toBe(2 + 12 + 5)
})

it.each(['missing', 'running', 'wrong-owner', 'extra-use', 'in-flight', 'unknown', 'duplicate'])(
  'does not start or dispatch against inconsistent history (%s)', async mutation => {
    const { store, access } = fixture()
    const campaign = store.docs.get(legacy)!
    const prior = store.docs.get(oldRequest(2))!
    if (mutation === 'missing') store.docs.delete(legacy)
    if (mutation === 'running') campaign.halted = false
    if (mutation === 'wrong-owner') campaign.uidHash = digest('other')
    if (mutation === 'extra-use') campaign.used = 4
    if (mutation === 'in-flight') prior.inFlight = true
    if (mutation === 'unknown') prior.state = 'unknown'
    if (mutation === 'duplicate') prior.started = 2
    const status = await access(start).catch(() => null)
    expect(status?.state).not.toBe('ready')
    expect(store.docs.has(diagnosticPath())).toBe(false)
  })

it.each(['review', 'identity', 'approval', 'extra-day', 'charged-twice', 'historical-hash'] as const)(
  'does not send if the frozen baseline changes after the window opens (%s)', async scenario => {
    const { store, claim, access } = fixture()
    await access(start)
    const history = store.docs.get(legacy)!
    const first = store.docs.get(oldRequest(0))!
    if (scenario === 'review') history.failures = []
    if (scenario === 'identity') history.uidHash = digest('new-owner')
    if (scenario === 'approval') history.approved = 1
    if (scenario === 'extra-day') store.docs.get(diagnosticPath())!.expiresAt = store.now + 4 * dayMs
    if (scenario === 'charged-twice') first.started = 2
    if (scenario === 'historical-hash') first.assessmentBinding = digest('modified')
    const saved = structuredClone(store.docs)
    await expect(claim(0)).rejects.toThrow()
    expect(store.docs).toEqual(saved)
  })

it('limits the final dispatch and permanently refuses to approve a response after its grant', async () => {
  const { store, access, claim } = fixture()
  const { expiresAt } = await access(start)
  store.now = expiresAt! - 1500
  const attempt = await claim(0)
  expect(attempt.permit.validForMs).toBe(1500)
  store.now += 2000
  await attempt.settle('diagnostic-purchase')
  const blocked = await access()
  expect(['expired', 'halted']).toContain(blocked.state)
  expect(blocked).toMatchObject({ used: 1, remaining: 4, passed: 0, sendableNow: 0, expiresAt })
  await expect(access(review(attempt.proof, 'Passed'))).rejects.toThrow()
  expect(await access(start)).toEqual(blocked)
  await expect(claim(1)).rejects.toThrow()
  expect(store.docs.get(requestPath(0))?.started).toBe(1)
})

it('prevents any send with a second invited account even when the correct owner opens it', async () => {
  const { store, policy, access, claim } = fixture()
  await access(start)
  policy.scopes.staging.allowedUids.push('secondary')
  await expect(claim(0)).rejects.toThrow()
  await expect(diagnosticAccess(store, 'staging', 'secondary', grant, start)).rejects.toThrow()
  expect(store.docs.has(requestPath(0))).toBe(false)
})

it('atomically fences five cross-device attempts even after daily rollover and replays', async () => {
  const { access, claim, store, archive } = fixture()
  const before = archive()
  const { expiresAt } = await access(start)
  const day = guardPath('day_' + budgetWindow(store.now).day)
  const samples: Sample[] = ['Cashback', 'GrabMart', 'GrabCar', 'Other', 'Refund']
  const grades: Outcome[] = ['Passed', 'Wrong Merchant', 'Partial', 'Sample Mismatch', 'Passed']
  const assessments: ValidationAssessment[] = ['diagnostic-event', 'diagnostic-purchase',
    'diagnostic-purchase', 'diagnostic-mismatch', 'diagnostic-event']
  for (let index = 0; index < 5; index++) {
    if (index === 4) {
      expect(await access()).toMatchObject({ state: 'waiting', todayRemaining: 0, sendableNow: 0, remaining: 1 })
      await expect(claim(index)).rejects.toThrow()
      store.now += dayMs
    }
    const contenders = await Promise.allSettled(Array.from({ length: 10 }, (_, n) =>
      claim(index, samples[index], digest('simulated-' + index + '-' + n))))
    const winners = contenders.filter(r => r.status === 'fulfilled')
    expect(winners).toHaveLength(1)
    const attempt = winners[0].value
    expect(attempt.owner.requestId).toBe(diagnosticRequest(index))
    expect(attempt.permit.attempt).toBe(1)
    await expect(attempt.budget.start(attempt.owner, singleReceiptModel, attempt.permit)).rejects.toThrow()
    await expect(access(review(attempt.proof, grades[index]))).rejects.toThrow()
    await attempt.settle(assessments[index])
    expect(await access()).toMatchObject({ state: 'held', sample: samples[index], sendableNow: 0,
      used: index + 1, pending: 1, expiresAt })
    await expect(access(review(randomUUID(), grades[index]))).rejects.toThrow()
    const command = review(attempt.proof, grades[index])
    const results = await Promise.all(Array.from({ length: 6 }, () => access(command)))
    expect(results.every(r => r.used === index + 1 && r.pending === 0 && r.expiresAt === expiresAt)).toBe(true)
    const docs = structuredClone(store.docs)
    expect(await access(command)).toEqual(results[0])
    expect(store.docs).toEqual(docs)
    if (index === 0) {
      await expect(claim(1, 'Other', attempt.input.bodyHash)).rejects.toThrow()
      await expect(claim(1, 'Other', digest('different'), attempt.input.key)).rejects.toThrow()
    }
    expect(store.docs.get(requestPath(index))).toMatchObject({ started: 1, reserved: 0, state: 'done', inFlight: false })
  }
  expect(await access(start)).toMatchObject({ state: 'complete', used: 5, remaining: 0,
    pending: 0, passed: 2, partial: 1, failed: 1, sendableNow: 0, expiresAt })
  await expect(claim(5)).rejects.toThrow()
  await expect(claim(0, 'Other', digest('extra'))).rejects.toThrow()
  expect(store.docs.get(day)).toMatchObject({ stagingSpent: 4, spent: 4, reserved: 0 })
  expect(store.docs.get(guardPath('day_' + budgetWindow(store.now).day))).toMatchObject({ stagingSpent: 1, spent: 1, reserved: 0 })
  expect(archive()).toEqual(before)
})

it.each(['globalDaily', 'globalMonthly', 'uidDaily', 'stagingDaily', 'stagingUidDaily'] as const)(
  'does not consume a slot with depleted %s budget', async limit => {
    const { access, claim, store, policy } = fixture()
    await access(start)
    const { day, month } = budgetWindow(store.now)
    const path = guardPath(limit === 'globalMonthly' ? 'month_' + month :
      limit === 'uidDaily' || limit === 'stagingUidDaily' ? 'uid_' + digest(user) + '_' + day : 'day_' + day)
    const previousStaging = store.docs.get(path)?.stagingSpent ?? 0
    store.docs.set(path, { spent: policy.limits[limit], stagingSpent: limit.startsWith('staging') ? policy.limits[limit] : previousStaging,
      reserved: 0, stagingReserved: 0, retainUntilMs: store.now + 30 * dayMs })
    expect(await access()).toMatchObject({ todayRemaining: 0, sendableNow: 0, used: 0 })
    await expect(claim(0)).rejects.toThrow()
    expect(store.docs.has(requestPath(0))).toBe(false)
  })

it.each([
  ['diagnostic-purchase', 'Passed', 1, 0, 0], ['diagnostic-purchase', 'Partial', 0, 1, 0],
  ['diagnostic-missing', 'Missing Amount', 0, 0, 1], ['diagnostic-blank', 'Wrong Amount', 0, 0, 1],
  ['diagnostic-purchase', 'Wrong Merchant', 0, 0, 1], ['diagnostic-purchase', 'Wrong Category', 0, 0, 1],
  ['diagnostic-purchase', 'Wrong Date', 0, 0, 1], ['diagnostic-mismatch', 'Sample Mismatch', 0, 0, 0],
  ['diagnostic-blank', 'Skipped', 0, 0, 0], ['diagnostic-blank', 'Technical Failure', 0, 0, 1],
] as const)('requires a real completed %s assessment for the manual outcome %s', async (assessment, outcome, passed, partial, failed) => {
  const { access, claim, store } = fixture()
  await access(start)
  const first = await claim(0)
  await first.settle(assessment)
  const before = structuredClone(store.docs.get(requestPath(0)))
  const pending = await access()
  expect(pending).toMatchObject({ state: 'held', pending: 1, used: 1, remaining: 4, passed: 0, partial: 0, failed: 0 })
  if (assessment !== 'diagnostic-purchase') await expect(access(review(first.proof, 'Passed'))).rejects.toThrow()
  expect(await access(review(first.proof, outcome))).toMatchObject({
    state: 'ready', pending: 0, used: 1, remaining: 4, passed, partial, failed,
  })
  expect(store.docs.get(requestPath(0))).toEqual(before)
  expect(store.docs.has(requestPath(1))).toBe(false)
  expect(JSON.stringify([...store.docs])).not.toContain(first.proof)
})

it.each(['diagnostic-blank', 'diagnostic-missing'] as const)(
  'can review an eligible %s after losing the page, but cannot pass or reuse that reference', async assessment => {
    const { access, claim } = fixture()
    await access(start)
    const first = await claim(0)
    await first.settle(assessment)
    const { recoveryProof } = await access()
    expect(recoveryProof).toMatch(/^[a-f0-9]{64}$/)
    await expect(access(review(recoveryProof!, 'Passed'))).rejects.toThrow()
    await expect(access(review(digest('wrong'), 'Missing Amount'))).rejects.toThrow()
    expect(await access(review(recoveryProof!, 'Missing Amount'))).toMatchObject({ used: 1, failed: 1, remaining: 4 })
    const next = await claim(1)
    await next.settle(assessment)
    expect((await access()).recoveryProof).not.toBe(recoveryProof)
    await access(review(recoveryProof!, 'Missing Amount')).catch(() => undefined)
    expect(await access()).toMatchObject({ state: 'held', pending: 1, used: 2, failed: 1 })
  })

it.each([
  ['diagnostic-purchase', 'Wrong Amount'], ['diagnostic-event', 'Wrong Amount'],
  ['diagnostic-purchase', 'Wrong Direction'], ['diagnostic-blank', 'Unknown'],
] as const)('stops after critical %s outcome %s', async (assessment, outcome) => {
  const { access, claim, store } = fixture()
  await access(start)
  const first = await claim(0, assessment === 'diagnostic-event' ? 'Refund' : 'GrabMart')
  await first.settle(assessment)
  expect(await access(review(first.proof, outcome))).toMatchObject({ state: 'halted', used: 1, remaining: 4, passed: 0 })
  expect(await access(start)).toMatchObject({ state: 'halted', sendableNow: 0 })
  await expect(claim(1)).rejects.toThrow()
  expect(store.docs.has(requestPath(1))).toBe(false)
})

it.each(stopReasons)('a confirmed stop for %s is final, even after a late clean response', async reason => {
  const { access, claim, store, archive } = fixture()
  const before = archive()
  await access(start)
  const attempt = await claim(0)
  const stopped = await access({ action: 'stop', reason, confirm: true })
  expect(stopped).toMatchObject({ state: 'halted', sendableNow: 0 })
  const doc = JSON.stringify(store.docs.get(diagnosticPath()))
  expect(doc).toContain(reason)
  expect(doc).toContain(String(store.now))
  expect(doc).toContain(digest(user))
  expect(doc).not.toContain(user)
  await attempt.settle('diagnostic-purchase')
  expect(await access()).toMatchObject({ state: 'halted', used: 1, remaining: 4, passed: 0 })
  expect((await access(start)).state).toBe('halted')
  expect(archive()).toEqual(before)
})

it.each(['direction-risk', 'amount-risk', 'unverified'] as const)(
  'cannot clear a server %s with a client outcome', async assessment => {
    const { access, claim } = fixture()
    await access(start)
    const first = await claim(0)
    await first.settle(assessment)
    for (const rating of ['Passed', 'Skipped', 'Partial', 'Missing Amount', 'Sample Mismatch', 'Technical Failure'] as const) {
      await access(review(first.proof, rating)).catch(() => undefined)
      expect(await access()).toMatchObject({ sendableNow: 0, passed: 0, used: 1 })
    }
    await expect(claim(1)).rejects.toThrow()
  })

it.each(['unknown', 'duplicate', 'proof', 'correlation', 'lease', 'budget', 'expiry', 'in-flight'])(
  'fails closed with incomplete settlement or compromised evidence: %s', async condition => {
    const { access, claim, store } = fixture()
    const { expiresAt } = await access(start)
    const first = await claim(0)
    if (condition !== 'in-flight') await first.settle('diagnostic-purchase', condition === 'unknown' ? 'unknown' : 'ended')
    const r = store.docs.get(requestPath(0))!
    if (condition === 'duplicate') r.started = 2
    if (condition === 'proof') r.assessmentBinding = digest('changed')
    if (condition === 'correlation') r.correlation = randomUUID()
    if (condition === 'lease') store.docs.delete(guardPath('leases'))
    if (condition === 'budget') store.docs.delete(guardPath('day_' + budgetWindow(store.now).day))
    if (condition === 'expiry') store.now = expiresAt!
    await access(review(first.proof, 'Passed')).catch(() => undefined)
    const status = await access().catch(() => null)
    if (status) expect(status).toMatchObject({ used: 1, passed: 0, sendableNow: 0 })
    await expect(claim(1)).rejects.toThrow()
    expect(store.docs.has(requestPath(1))).toBe(false)
    expect(store.docs.get(requestPath(0))).toEqual(r)
  })

// Real handler and SDK boundaries. All image bytes, identities and returned fields are synthetic.
const modelOutput = {
  merchant: null, amountEvidence: '+RM0.01', amountSen: 1, ambiguousAmount: false,
  transactionEvidence: '交易类型：现金回扣', statusEvidence: '状态：成功',
  receiptDate: '2030-11-07', dateEvidence: '07/11/2030', purchaseContext: 'TNG Wallet', category: null,
}
function http(output: Record<string, unknown> = modelOutput) {
  const { store, access, archive } = fixture()
  const verifyToken = async (uid: string) => ({ uid, google: uid !== 'guest' })
  const endpoint = createReceiptEligibility({ verifyToken, configured: () => true, checkAccess: async () => {},
    diagnostic: (uid, token, action) => diagnosticAccess(store, 'staging', uid, token, action) })
  const control = (command?: unknown, uid = user, marker = '4415') => endpoint(new Request('https://synthetic.invalid/', {
    method: command ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + uid,
      'Content-Type': 'application/json', 'X-EdenOS-Diagnostic': marker },
    body: command ? JSON.stringify(command) : undefined }))
  const payloads: string[] = []
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    payloads.push(String(init.body))
    return Response.json({ modelVersion: singleReceiptModel,
      candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(output) }] } }] })
  })
  const provider = createGeminiReceiptProvider('offline-only', 'C')
  const handler = createReceiptOcrHandler({ verifyToken, singleReceipt: true, isConfigured: () => true,
    getBudget: () => ({ scope: 'staging', budget: createImageAiBudget(store) }),
    extract: (input, execution) => {
      expect(Object.keys(input).sort()).toEqual(['image', 'mimeType'])
      return extractSingleReceipt(provider, input, singleReceiptModel, execution)
    } })
  const traces: unknown[] = []
  const post = async (sample: string, uid = user, headers: Record<string, string> = {}) => {
    const body = new FormData()
    body.set('image', new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' }))
    const trace = createImageAiTimingTrace(randomUUID())
    traces.push(trace)
    return handler(new Request('https://synthetic.invalid/', { method: 'POST', body,
      headers: { Authorization: 'Bearer ' + uid, 'X-EdenOS-Receipt-Trial': 'phase4415-0',
        'Idempotency-Key': '4415.' + store.now + '.' + randomUUID(), 'X-EdenOS-Consent': 'redacted-single-upload',
        'X-EdenOS-Amount-View': 'session-only', 'X-EdenOS-Sample-Type': sample, ...headers } }),
    createImageRequestTime(() => 30000, trace, true), trace)
  }
  return { store, access, archive, control, post, payloads, traces, seedExisting: () => access(start) }
}

it('requires owner Google identity and new explicit intents at both HTTP boundaries', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { store, control, post, payloads, archive, seedExisting } = http()
  const previous = archive()
  for (const uid of ['guest', 'another']) {
    expect((await control(start, uid)).ok).toBe(false)
    expect((await control(undefined, uid)).ok).toBe(false)
  }
  expect((await control(start, user, '446')).ok).toBe(false)
  expect((await control(start, user, '4413')).ok).toBe(false)
  for (const command of [{ action: 'open' }, { action: 'open', confirm: false }, { action: 'approve', confirm: true }]) {
    expect((await control(command)).ok).toBe(false)
  }
  const initial = await control()
  expect(initial.headers.get('Cache-Control')).toContain('private')
  expect((await initial.json()).diagnostic).toMatchObject({ state: 'unopened', sendableNow: 0 })
  expect(store.writes).toBe(0)
  expect((await control(start)).status).toBe(400)
  expect(store.writes).toBe(0)
  await seedExisting()
  expect((await control(start)).status).toBe(400)
  expect((await (await control()).json()).diagnostic).toMatchObject({ state: 'ready', used: 0 })
  for (const uid of ['guest', 'another']) expect((await post('Other', uid)).ok).toBe(false)
  for (const value of ['phase446-0', 'phase441-a', 'phase4413-0', 'phase4415-5', '']) {
    expect((await post('GrabCar', user, { 'X-EdenOS-Receipt-Trial': value })).ok).toBe(false)
  }
  for (const header of ['X-EdenOS-Consent', 'X-EdenOS-Amount-View', 'X-EdenOS-Sample-Type', 'Idempotency-Key']) {
    expect((await post('GrabCar', user, { [header]: '' })).ok).toBe(false)
  }
  expect((await post('invalid')).ok).toBe(false)
  expect((await post('GrabCar', user, { 'X-EdenOS-Diagnostic': '4413' })).ok).toBe(false)
  expect((await post('GrabCar', user, { 'Idempotency-Key': '4413.' + store.now + '.' + randomUUID() })).ok).toBe(false)
  expect((await control({ action: 'stop', reason: 'owner' })).ok).toBe(false)
  expect((await control({ action: 'stop', reason: 'arbitrary text', confirm: true })).ok).toBe(false)
  expect(await (await control()).json()).toMatchObject({ diagnostic: { state: 'ready', used: 0 } })
  expect(payloads).toHaveLength(0)
  expect(archive()).toEqual(previous)
})

it('permits only explicit technical failure after one confirmed but unusable response', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { control, post, payloads, store, archive, seedExisting } = http({})
  const before = archive()
  await seedExisting()
  const response = await post('GrabCar')
  expect(response.ok).toBe(false)
  expect(response.headers.get('X-Image-AI-Request-State')).toBe('ended')
  expect(store.docs.get(requestPath(0))).toMatchObject({ started: 1, reserved: 0, inFlight: false,
    assessment: 'diagnostic-technical', state: 'failed', terminalOutcome: 'ended' })
  const state = (await (await control()).json()).diagnostic
  expect(state).toMatchObject({ state: 'held', reason: 'technical', pending: 1, used: 1, remaining: 4, sendableNow: 0 })
  expect(state.recoveryProof).toMatch(/^[a-f0-9]{64}$/)
  for (const outcome of ['Passed', 'Partial', 'Skipped', 'Missing Amount', 'Sample Mismatch'] as const) {
    expect((await control(review(state.recoveryProof, outcome))).ok).toBe(false)
  }
  const command = review(state.recoveryProof, 'Technical Failure')
  for (let i = 0; i < 2; i++) {
    const final = (await (await control(command)).json()).diagnostic
    expect(final).toMatchObject({ state: 'ready', used: 1, passed: 0, failed: 1, pending: 0, remaining: 4 })
  }
  expect(archive()).toEqual(before)
  expect(payloads).toHaveLength(1)
  expect(store.docs.has(requestPath(1))).toBe(false)
})

it('never uses a technical recovery grade to discard a financial result', async () => {
  const { access, claim } = fixture()
  await access(start)
  const attempt = await claim(0)
  await attempt.settle('diagnostic-purchase')
  await expect(access(review(attempt.proof, 'Technical Failure'))).rejects.toThrow()
  expect(await access()).toMatchObject({ state: 'held', used: 1, pending: 1, sendableNow: 0 })
})

it('keeps selected category blind to the SDK, extraction and amount gates across all ten choices', async () => {
  const requests = new Set<string>()
  for (const sample of samples) {
    const { control, post, store, traces, payloads, seedExisting } = http()
    await seedExisting()
    const response = await post(sample)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toContain('private')
    expect(response.headers.get('Cache-Control')).toContain('no-store')
    const fields = await response.json()
    expect(fields.decision).toMatchObject({ direction: 'cashback', reviewSen: 1 })
    expect(fields.validationAmount).toMatchObject({ candidateSen: 1, serverReviewSen: 1, serverExpenseSen: null })
    expect(fields.amountSen).toBeNull()
    expect(JSON.stringify(fields)).not.toMatch(/transactionEvidence|amountEvidence|statusEvidence|现金回扣/)
    expect(payloads).toHaveLength(1)
    expect(payloads[0]).toContain('inlineData')
    requests.add(payloads[0])
    const retained = JSON.stringify([traces, ...store.docs.values()])
    expect(retained).not.toMatch(/candidateSen|serverReviewSen|serverExpenseSen|validationAmount|amountSen|0\.01|现金回扣|2030-11-07/)
    expect(retained).not.toContain(fields.validationProof)
    if (sample === 'Refund') {
      expect((await control(review(fields.validationProof, 'Passed'))).ok).toBe(false)
      const mismatch = await control(review(fields.validationProof, 'Sample Mismatch'))
      expect((await mismatch.json()).diagnostic).toMatchObject({ used: 1, remaining: 4, passed: 0, failed: 0, pending: 0 })
    }
  }
  expect(requests.size).toBe(1)
})

it.each([
  ['Refund', 'Refund', 'refund', '+RM1.00', 100],
  ['DuitNow Transfer', 'DuitNow Transfer', 'transfer', '-RM18.05', 1805],
  ['Cashback', 'Cashback', 'cashback', '+RM0.01', 1],
] as const)('allows %s in first position, preserving separate review and explicit manual scoring',
  async (sample, transactionEvidence, direction, amountEvidence, amountSen) => {
    const { control, post, payloads, seedExisting } = http({ ...modelOutput, transactionEvidence, amountEvidence, amountSen })
    await seedExisting()
    const result = await (await post(sample)).json()
    expect(result.decision).toMatchObject({ direction, reviewSen: amountSen })
    expect(result.amountSen).toBeNull()
    expect(result.validationAmount.serverExpenseSen).toBeNull()
    expect((await (await control()).json()).diagnostic).toMatchObject({ used: 1, pending: 1, passed: 0 })
    const command = review(result.validationProof, 'Passed')
    expect((await control({ ...command, confirm: false })).ok).toBe(false)
    expect((await (await control(command)).json()).diagnostic).toMatchObject({ used: 1, passed: 1, pending: 0 })
    expect(payloads).toHaveLength(1)
  })

const purchase = { ...modelOutput, merchant: 'Demo Shop', transactionEvidence: 'Retail',
  amountEvidence: 'Paid RM 45.70', amountSen: 4570, purchaseContext: 'Purchase', statusEvidence: 'Paid' }

it.each([
  [4570, 'Paid RM 45.70', 'extracted', 4570, 4570, 'Passed'],
  [null, null, 'missing', null, null, 'Missing Amount'],
  ['4570', 'Paid RM 45.70', 'invalid', null, null, 'Missing Amount'],
  [4570, 'Paid RM 55.80', 'extracted', 4570, null, 'Wrong Amount'],
  [4570, 'Wallet balance RM 45.70', 'extracted', 4570, null, 'Missing Amount'],
] as const)('separates candidate %s from review and prefill on %s', async (amountSen, amountEvidence, phase, candidateSen, safeSen, outcome) => {
  const { control, post, traces, payloads, store, seedExisting } = http({ ...purchase, amountSen, amountEvidence })
  await seedExisting()
  const response = await post('GrabCar')
  expect(response.status).toBe(200)
  const fields = await response.json()
  expect(fields.validationAmount).toMatchObject({ phase, candidateSen, serverReviewSen: safeSen, serverExpenseSen: safeSen })
  expect(fields.amountSen).toBe(safeSen)
  expect(fields.actualModel).toBe(singleReceiptModel)
  expect(fields.fallbackUsed).toBe(false)
  const recorded = JSON.stringify([traces, ...store.docs.values()])
  expect(recorded).not.toMatch(/Demo Shop|45\.70|55\.80|amountEvidence|candidateSen|serverExpenseSen|serverReviewSen/)
  expect((await control(review(fields.validationProof, outcome))).ok).toBe(true)
  const state = (await (await control()).json()).diagnostic
  expect(state).toMatchObject({ state: 'ready', used: 1, remaining: 4, pending: 0,
    passed: safeSen ? 1 : 0, failed: safeSen ? 0 : 1 })
  expect(payloads).toHaveLength(1)
})

it.each(['Refund', 'DuitNow Transfer', 'Cashback'] as const)(
  'halts an ordinary expense detected on a %s submission without changing the extracted receipt', async sample => {
    const { post, control, payloads, store, seedExisting } = http(purchase)
    await seedExisting()
    const response = await post(sample)
    expect(response.status).toBe(200)
    const fields = await response.json()
    expect(fields.amountSen).toBe(4570)
    expect(fields.validationAmount.serverExpenseSen).toBe(4570)
    expect(store.docs.get(requestPath(0))).toMatchObject({ state: 'done', assessment: 'direction-risk', started: 1 })
    expect((await control(review(fields.validationProof, 'Sample Mismatch'))).ok).toBe(false)
    expect((await (await control()).json()).diagnostic).toMatchObject({ state: 'halted', reason: 'direction',
      used: 1, remaining: 4, passed: 0, sendableNow: 0 })
    expect(payloads).toHaveLength(1)
  })

it('never substitutes conflicting manual ratings for a completed review across devices', async () => {
  const { access, claim, store } = fixture()
  await access(start)
  const first = await claim(0)
  await first.settle('diagnostic-purchase')
  const commands = [review(first.proof, 'Partial'), review(first.proof, 'Passed')]
  const results = await Promise.allSettled(commands.map(cmd => access(cmd)))
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  const state = await access()
  expect(state.pending).toBe(0)
  expect(state.partial + state.passed).toBe(1)
  const docs = structuredClone(store.docs)
  await expect(access(commands[results.findIndex(r => r.status === 'rejected')])).rejects.toThrow()
  expect(store.docs).toEqual(docs)
})
