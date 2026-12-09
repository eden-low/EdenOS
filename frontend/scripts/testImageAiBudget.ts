import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { createFirestoreImageAiStore } from '../server/firestoreImageAiStore'
import { createImageAiBudget, digest, guardPath, type GuardStore, type GuardTransaction, type ImageOperation, type ImagePolicy } from '../server/imageAiBudget'
import { createImageExecution } from '../server/imageAiExecution'
import { testImagePolicy } from '../server/testSupport/imageAi'

// 这个入口只能连接显式本地 demo Emulator，不能借用真实凭据或项目。
if (!/^127\.0\.0\.1:\d{4,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')) throw Error('Local Firestore Emulator is required')
const app = initializeApp({ projectId: 'demo-edenos-rules' }, 'image-ai-isolated-tests')
const db = getFirestore(app), raw = createFirestoreImageAiStore(db)
let callbacks = 0, reads = 0, writes = 0
const store: GuardStore = { transact: (work) => raw.transact((tx) => {
  callbacks++
  const tracked: GuardTransaction = {
    get: (path) => { reads++; return tx.get(path) },
    set: (path, data) => { writes++; tx.set(path, data) },
  }
  return work(tracked)
}) }
const events: Record<string, unknown>[] = []
async function reset(policy: ImagePolicy = testImagePolicy()) {
  await db.recursiveDelete(db.collection('_imageAiGuard'))
  await db.doc(guardPath('policy')).set(policy)
  callbacks = 0; reads = 0; writes = 0
}
async function request(uid: string, operation: ImageOperation = 'receipt-ocr', key = `${Date.now()}.${randomUUID()}`) {
  const b = createImageAiBudget(store)
  const r = await b.reserve({ uid, operation, scope: 'production', key, bodyHash: digest('synthetic'), remainingMs: 45000 })
  return { b, r }
}
try {
  await reset()
  const { b, r } = await request('alice')
  let providerCalls = 0
  await createImageExecution(b, r, Date.now() + 30000).attempt('mock-only', async () => { providerCalls++; return 'synthetic' })
  await b.finish(r, 'done')
  const measuredSingle = { reads, writes, callbacks }
  assert.equal(providerCalls, 1)
  assert.equal((await db.doc(guardPath(`day_${r.day}`)).get()).data()?.spent, 1)
  await assert.rejects(request('alice', 'receipt-ocr', 'invalid-key'))
  events.push({ test: 'single-success-accounting', ...measuredSingle, providerCalls })

  await reset()
  const fallbackRequest = await request('alice')
  await fallbackRequest.b.start(fallbackRequest.r, 'mock-primary'); await fallbackRequest.b.completed(fallbackRequest.r)
  await fallbackRequest.b.start(fallbackRequest.r, 'mock-fallback'); await fallbackRequest.b.completed(fallbackRequest.r)
  await fallbackRequest.b.finish(fallbackRequest.r, 'done')
  assert.equal((await db.doc(guardPath(`day_${fallbackRequest.r.day}`)).get()).data()?.spent, 2)
  events.push({ test: 'two-attempt-accounting', reads, writes, callbacks, attempts: 2 })

  const p = testImagePolicy(); p.limits.globalDaily = 8
  p.scopes.production.allowedUids = Array.from({ length: 24 }, (_, i) => `synthetic-${i}`)
  await reset(p)
  providerCalls = 0
  let running = 0, maximumRunning = 0
  const results = await Promise.allSettled(p.scopes.production.allowedUids.map(async (uid, i) => {
    const { b: adapter, r: handle } = await request(uid, (['receipt-ocr', 'fitness-screenshot', 'batch-transactions-screenshot'] as const)[i % 3])
    await createImageExecution(adapter, handle, Date.now() + 30000).attempt('mock-only', async () => {
      providerCalls++; running++; maximumRunning = Math.max(maximumRunning, running)
      await new Promise((resolve) => setTimeout(resolve, 10)); running--; return 'synthetic'
    })
    await adapter.finish(handle, 'done')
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
    await adapter.start(handle, 'mock-only'); await adapter.completed(handle); await adapter.finish(handle, 'done')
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
    await createImageExecution(adapter, handle, Date.now() + 30000).attempt('mock-only', async () => {
      if (++arrivals === 2) release()
      await barrier
      return 'synthetic'
    })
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
  const lease = (await db.doc(guardPath('leases')).get()).data()!
  lease.slots[0].until = Date.now() - 1000
  await db.doc(guardPath('leases')).set(lease)
  await assert.rejects(owned.b.recover(owned.r, 'isolated_incident', false))
  await owned.b.recover(owned.r, 'isolated_incident', true)
  assert.equal((await db.doc(guardPath(`day_${owned.r.day}`)).get()).data()?.spent, 1)
  assert.deepEqual((await db.doc(guardPath('leases')).get()).data()?.slots, [])
  events.push({ test: 'concurrent-idempotency-quarantine-recovery', owners: owners.length, spentAfterRecovery: 1 })

  // Emulator 中才注入提交后失去响应，验证不把不确定提交转换为模型调用。
  await reset()
  const flaky: GuardStore = { async transact(work) { const value = await raw.transact(work); void value; throw Error('synthetic lost commit acknowledgement') } }
  let dispatched = 0
  await assert.rejects((async () => {
    const g = createImageAiBudget(flaky)
    const handle = await g.reserve({ uid: 'alice', scope: 'production', operation: 'receipt-ocr',
      key: `${Date.now()}.${randomUUID()}`, bodyHash: 'synthetic', remainingMs: 45000 })
    await createImageExecution(g, handle, Date.now() + 30000).attempt('mock-only', async () => { dispatched++; return 'synthetic' })
  })())
  assert.equal(dispatched, 0)
  events.push({ test: 'lost-commit-acknowledgement', providerCalls: dispatched })

  await reset()
  const startedRequest = await request('alice')
  const uncertainStart = { ...startedRequest.b, start: async (...args: Parameters<typeof startedRequest.b.start>) => {
    await startedRequest.b.start(...args)
    throw Error('synthetic lost start acknowledgement')
  } }
  await assert.rejects(createImageExecution(uncertainStart, startedRequest.r, Date.now() + 30000).attempt('mock-only', async () => {
    dispatched++; return 'synthetic'
  }))
  await startedRequest.b.finish(startedRequest.r, 'failed')
  assert.equal(dispatched, 0)
  assert.equal((await db.doc(guardPath(`req_${startedRequest.r.requestId}`)).get()).data()?.state, 'unknown')
  assert.equal((await db.doc(guardPath(`day_${startedRequest.r.day}`)).get()).data()?.spent, 1)
  events.push({ test: 'lost-start-acknowledgement', providerCalls: dispatched, spent: 1, state: 'unknown' })
  process.stdout.write(JSON.stringify({ success: true, project: 'demo-edenos-rules', events }) + '\n')
} finally { await db.terminate(); await deleteApp(app) }
