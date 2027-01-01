// @vitest-environment node
import { randomUUID } from 'node:crypto'
import type { Firestore } from 'firebase-admin/firestore'
import { expect, it } from 'vitest'
import { createFirestoreImageAiStore } from './firestoreImageAiStore'
import { checkImageAccess, createImageAiBudget, digest, guardPath, imageRequestOwner,
  type GuardStore, type ImageAdmission } from './imageAiBudget'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'

function fixture() {
  const db = new MemoryGuardStore()
  const policy = testImagePolicy()
  policy.scopes.staging.allowedUids = ['alice']
  db.docs.set(guardPath('policy'), { ...policy })
  const calls: { readOnly: boolean; batches: string[][] }[] = []
  const store: GuardStore = { transact: (work, options) => db.transact(tx => {
    const batches: string[][] = []
    calls.push({ readOnly: options?.readOnly === true, batches })
    return work({
      get: path => { batches.push([path]); return tx.get(path) },
      getAll: paths => { batches.push(paths); return tx.getAll(paths) },
      set: (path, data) => { expect(options?.readOnly).not.toBe(true); tx.set(path, data) },
    })
  }) }
  const input: ImageAdmission = { scope: 'staging', uid: 'alice', key: db.now + '.' + randomUUID(),
    bodyHash: digest('synthetic'), operation: 'receipt-ocr', receiptTrial: true }
  const owner = imageRequestOwner(input)
  const budget = createImageAiBudget(store)
  const start = () => budget.admit(input, owner, 'gemini-3.5-flash-lite', () => Date.now() + 20000)
  return { db, store, calls, policy, budget, input, owner, start, request: guardPath('req_' + owner.requestId) }
}

it('reads four counters/lease records together after policy and dedup on a single receipt', async () => {
  const { budget, input, calls, db } = fixture()
  const single = { ...input, singleReceipt: true as const, receiptTrial: undefined }
  const owner = imageRequestOwner(single)
  const send = () => budget.admit(single, owner, 'gemini-3.5-flash-lite', () => Date.now() + 20000)
  await send()
  const req = guardPath('req_' + owner.requestId)
  expect(calls[0].batches).toEqual([[guardPath('policy'), req],
    [expect.stringContaining('/day_'), expect.stringContaining('/month_'), guardPath('leases'), expect.stringContaining('/uid_')]])
  await budget.finish(owner, 'done', { latestAttempt: 1, confirmedAttempt: 1, outcome: 'ended', admission: single })
  await expect(send()).rejects.toMatchObject({ code: 'request-processed' })
  expect(db.docs.get(req)).toMatchObject({ started: 1, reserved: 0, inFlight: false, state: 'done' })
  expect(calls.at(-1)?.batches).toEqual([[guardPath('policy'), req]])
})

it('only requests a current read-only SDK snapshot for eligibility, retaining write transaction retries', async () => {
  const calls: unknown[] = []
  const store = createFirestoreImageAiStore({
    runTransaction: async (_work: unknown, options: unknown) => { calls.push(options); throw Error('simulated outage') },
  } as unknown as Firestore)
  const unavailable = { code: 'budget-unavailable' }
  await expect(checkImageAccess(store, 'staging', 'alice')).rejects.toMatchObject(unavailable)
  const { input, owner } = fixture()
  const budget = createImageAiBudget(store)
  await expect(budget.admit(input, owner, 'gemini-3.5-flash-lite', () => Date.now() + 20000))
    .rejects.toMatchObject(unavailable)
  await expect(budget.finish(owner, 'failed', { latestAttempt: 1, confirmedAttempt: 1, outcome: 'unknown', admission: input }))
    .rejects.toMatchObject(unavailable)
  expect(calls).toEqual([{ readOnly: true }, { maxAttempts: 3 }, { maxAttempts: 3 }])
})

it('uses a read-only eligibility snapshot without reading the trial before authorization or reusing the result', async () => {
  const { store, calls, policy, start, db, request } = fixture()
  await expect(checkImageAccess(store, 'staging', 'bob')).rejects.toMatchObject({ code: 'ai-forbidden' })
  await checkImageAccess(store, 'staging', 'alice')
  expect(calls).toEqual([
    { readOnly: true, batches: [[guardPath('policy')]] },
    { readOnly: true, batches: [[guardPath('policy')], [request]] },
  ])
  db.docs.set(guardPath('policy'), { ...policy, enabled: false })
  await expect(start()).rejects.toMatchObject({ code: 'ai-disabled' })
  expect(calls.at(-1)?.readOnly).toBe(false)
  expect(db.writes).toBe(0)
})

it.each(['ended', 'unknown'] as const)('batches confirmed receipt settlement without weakening %s accounting', async outcome => {
  const { db, start, input, budget, owner, request, calls } = fixture()
  await start()
  await budget.finish(owner, outcome === 'ended' ? 'done' : 'failed',
    { latestAttempt: 1, confirmedAttempt: 1, outcome, admission: input })
  expect(calls.at(-1)).toEqual({ readOnly: false, batches: [[request, guardPath('leases')]] })
  const unknown = outcome === 'unknown'
  expect(db.docs.get(request)).toMatchObject({ started: 1, reserved: 0, inFlight: unknown, state: unknown ? 'unknown' : 'done' })
  expect(db.docs.get(guardPath('leases'))?.slots).toEqual(unknown
    ? [expect.objectContaining({ inFlight: true, quarantined: true })] : [])
  for (const [path, data] of db.docs) {
    if (/\/(day|month|uid)_/.test(path)) expect(data).toMatchObject({ spent: 1, reserved: 0, stagingSpent: 1 })
  }
  await expect(start()).rejects.toMatchObject({ code: 'request-processed' })
})

it('keeps unacknowledged admission fenced without reading or writing global leases', async () => {
  const { budget, owner, request, calls, input, db, start } = fixture()
  await budget.finish(owner, 'failed', { latestAttempt: 1, confirmedAttempt: 0, outcome: 'unsent', admission: input })
  expect(calls).toEqual([{ readOnly: false, batches: [[request]] }])
  expect(db.docs.get(request)).toMatchObject({ started: 0, terminalOutcome: 'not-sent', inFlight: false })
  expect(db.writes).toBe(1)
  await expect(start()).rejects.toMatchObject({ code: 'request-processed' })
})

it('fails closed if the batched lease does not belong to the confirmed owner', async () => {
  const { budget, owner, request, input, start, db } = fixture()
  await start()
  const slots = db.docs.get(guardPath('leases'))!.slots as { owner: string }[]
  slots[0].owner = randomUUID()
  const writes = db.writes
  await expect(budget.finish(owner, 'done', { latestAttempt: 1, confirmedAttempt: 1, outcome: 'ended', admission: input }))
    .rejects.toMatchObject({ code: 'budget-unavailable' })
  expect(db.writes).toBe(writes)
  expect(db.docs.get(request)).toMatchObject({ state: 'active', inFlight: true })
})
