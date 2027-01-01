import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { createFirestoreImageAiStore } from '../server/firestoreImageAiStore'
import { budgetWindow, createImageAiBudget, digest, guardPath, imageRequestOwner, singleReceiptModel,
  validationRequest, type GuardStore, type ImageAdmission, type ValidationAssessment } from '../server/imageAiBudget'
import { diagnosticAccess, diagnosticRequest, diagnosticPath } from '../server/diagnosticCampaign'
import { historicalDocs } from '../server/testSupport/diagnosticHistory'
import { testImagePolicy } from '../server/testSupport/imageAi'
import type { DiagnosticAction, Outcome } from '../shared/diagnosticValidation'

// 只允许本机 demo。每轮创建独立测试前缀，不清空其他模拟器文档。
const projectId = 'demo-edenos-rules'
if (!/^127\.0\.0\.1:\d{4,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '') ||
    (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== projectId)) {
  throw Error('An isolated local demo-edenos-rules Firestore emulator is required')
}
const app = initializeApp({ projectId }, 'diagnostic-4415-demo')
const db = getFirestore(app)
const grant = 'owner-final-five-v1', uid = 'synthetic-owner'
const open = { action: 'open', confirm: true } as const
const review = (proof: string, outcome: Outcome): DiagnosticAction => ({ action: 'review', proof, outcome, confirm: true })

async function fixture(simulateDayRollover = false) {
  // Only the rollover test offsets emulator snapshot times for day one. This is
  // local calendar simulation, not a change to the machine or any service clock.
  let offset = simulateDayRollover ? -86400000 : 0
  const now = () => Date.now() + offset
  const stamp = <T extends { time: number }>(snap: T) => ({ ...snap, time: snap.time + offset })
  const prefix = 'diagnosticDemo/' + randomUUID() + '/'
  const policy = testImagePolicy()
  policy.scopes.staging.allowedUids = [uid]
  const history = historicalDocs(uid, now())
  const seed = db.batch()
  for (const [key, value] of history) seed.create(db.doc(prefix + key), value)
  seed.create(db.doc(prefix + guardPath('policy')), policy)
  seed.create(db.doc(prefix + guardPath('leases')), { slots: [] })
  await seed.commit()

  // Independent adapters run the same production transactions against the demo only.
  const adapter = (): GuardStore => {
    const raw = createFirestoreImageAiStore(db)
    return { transact: (work, opts) => raw.transact(tx => work({
      get: async path => stamp(await tx.get(prefix + path)),
      getAll: async paths => (await tx.getAll(paths.map(path => prefix + path))).map(stamp),
      set: (path, data) => tx.set(prefix + path, data),
    }), opts) }
  }
  const read = async (path: string) => (await db.doc(prefix + path).get()).data()
  const access = (action: DiagnosticAction | 'status' = 'status') => diagnosticAccess(adapter(), 'staging', uid, grant, action)
  const assertHistory = async () => {
    const keys = [guardPath('receipt_validation_446'), guardPath('receipt_diagnostic_4413'), ...[0, 1, 2].map(i => guardPath('req_' + validationRequest(i)))]
    for (const key of keys) assert.deepEqual(await read(key), history.get(key))
  }
  async function admit(index: number, image = digest('synthetic-' + index)) {
    const proof = randomUUID()
    const admission: ImageAdmission = { uid, scope: 'staging', operation: 'receipt-ocr',
      key: '4415.' + now() + '.' + randomUUID(), correlation: randomUUID(), receiptTrial: true,
      singleReceipt: true, bodyHash: image, diagnostic: { grant, index, proofHash: digest(proof), sample: 'GrabMart' } }
    const owner = imageRequestOwner(admission)
    const budget = createImageAiBudget(adapter())
    const permit = await budget.admit(admission, owner, singleReceiptModel, () => Date.now() + 20000)
    assert.equal(permit.attempt, 1)
    assert.equal(owner.requestId, diagnosticRequest(index))
    const finish = async (assessment: ValidationAssessment, outcome: 'ended' | 'unknown' = 'ended') => {
      const fresh = createImageAiBudget(adapter())
      await fresh.finish(owner, outcome === 'ended' ? 'done' : 'failed',
        { admission, latestAttempt: 1, confirmedAttempt: 1, outcome, assessment })
    }
    return { admission, owner, proof, finish }
  }
  return { access, read, admit, adapter, assertHistory, now, today: () => { offset = 0 } }
}

