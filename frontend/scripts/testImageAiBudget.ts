import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { createFirestoreImageAiStore } from '../server/firestoreImageAiStore'
import { validationAccess, budgetWindow, checkImageAccess, createImageAiBudget, digest, guardPath, imageRequestOwner, leaseCooldownMs,
  ReceiptTrialUsedError, type GuardStore, type GuardTransaction, type ImageOperation, type ImagePolicy, type Reservation } from '../server/imageAiBudget'
import { createImageExecution } from '../server/imageAiExecution'
import { createImageRequestTime } from '../server/imageAiTiming'
import { testImagePolicy } from '../server/testSupport/imageAi'

// 这个入口只能连接显式本地 demo Emulator，不能借用真实凭据或项目。
if (!/^127\.0\.0\.1:\d{4,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')) throw Error('Local Firestore Emulator is required')
const app = initializeApp({ projectId: 'demo-edenos-rules' }, 'image-ai-isolated-tests')
const db = getFirestore(app), raw = createFirestoreImageAiStore(db)
let callbacks = 0, reads = 0, writes = 0, readOperations = 0
const store: GuardStore = { transact: (work, options) => raw.transact((tx) => {
  callbacks++
  const tracked: GuardTransaction = {
    get: (path) => { reads++; readOperations++; return tx.get(path) },
    getAll: (paths) => { reads += paths.length; readOperations++; return tx.getAll(paths) },
    set: (path, data) => { writes++; tx.set(path, data) },
  }
  return work(tracked)
}, options) }
const events: Record<string, unknown>[] = []
async function reset(policy: ImagePolicy = testImagePolicy()) {
  await db.recursiveDelete(db.collection('_imageAiGuard'))
  await db.doc(guardPath('policy')).set(policy)
  callbacks = 0; reads = 0; writes = 0; readOperations = 0
}
async function request(uid: string, operation: ImageOperation = 'receipt-ocr', key = `${Date.now()}.${randomUUID()}`) {
  const b = createImageAiBudget(store)
  const r = await b.reserve({ uid, operation, scope: 'production', key, bodyHash: digest('synthetic'), remainingMs: 45000 })
  return { b, r }
}
async function simulateElapsedLease(handles: Reservation[], cooled: boolean) {
  // 只回拨 demo 夹具的时间字段；线上没有此入口，不能用它代替实际等待/窗口核实。
  const doc = db.doc(guardPath('leases')), data = (await doc.get()).data()!
  const until = Date.now() - (cooled ? leaseCooldownMs + 1000 : 1000)
  for (const handle of handles) {
    const slot = data.slots.find((item: { owner: string }) => item.owner === handle.owner)
    slot.until = until
    await db.doc(guardPath(`req_${handle.requestId}`)).update({ leaseUntil: until, deadline: until - 45000 })
  }
  await doc.set(data)
}
try {
  await reset()
  const baselineStarted = performance.now()
  const { b, r } = await request('alice')
  assert.equal(reads, 6)
  assert.equal(readOperations, 3)
  events.push({ test: 'reserve-batched-read', reads, readOperations, writes, callbacks })
  let providerCalls = 0
  const permit = await b.start(r, 'mock-only')
  providerCalls++
  await b.completed(r, permit)
  await b.finish(r, 'done')
  const measuredSingle = { reads, writes, callbacks, localElapsedMs: Math.round(performance.now() - baselineStarted) }
  assert.equal(providerCalls, 1)
  assert.equal((await db.doc(guardPath(`day_${r.day}`)).get()).data()?.spent, 1)
  await assert.rejects(request('alice', 'receipt-ocr', 'invalid-key'))
  events.push({ test: 'single-success-accounting', ...measuredSingle, providerCalls })

  await reset()
  const baselineFallbackStarted = performance.now()
  const fallbackRequest = await request('alice')
  await fallbackRequest.b.completed(fallbackRequest.r, await fallbackRequest.b.start(fallbackRequest.r, 'mock-primary'))
  await fallbackRequest.b.completed(fallbackRequest.r, await fallbackRequest.b.start(fallbackRequest.r, 'mock-fallback'))
  await fallbackRequest.b.finish(fallbackRequest.r, 'done')
  assert.equal((await db.doc(guardPath(`day_${fallbackRequest.r.day}`)).get()).data()?.spent, 2)
  events.push({ test: 'two-attempt-accounting', reads, writes, callbacks, attempts: 2,
    localElapsedMs: Math.round(performance.now() - baselineFallbackStarted) })

  for (const attempts of [1, 2]) {
    await reset()
    const execution = createImageExecution(createImageAiBudget(store), { uid: 'alice', scope: 'production',
      operation: 'receipt-ocr', key: `${Date.now()}.${randomUUID()}`, bodyHash: digest('synthetic') },
      createImageRequestTime(() => 30000)!)
    const before = performance.now()
    for (let i = 0; i < attempts; i++) await execution.attempt('mock-only', async () => 'synthetic')
    await execution.finish('done')
    const spent = (await db.collection('_imageAiGuard').where('spent', '==', attempts).get()).size
    assert.equal(spent, 3)
    assert.equal(callbacks, attempts + 1)
    if (attempts === 1) assert.deepEqual({ reads, readOperations, writes }, { reads: 8, readOperations: 4, writes: 7 })
    events.push({ test: 'combined-admission-accounting', attempts, reads, readOperations, writes, callbacks,
      localElapsedMs: Math.round(performance.now() - before) })
  }


  // 对照普通生产单收据路径。只执行本地许可与结算，不连接外部模型。
  for (const single of [false, true]) {
    await reset()
    const input = { uid: 'alice', scope: 'production' as const, operation: 'receipt-ocr' as const,
      key: Date.now() + '.' + randomUUID(), bodyHash: digest('synthetic-counter-batch'),
      ...(single ? { singleReceipt: true as const } : {}) }
    const owner = imageRequestOwner(input)
    const budget = createImageAiBudget(store)
    const admit = () => budget.admit(input, owner, 'gemini-3.5-flash-lite', () => Date.now() + 20000)
    const before = performance.now()
    await admit()
    const admitMs = Math.round(performance.now() - before)
    const admissionBatches = readOperations
    assert.equal(admissionBatches, single ? 2 : 3)
    assert.equal(reads, 6)
    await budget.finish(owner, 'done', { latestAttempt: 1, confirmedAttempt: 1, outcome: 'ended', admission: input })
    assert.deepEqual({ reads, readOperations, writes, callbacks }, { reads: 8, readOperations: single ? 3 : 4, writes: 7, callbacks: 2 })
    events.push({ test: 'receipt-admission-batch', single, admissionBatches, admitMs, reads, readOperations, writes, callbacks })
    await assert.rejects(admit(), { code: 'request-processed' })
    assert.equal(writes, 7)
    assert.equal((await db.doc(guardPath('req_' + owner.requestId)).get()).data()?.started, 1)
  }

  // 单次验收跨设备与请求键共享同一账本。放宽本地夹具的并发和日额，排除其他门禁碰巧串行化的假阳性。
  const trialPolicy = testImagePolicy()
  trialPolicy.scopes.staging.allowedUids = ['alice']
  Object.assign(trialPolicy.limits, { uidConcurrent: 12, globalConcurrent: 12, stagingConcurrent: 12,
    stagingDaily: 20, stagingUidDaily: 20 })
  await reset(trialPolicy)
  // Verify the read-only adapter against the emulator, including grant revocation.
  await checkImageAccess(store, 'staging', 'alice')
  assert.deepEqual({ reads, readOperations, writes }, { reads: 2, readOperations: 2, writes: 0 })
  await db.doc(guardPath('policy')).update({ enabled: false })
  await assert.rejects(checkImageAccess(store, 'staging', 'alice'), { code: 'ai-disabled' })
  await db.doc(guardPath('policy')).update({ enabled: true })
  await assert.rejects(checkImageAccess(store, 'staging', 'bob'), { code: 'ai-forbidden' })
  assert.equal(writes, 0)
  events.push({ test: 'read-only-eligibility-rechecks', reads, readOperations, writes })
  const trialKeys = new Set<string>()
  let trialCalls = 0
  async function trial() {
    const key = Date.now() + '.' + randomUUID()
    trialKeys.add(key)
    const execution = createImageExecution(createImageAiBudget(store), { uid: 'alice', scope: 'staging',
      operation: 'receipt-ocr', receiptTrial: true, key, bodyHash: digest('synthetic-trial') },
      createImageRequestTime(() => 30000, undefined, true)!)
    try {
      await execution.attempt('gemini-3.5-flash-lite', async () => { trialCalls++ })
    } catch (error) {
      await execution.finish('failed')
      throw error
    }
    await execution.finish('done')
  }
  const contenders = await Promise.allSettled(Array.from({ length: 12 }, trial))
  assert.equal(contenders.filter(x => x.status === 'fulfilled').length, 1)
  await assert.rejects(checkImageAccess(store, 'staging', 'alice'), ReceiptTrialUsedError)
  await assert.rejects(trial(), { code: 'request-processed' })
  assert.equal(trialKeys.size, 13)
  assert.equal(trialCalls, 1)
  const trialDocs = (await db.collection('_imageAiGuard').get()).docs
  const trialLedgers = trialDocs.filter(doc => doc.id.startsWith('req_'))
  assert.equal(trialLedgers.length, 1)
  const ledger = trialLedgers[0].data()
  assert.equal(ledger.state, 'done')
  assert.equal(ledger.started, 1)
  assert.equal(ledger.lastModel, 'gemini-3.5-flash-lite')
  const trialCounters = trialDocs.filter(doc => /^(?:day|month|uid)_/.test(doc.id))
  assert.equal(trialCounters.length, 3)
  for (const doc of trialCounters) {
    assert.equal(doc.data().spent, 1)
    assert.equal(doc.data().stagingSpent, 1)
    assert.equal(doc.data().reserved, 0)
    assert.equal(doc.data().stagingReserved, 0)
  }
  assert.deepEqual(trialDocs.find(doc => doc.id === 'leases')?.data().slots, [])
  events.push({ test: 'receipt-trial-cross-key-race', competingKeys: 12, freshKeyRejectedAfterSettlement: true,
    providerCalls: trialCalls, settledLedgers: trialLedgers.length, spentPerCounter: 1, activeSlots: 0 })

  // Compete for a single new slot after the old Receipt A ledger is already settled.
  const grant = Date.now() - 10000
  await validationAccess(store, 'staging', 'alice', grant, 'open')
  let attempted = 0
  const race = await Promise.allSettled(Array.from({ length: 12 }, async (_, i) => {
    const proof = randomUUID()
    const execution = createImageExecution(createImageAiBudget(store), { uid: 'alice', scope: 'staging',
      operation: 'receipt-ocr', receiptTrial: true, key: Date.now() + '.' + randomUUID(), bodyHash: digest('fixture-' + i),
      validation: { grant, index: 0, proofHash: digest(proof) } }, createImageRequestTime(() => 30000, undefined, true)!)
    try { await execution.attempt('gemini-3.5-flash-lite', async () => { attempted++ }) }
    catch (error) { await execution.finish('failed'); throw error }
    await execution.finish('done', 'candidate')
    return proof
  }))
  const validationWinners = race.filter(item => item.status === 'fulfilled')
  assert.equal(validationWinners.length, 1)
  assert.equal(attempted, 1)
  assert.equal((await validationAccess(store, 'staging', 'alice', grant, 'status')).state, 'held')
  const ok = await validationAccess(store, 'staging', 'alice', grant, 'approve', validationWinners[0].value)
  assert.equal(ok.approved, 1)
  const reread = await trialLedgers[0].ref.get()
  assert.deepEqual(reread.data(), trialLedgers[0].data())
  assert.deepEqual((await db.doc(guardPath('leases')).get()).data()?.slots, [])
  events.push({ test: 'controlled-validation-race', contenders: race.length, attempted, approved: ok.approved, legacyUnchanged: true })

  // A late, duplicated review is a metadata-only transaction, even across adapters.
  const omission = createImageExecution(createImageAiBudget(store), {
    uid: 'alice', scope: 'staging', operation: 'receipt-ocr', receiptTrial: true,
    key: Date.now() + '.' + randomUUID(), bodyHash: digest('missing-synthetic'),
    validation: { grant, index: 1, proofHash: digest(randomUUID()) },
  }, createImageRequestTime(() => 30000, undefined, true)!)
  await omission.attempt('gemini-3.5-flash-lite', async () => undefined)
  await omission.finish('done', 'model-missing')
  const held = await validationAccess(store, 'staging', 'alice', grant, 'status')
  assert(held.failureRef)
  const entries = async () => (await db.collection('_imageAiGuard').get()).docs
    .filter(doc => doc.id !== 'receipt_validation_446').map(doc => doc.data())
  const beforeReview = await entries()
  const reviews = await Promise.all(Array.from({ length: 5 }, () =>
    validationAccess(createFirestoreImageAiStore(db), 'staging', 'alice', grant, 'review-failed', held.failureRef)))
  for (const review of reviews) {
    assert.equal(review.approved, 1); assert.equal(review.reviewed, 2); assert.equal(review.failed, 1)
    assert.equal(review.used, 2); assert.equal(review.expiresAt, held.expiresAt)
  }
  assert.deepEqual(await entries(), beforeReview)
  events.push({ test: 'concurrent-quality-review', devices: reviews.length, chargedAgain: false })

  const p = testImagePolicy(); p.limits.globalDaily = 8
  p.scopes.production.allowedUids = Array.from({ length: 24 }, (_, i) => `synthetic-${i}`)
  await reset(p)
  providerCalls = 0
  let running = 0, maximumRunning = 0
  const results = await Promise.allSettled(p.scopes.production.allowedUids.map(async (uid, i) => {
    const execution = createImageExecution(createImageAiBudget(store), { uid, scope: 'production',
      operation: (['receipt-ocr', 'fitness-screenshot', 'batch-transactions-screenshot'] as const)[i % 3],
      key: Date.now() + '.' + randomUUID(), bodyHash: digest('synthetic') }, createImageRequestTime(() => 30000)!)
    try {
      await execution.attempt('mock-only', async () => {
        providerCalls++; running++; maximumRunning = Math.max(maximumRunning, running)
        await new Promise(resolve => setTimeout(resolve, 10))
        running--
      })
    } catch (error) {
      await execution.finish('failed')
      throw error
    }
    await execution.finish('done')
  }))
  const totals = await db.collection('_imageAiGuard').where('spent', '>=', 0).get()
  const daily = totals.docs.find((doc) => doc.id.startsWith('day_'))?.data()
  assert.ok(providerCalls > 0 && providerCalls <= 8)
  assert.ok(maximumRunning <= 2)
  assert.equal(daily?.spent, providerCalls)
  assert.equal(daily?.reserved, 0)
  assert.ok(results.some((result) => result.status === 'rejected'))
  events.push({ test: '24-concurrent-users-three-functions-fresh-adapters', providerCalls, maximumRunning,
    fulfilled: results.filter((x) => x.status === 'fulfilled').length, rejected: results.filter((x) => x.status === 'rejected').length,
    transactionCallbacks: callbacks, observedReads: reads, observedWrites: writes })

  // Fill the remaining budget with new adapter instances; a later UID cannot obtain a fresh global pool.
  for (let i = providerCalls; i < 8; i++) {
    const { b: adapter, r: handle } = await request(p.scopes.production.allowedUids[i])
    await adapter.completed(handle, await adapter.start(handle, 'mock-only')); await adapter.finish(handle, 'done')
  }
  await assert.rejects(request(p.scopes.production.allowedUids[20]))
  events.push({ test: 'global-exhaustion-survives-fresh-adapter', spent: 8 })

  await reset()
  const pair = await Promise.all([request('alice'), request('bob')])
  await assert.rejects(request('charlie'))
  let arrivals = 0
  let release!: () => void
  const barrier = new Promise<void>((resolve) => { release = resolve })
  await Promise.all(pair.map(async ({ b: adapter, r: handle }) => {
    const permit = await adapter.start(handle, 'mock-only')
    if (++arrivals === 2) release()
    await barrier
    await adapter.completed(handle, permit)
    await adapter.finish(handle, 'done')
  }))
  assert.equal(arrivals, 2)
  events.push({ test: 'two-real-concurrent-reservations', simultaneousProviders: arrivals })

  await reset()
  const key = `${Date.now()}.${randomUUID()}`
  const duplicates = await Promise.allSettled(Array.from({ length: 12 }, () => request('alice', 'receipt-ocr', key)))
  const owners = duplicates.filter((x) => x.status === 'fulfilled')
  assert.equal(owners.length, 1)
  const owned = owners[0].value
  await owned.b.start(owned.r, 'mock-only')
  await owned.b.finish(owned.r, 'failed')
  const unknown = (await db.doc(guardPath(`req_${owned.r.requestId}`)).get()).data()
  assert.equal(unknown?.state, 'unknown')
  assert.equal(unknown?.reserved, 0)
  assert.equal(unknown?.retainUntilMs, undefined)
  await assert.rejects(request('alice', 'receipt-ocr', key))
  await db.doc(guardPath('policy')).update({ enabled: false })
  await simulateElapsedLease([owned.r], false)
  await assert.rejects(owned.b.recover(owned.r, 'isolated_incident', true))
  await simulateElapsedLease([owned.r], true)
  await assert.rejects(owned.b.recover(owned.r, 'isolated_incident', false))
  await owned.b.recover(owned.r, 'isolated_incident', true)
  assert.equal((await db.doc(guardPath(`day_${owned.r.day}`)).get()).data()?.spent, 1)
  assert.deepEqual((await db.doc(guardPath('leases')).get()).data()?.slots, [])
  events.push({ test: 'concurrent-idempotency-quarantine-recovery', owners: owners.length, spentAfterRecovery: 1 })

  // Emulator 中才注入提交后失去响应，验证不把不确定提交转换为模型调用。
  await reset()
  let loseFirstAcknowledgement = true
  const flaky: GuardStore = { async transact(work) {
    const result = await raw.transact(work)
    if (loseFirstAcknowledgement) {
      loseFirstAcknowledgement = false
      throw Error('synthetic lost commit acknowledgement')
    }
    return result
  } }
  let dispatched = 0
  const lostInput = { uid: 'alice', scope: 'production', operation: 'receipt-ocr',
    key: Date.now() + '.' + randomUUID(), bodyHash: digest('synthetic') } as const
  const lostExecution = createImageExecution(createImageAiBudget(flaky), lostInput, createImageRequestTime(() => 30000)!)
  await assert.rejects(lostExecution.attempt('mock-only', async () => { dispatched++ }))
  assert.equal(await lostExecution.finish('failed'), 'not-sent')
  assert.equal(dispatched, 0)
  assert.deepEqual((await db.doc(guardPath('leases')).get()).data()?.slots, [])
  assert.equal((await db.doc(guardPath('day_' + budgetWindow(Date.now()).day)).get()).data()?.spent, 1)
  events.push({ test: 'lost-commit-acknowledgement', providerCalls: dispatched })

  await reset()
  const old = await request('alice')
  const oldDoc = db.doc(guardPath(`req_${old.r.requestId}`))
  // The legacy start races a new combined admission against the same request and lease.
  await oldDoc.update({ preflightUntil: Date.now() - 1 })
  const freshKey = Date.now() + '.' + randomUUID()
  const freshInput = { uid: 'alice', scope: 'production', operation: 'fitness-screenshot', key: freshKey,
    bodyHash: digest('synthetic') } as const
  const freshOwner = imageRequestOwner(freshInput)
  const [lateStart, freshReserve] = await Promise.allSettled([
    old.b.start(old.r, 'late-old'),
    createImageAiBudget(store).admit(freshInput, freshOwner, 'new', () => Date.now() + 30000),
  ])
  assert.equal(lateStart.status, 'rejected')
  if (freshReserve.status === 'rejected') throw freshReserve.reason
  const beforeLease = (await db.doc(guardPath('leases')).get()).data()
  await assert.rejects(old.b.start(old.r, 'late-old'))
  await old.b.finish(old.r, 'failed')
  assert.deepEqual((await db.doc(guardPath('leases')).get()).data(), beforeLease)
  assert.equal(beforeLease!.slots[0].owner, freshOwner.owner)
  assert.equal((await oldDoc.get()).data()!.state, 'failed')
  assert.equal((await db.doc(guardPath('day_' + budgetWindow(Date.now()).day)).get()).data()!.spent, 1)
  events.push({ test: 'preflight-expiry-contends-with-late-start', singleWinner: true, replacementWon: freshReserve.status === 'fulfilled' })

  await reset()
  const startedRequest = await request('alice')
  const uncertainStart = { ...startedRequest.b, start: async (...args: Parameters<typeof startedRequest.b.start>) => {
    await startedRequest.b.start(...args)
    throw Error('synthetic lost start acknowledgement')
  } }
  await assert.rejects(uncertainStart.start(startedRequest.r, 'mock-only').then(() => { dispatched++ }))
  await startedRequest.b.finish(startedRequest.r, 'failed')
  assert.equal(dispatched, 0)
  assert.equal((await db.doc(guardPath(`req_${startedRequest.r.requestId}`)).get()).data()?.state, 'unknown')
  assert.equal((await db.doc(guardPath(`day_${startedRequest.r.day}`)).get()).data()?.spent, 1)
  events.push({ test: 'lost-start-acknowledgement', providerCalls: dispatched, spent: 1, state: 'unknown' })

  await reset()
  const stale = await request('alice')
  const stalePermit = await stale.b.start(stale.r, 'mock-unknown'); await stale.b.finish(stale.r, 'failed')
  await simulateElapsedLease([stale.r], false)
  await assert.rejects(request('alice'))
  await simulateElapsedLease([stale.r], true)
  const competing = await Promise.allSettled(Array.from({ length: 12 }, () => request('alice')))
  const winners = competing.filter((result) => result.status === 'fulfilled')
  assert.equal(winners.length, 1)
  const replacement = winners[0].value
  const audit = await db.collection('_imageAiGuard').where('spentUnchanged', '==', true).get()
  assert.equal(audit.size, 1)
  assert.equal(audit.docs[0].data().providerOutcome, 'unknown')
  await assert.rejects(stale.b.start(stale.r, 'late'))
  await assert.rejects(stale.b.completed(stale.r, stalePermit))
  await assert.rejects(stale.b.finish(stale.r, 'done'))
  const active = (await db.doc(guardPath('leases')).get()).data()!.slots
  assert.equal(active.length, 1); assert.equal(active[0].owner, replacement.r.owner)
  await replacement.b.completed(replacement.r, await replacement.b.start(replacement.r, 'new-only')); await replacement.b.finish(replacement.r, 'done')
  assert.equal((await db.doc(guardPath(`day_${replacement.r.day}`)).get()).data()!.spent, 2)
  assert.equal((await db.doc(guardPath(`req_${stale.r.requestId}`)).get()).data()!.state, 'unknown')
  events.push({ test: 'real-transaction-cooldown-retirement-race', contenders: 12, owners: winners.length, auditCount: 1, oldOutcome: 'unknown', spent: 2 })

  await reset()
  const stalePair = await Promise.all([request('alice'), request('bob')])
  for (const old of stalePair) await old.b.start(old.r, 'mock-unknown') // 保留未开始 fallback 预留，模拟崩溃。
  await simulateElapsedLease(stalePair.map((x) => x.r), true)
  const restored = await request('alice', 'fitness-screenshot')
  await restored.b.completed(restored.r, await restored.b.start(restored.r, 'new-only')); await restored.b.finish(restored.r, 'done')
  const count = (await db.doc(guardPath(`day_${restored.r.day}`)).get()).data()!
  assert.equal(count.spent, 3); assert.equal(count.reserved, 0)
  assert.deepEqual((await db.doc(guardPath('leases')).get()).data()!.slots, [])
  const retired = await db.collection('_imageAiGuard').where('spentUnchanged', '==', true).get()
  assert.equal(retired.size, 2)
  assert.ok(retired.docs.every((doc) => doc.data().reclaimedReserved === 1 && doc.data().providerOutcome === 'unknown'))
  events.push({ test: 'two-crashed-workers-retired-no-spent-refund', retired: 2, unusedReturned: 2, spent: 3 })
  process.stdout.write(JSON.stringify({ success: true, project: 'demo-edenos-rules', events }) + '\n')
} finally { await db.terminate(); await deleteApp(app) }