const checks: Record<string, unknown>[] = []
try {
  const { access, read, admit, assertHistory, now, today } = await fixture(true)
  assert.equal((await access()).state, 'unopened')
  assert.equal(await read(diagnosticPath()), undefined)
  const openings = await Promise.allSettled(Array.from({ length: 4 }, () => access(open)))
  const clocks = openings.filter(r => r.status === 'fulfilled').map(r => r.value.expiresAt)
  assert.equal(new Set(clocks).size, 1)
  assert.equal((await access(open)).expiresAt, clocks[0])
  await assert.rejects(admit(0, digest('historical-image-1')))
  await assert.rejects(admit(0, digest('archived-image-4')))
  assert.equal((await access()).used, 0)
  await assertHistory()
  const attempts = await Promise.allSettled(Array.from({ length: 8 }, () => admit(0)))
  const wins = attempts.filter(r => r.status === 'fulfilled')
  assert.equal(wins.length, 1)
  const winner = wins[0].value
  await winner.finish('diagnostic-blank')
  const pending = await access()
  assert.equal(pending.pending, 1)
  assert.equal(pending.used, 1)
  assert.equal(pending.sendableNow, 0)
  assert.match(pending.recoveryProof!, /^[a-f0-9]{64}$/)
  const disposition = review(pending.recoveryProof!, 'Missing Amount')
  const submissions = await Promise.allSettled(Array.from({ length: 6 }, () => access(disposition)))
  const accepted = submissions.filter(r => r.status === 'fulfilled')
  assert.ok(accepted.length > 0)
  assert.ok(accepted.every(r => r.value.pending === 0 && r.value.failed === 1 && r.value.used === 1))
  const after = await access(disposition)
  assert.equal(after.failed, 1)
  assert.equal(after.remaining, 4)
  assert.equal(after.passed, 0)
  assert.equal(after.state, 'ready')
  const request = await read(guardPath('req_' + winner.owner.requestId))
  assert.equal(request?.started, 1)
  assert.equal(request?.reserved, 0)
  assert.equal(request?.state, 'done')
  const counter = await read(guardPath('uid_' + digest(uid) + '_' + request?.day))
  assert.equal(counter?.spent, 1)
  assert.equal(counter?.stagingSpent, 1)
  await assert.rejects(admit(1, winner.admission.bodyHash))
  await assertHistory()
  checks.push({ operation: 'new-window', opens: openings.length, distinctClocks: new Set(clocks).size,
    contenders: attempts.length, permits: wins.length, reviewAttempts: submissions.length, reviews: after.failed,
    used: after.used, remaining: after.remaining, charged: counter?.spent, historyUnchanged: true })

  for (let index = 1; index < 4; index++) {
    const next = await admit(index)
    await next.finish('diagnostic-purchase')
    await access(review(next.proof, 'Passed'))
  }
  const exhausted = await access()
  assert.equal(exhausted.remaining, 1)
  assert.equal(exhausted.passed, 3)
  assert.equal(exhausted.todayRemaining, 0)
  assert.equal(exhausted.sendableNow, 0)
  await assert.rejects(admit(4))
  assert.equal(await read(guardPath('req_' + diagnosticRequest(4))), undefined)
  await assertHistory()
  checks.push({ operation: 'daily-limit', used: exhausted.used, remaining: exhausted.remaining,
    available: exhausted.todayRemaining, simulatedBudgetDay: budgetWindow(now()).day })

  today()
  assert.equal((await access()).state, 'ready')
  const race = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => admit(4, digest('new-day-' + i))))
  const finalists = race.filter(r => r.status === 'fulfilled')
  assert.equal(finalists.length, 1)
  const fifth = finalists[0].value
  await fifth.finish('diagnostic-purchase')
  const completed = await access(review(fifth.proof, 'Partial'))
  assert.equal(completed.state, 'complete')
  assert.equal(completed.remaining, 0)
  assert.equal(completed.passed, 3)
  assert.equal(completed.failed, 1)
  assert.equal(completed.partial, 1)
  assert.equal(completed.used, 5)
  assert.equal(completed.sendableNow, 0)
  const reopened = await access(open)
  assert.equal(reopened.expiresAt, clocks[0])
  assert.equal(reopened.state, 'complete')
  await assert.rejects(admit(5))
  const lastDay = await read(guardPath('day_' + budgetWindow(now()).day))
  assert.equal(lastDay?.stagingSpent, 1)
  await assertHistory()
  checks.push({ operation: 'final-slot', contenders: race.length, permits: finalists.length,
    used: reopened.used, remaining: reopened.remaining, historyUnchanged: true, chargesToday: lastDay?.stagingSpent })

  // Recreate the closed-out four attempts with synthetic data and isolate an ordinary request.
  const carried = await fixture(true)
  const expiry = (await carried.access(open)).expiresAt
  for (let index = 0; index < 4; index++) {
    const previous = await carried.admit(index)
    await previous.finish(index === 0 ? 'diagnostic-mismatch' : 'diagnostic-blank')
    await carried.access(review(previous.proof, index === 0 ? 'Sample Mismatch' : 'Missing Amount'))
  }
  const paths = [diagnosticPath(), ...[0, 1, 2, 3].map(i => guardPath('req_' + diagnosticRequest(i)))]
  const snapshots = () => Promise.all(paths.map(key => carried.read(key)))
  const beforeDaily = await snapshots()
  const todayBlocked = await carried.access()
  assert.equal(todayBlocked.used, 4)
  assert.equal(todayBlocked.failed, 3)
  assert.equal(todayBlocked.mismatched, 1)
  assert.equal(todayBlocked.remaining, 1)
  assert.equal(todayBlocked.sendableNow, 0)
  function ordinary() {
    const input: ImageAdmission = { uid, scope: 'staging', operation: 'receipt-ocr', bodyHash: digest('ordinary'),
      singleReceipt: true, key: carried.now() + '.' + randomUUID(), correlation: randomUUID() }
    const owner = imageRequestOwner(input)
    const budget = createImageAiBudget(carried.adapter())
    return { begin: () => budget.admit(input, owner, singleReceiptModel, () => Date.now() + 20000),
      end: () => budget.finish(owner, 'done', { latestAttempt: 1, confirmedAttempt: 1, admission: input, outcome: 'ended' }) }
  }
  await assert.rejects(ordinary().begin(), { code: 'ai-quota' })
  carried.today()
  const normal = ordinary()
  await normal.begin()
  await assert.rejects(carried.admit(4))
  await normal.end()
  await assert.rejects(normal.begin(), { code: 'request-processed' })
  assert.deepEqual(await snapshots(), beforeDaily)
  await carried.assertHistory()
  const next = await carried.access()
  assert.equal(next.sendableNow, 1)
  assert.equal(next.expiresAt, expiry)
  assert.equal(next.used, 4)
  assert.equal(next.remaining, 1)
  assert.equal(await carried.read(guardPath('req_' + diagnosticRequest(4))), undefined)
  checks.push({ operation: 'ordinary-isolation', ordinaryCharged: 1, used: next.used, remaining: next.remaining,
    previousAttemptsUnchanged: true, unchangedExpiry: true, duplicateDenied: true, finalUpload: false })

  const interrupted = await fixture()
  await interrupted.access(open)
  const uncertain = await interrupted.admit(0)
  await uncertain.finish('unverified', 'unknown')
  await interrupted.access(review(uncertain.proof, 'Passed')).catch(() => undefined)
  const blocked = await interrupted.access()
  assert.equal(blocked.state, 'halted')
  assert.equal(blocked.used, 1)
  assert.equal(blocked.sendableNow, 0)
  assert.equal(blocked.passed, 0)
  await assert.rejects(interrupted.admit(1))
  await interrupted.assertHistory()
  checks.push({ operation: 'uncertain', state: blocked.state, allowed: blocked.sendableNow, passed: blocked.passed })
  console.log(JSON.stringify({ projectId, checks, success: true, modelCalls: 0 }))
} finally {
  await deleteApp(app)
}
