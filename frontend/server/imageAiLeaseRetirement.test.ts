// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applicationLeaseMs, createImageAiBudget, guardPath, ImageAiError, leaseCooldownMs,
  type ImageScope, type Reservation } from './imageAiBudget'
import { createImageExecution } from './imageAiExecution'
import { createImageRequestTime } from './imageAiTiming'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'

let store: MemoryGuardStore
beforeEach(() => { store = new MemoryGuardStore(); store.docs.set(guardPath('policy'), testImagePolicy() as unknown as Record<string, unknown>) })
afterEach(() => vi.restoreAllMocks())
const budget = () => createImageAiBudget(store)
const key = () => `${store.now}.${randomUUID()}`
function reserve(uid = 'alice', scope: ImageScope = 'production', id = key()) {
  return budget().reserve({ uid, scope, operation: 'receipt-ocr', key: id, bodyHash: 'synthetic', remainingMs: 45000 })
}
const request = (r: Reservation) => store.docs.get(guardPath(`req_${r.requestId}`))!
const day = (r: Reservation) => store.docs.get(guardPath(`day_${r.day}`))!
const audits = () => [...store.docs.keys()].filter((p) => p.startsWith(guardPath('retirement_')))
function cool(r: Reservation) { store.now = Number(request(r).leaseUntil) + leaseCooldownMs }
async function unknown(uid = 'alice', scope: ImageScope = 'production', finish = true) {
  const r = await reserve(uid, scope)
  await budget().start(r, 'mock')
  if (finish) await budget().finish(r, 'failed')
  return r
}

describe('atomic execution lease retirement without cost refund', () => {
  it.each([false, true])('keeps v2 closed with verified=%s without migrating its document', async (verified) => {
    const { scopes, limits } = testImagePolicy()
    const legacy = { version: 2, enabled: true, execution: { maximumMs: 60000, verified }, scopes, limits }
    store.docs.set(guardPath('policy'), legacy)
    await expect(reserve()).rejects.toMatchObject({ code: 'ai-disabled' })
    expect(store.docs.get(guardPath('policy'))).toEqual(legacy)
    store.docs.set(guardPath('policy'), { ...legacy, version: 1 })
    await expect(reserve()).rejects.toMatchObject({ code: 'budget-unavailable' })
    expect(store.docs.size).toBe(1)
  })
  it.each([{ durationMs: 89999 }, { durationMs: '90000' }, { cooldownMs: 299999 }])('rejects a changed v3 lease configuration %j', async (override) => {
    const p = testImagePolicy()
    store.docs.set(guardPath('policy'), { ...p, applicationLease: { ...p.applicationLease, ...override } })
    await expect(reserve()).rejects.toMatchObject({ code: 'budget-unavailable' })
  })
  it('waits five full minutes after application lease expiry, then admits a new request and preserves the unknown charge', async () => {
    const initial = store.now, originalKey = key(), old = await reserve('alice', 'production', originalKey)
    expect(request(old).leaseUntil).toBe(initial + applicationLeaseMs)
    await budget().start(old, 'mock'); await budget().finish(old, 'failed')
    store.now = Number(request(old).leaseUntil) + leaseCooldownMs - 1
    await expect(reserve()).rejects.toMatchObject({ code: 'ai-busy' })
    store.now++
    const newer = await reserve()
    expect(newer.owner).not.toBe(old.owner)
    expect(request(old)).toMatchObject({ state: 'unknown', inFlight: true, reserved: 0, started: 1, leaseRetiredAt: store.now })
    expect(request(old).retainUntilMs).toBeUndefined()
    expect(day(old)).toMatchObject({ spent: 1, reserved: 2 })
    expect(audits()).toHaveLength(1)
    expect(store.docs.get(audits()[0])).toMatchObject({ providerOutcome: 'unknown', spentUnchanged: true, reclaimedReserved: 0 })
    await expect(reserve('alice', 'production', originalKey)).rejects.toMatchObject({ code: 'request-processed' })
    await budget().completed(newer, await budget().start(newer, 'new-mock')); await budget().finish(newer, 'done')
    expect(day(old)).toMatchObject({ spent: 2, reserved: 0 })
  })
  it('retires two unknown slots including a crashed worker, and only returns unstarted reserves', async () => {
    const a = await unknown('alice'), b = await unknown('bob', 'production', false)
    cool(b)
    const pair = await Promise.all([reserve('alice'), reserve('bob')])
    expect(pair).toHaveLength(2); expect(audits()).toHaveLength(2)
    expect(request(a).state).toBe('unknown'); expect(request(b)).toMatchObject({ state: 'unknown', reserved: 0, started: 1 })
    expect(day(a)).toMatchObject({ spent: 2, reserved: 4 })
    await expect(reserve('charlie')).rejects.toMatchObject({ code: 'ai-busy' })
  })
  it('reclaims a crashed reservation which never started, even when its UID reserved all remaining quota', async () => {
    const p = testImagePolicy(); p.limits.uidDaily = 2
    store.docs.set(guardPath('policy'), p as unknown as Record<string, unknown>)
    const old = await reserve(); cool(old)
    await reserve()
    expect(request(old)).toMatchObject({ state: 'failed', started: 0, reserved: 0 })
    expect(day(old)).toMatchObject({ spent: 0, reserved: 2 })
    expect(store.docs.get(audits()[0])).toMatchObject({ providerOutcome: 'not-in-flight', reclaimedReserved: 2 })
  })
  it('releases a legacy unstarted reservation at its deadline across Kuching midnight', async () => {
    store.now = Date.parse('2026-12-31T15:59:40Z')
    const old = await reserve('alice', 'staging')
    expect(request(old).preflightUntil).toBeUndefined()
    store.now = Number(request(old).deadline) - 1
    await expect(reserve('alice', 'staging')).rejects.toMatchObject({ code: 'ai-busy' })
    store.now++
    const replacement = await reserve('alice', 'staging')
    expect(replacement.day).not.toBe(old.day)
    expect(replacement.month).not.toBe(old.month)
    const beforeLease = structuredClone(store.docs.get(guardPath('leases')))
    await expect(budget().start(old, 'old')).rejects.toMatchObject({ code: 'request-conflict' })
    await budget().finish(old, 'failed')
    expect(store.docs.get(guardPath('leases'))).toEqual(beforeLease)
    expect(day(old)).toMatchObject({ spent: 0, reserved: 0, stagingSpent: 0, stagingReserved: 0 })
    expect(day(replacement)).toMatchObject({ spent: 0, reserved: 2, stagingSpent: 0, stagingReserved: 2 })
    expect(store.docs.get(guardPath(`month_${old.month}`))?.reserved).toBe(0)
    expect(store.docs.get(guardPath(`uid_${old.uidHash}_${old.day}`))?.reserved).toBe(0)
    expect(store.docs.get(audits()[0])).toMatchObject({ cooldownMs: 0, reclaimedReserved: 2, spentUnchanged: true })
  })
  it('expires a completed attempt with a lost finish without refunding the charged attempt', async () => {
    const old = await reserve()
    const permit = await budget().start(old, 'known-result')
    await budget().completed(old, permit)
    store.now = Number(request(old).deadline)
    const replacement = await reserve()
    expect(request(old)).toMatchObject({ state: 'failed', started: 1, reserved: 0 })
    expect(day(old)).toMatchObject({ spent: 1, reserved: 2 })
    const beforeLease = structuredClone(store.docs.get(guardPath('leases')))
    await expect(budget().completed(old, permit)).rejects.toMatchObject({ code: 'budget-unavailable' })
    await expect(budget().finish(old, 'done')).rejects.toMatchObject({ code: 'budget-unavailable' })
    expect(store.docs.get(guardPath('leases'))).toEqual(beforeLease)
    expect(request(replacement)).toMatchObject({ state: 'active', started: 0, reserved: 2 })
  })
  it('fences every late old worker path without modifying its replacement lease', async () => {
    const old = await reserve(), permit = await budget().start(old, 'crashed')
    store.now = Number(request(old).leaseUntil)
    await expect(budget().completed(old, permit)).rejects.toMatchObject({ code: 'budget-unavailable' })
    await budget().finish(old, 'failed')
    expect(request(old)).toMatchObject({ state: 'active', inFlight: true, started: 1 })
    cool(old); const newer = await reserve()
    const beforeLease = structuredClone(store.docs.get(guardPath('leases'))), beforeNew = structuredClone(request(newer))
    await expect(budget().start(old, 'late')).rejects.toMatchObject({ code: 'request-conflict' })
    await expect(budget().completed(old, permit)).rejects.toMatchObject({ code: 'budget-unavailable' })
    await expect(budget().finish(old, 'done')).rejects.toMatchObject({ code: 'budget-unavailable' })
    expect(store.docs.get(guardPath('leases'))).toEqual(beforeLease); expect(request(newer)).toEqual(beforeNew)
    expect(day(old)).toMatchObject({ spent: 1, reserved: 2 })
  })
  it('honors an existing longer lease and its full cooldown without rewriting it', async () => {
    const old = await unknown()
    const until = store.now + 150000
    request(old).leaseUntil = until
    const [slot] = store.docs.get(guardPath('leases'))!.slots as { until: number }[]
    slot.until = until
    store.now += applicationLeaseMs + leaseCooldownMs
    await expect(reserve()).rejects.toMatchObject({ code: 'ai-busy' })
    expect(request(old).leaseUntil).toBe(until)
    cool(old); await reserve()
    expect(store.docs.get(audits()[0])).toMatchObject({ leaseUntil: until, providerOutcome: 'unknown', spentUnchanged: true })
  })
  it('only retires once when fresh instances contend for the same old UID lease', async () => {
    const old = await unknown(); cool(old)
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => reserve()))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(audits()).toHaveLength(1)
    expect(day(old)).toMatchObject({ spent: 1, reserved: 2 })
  })
  it.each(['2026-12-09T15:59:00Z', '2026-12-31T15:59:00Z'])('settles only unused old-window reservations across %s', async (instant) => {
    store.now = Date.parse(instant)
    const old = await unknown('alice', 'production', false); cool(old)
    const newer = await reserve()
    expect(newer.day).not.toBe(old.day)
    expect(day(old)).toMatchObject({ spent: 1, reserved: 0 })
    expect(day(newer)).toMatchObject({ spent: 0, reserved: 2 })
    expect(store.docs.get(guardPath(`uid_${old.uidHash}_${old.day}`))).toMatchObject({ spent: 1, reserved: 0 })
    if (newer.month !== old.month) expect(store.docs.get(guardPath(`month_${old.month}`))).toMatchObject({ spent: 1, reserved: 0 })
  })
  it.each(['uidDaily', 'globalDaily', 'globalMonthly', 'stagingDaily', 'stagingUidDaily'] as const)('does not bypass %s after retirement time', async (limit) => {
    const p = testImagePolicy(); p.limits[limit] = 1
    store.docs.set(guardPath('policy'), p as unknown as Record<string, unknown>)
    const scope = limit.startsWith('staging') ? 'staging' : 'production'
    const old = await unknown('alice', scope); cool(old)
    await expect(reserve('alice', scope)).rejects.toMatchObject({ code: 'ai-quota' })
    expect(day(old)).toMatchObject({ spent: 1, reserved: 0 })
  })
  it('still enforces staging and UID lease concurrency after retirement', async () => {
    const old = await unknown('alice', 'staging'); cool(old)
    await reserve('alice', 'staging')
    await expect(reserve('bob', 'staging')).rejects.toMatchObject({ code: 'ai-busy' })
    await expect(reserve('alice', 'production')).rejects.toMatchObject({ code: 'ai-busy' })
  })
  it('fails closed on storage failure and inconsistent stale ownership', async () => {
    const old = await unknown(); cool(old)
    const writes = store.writes
    const broken = createImageAiBudget({ transact: async () => { throw new ImageAiError('budget-unavailable') } })
    await expect(broken.reserve({ uid: 'alice', scope: 'production', operation: 'receipt-ocr', key: key(), bodyHash: 'synthetic', remainingMs: 45000 })).rejects.toMatchObject({ code: 'budget-unavailable' })
    const doc = request(old); doc.owner = randomUUID()
    await expect(reserve()).rejects.toMatchObject({ code: 'budget-unavailable' })
    expect(store.writes).toBe(writes); expect(audits()).toHaveLength(0)
  })
  it('will not retire or admit while emergency stop is active', async () => {
    const old = await unknown(); cool(old)
    store.docs.get(guardPath('policy'))!.enabled = false
    await expect(reserve()).rejects.toMatchObject({ code: 'ai-disabled' })
    expect(audits()).toHaveLength(0)
    expect(day(old).spent).toBe(1)
  })
  it('does not dispatch if an atomic retirement/admission commits but its acknowledgement is lost', async () => {
    const old = await unknown(); cool(old)
    vi.spyOn(Date, 'now').mockImplementation(() => store.now)
    const uncertain = createImageAiBudget({ async transact(work) { await store.transact(work); throw new ImageAiError('budget-unavailable') } })
    let calls = 0
    await expect((async () => {
      const execution = createImageExecution(uncertain, { uid: 'alice', scope: 'production', operation: 'receipt-ocr',
        key: key(), bodyHash: 'synthetic' }, createImageRequestTime(() => 30000)!)
      await execution.attempt('mock', async () => { calls++; return 'synthetic' })
    })()).rejects.toMatchObject({ code: 'budget-unavailable' })
    expect(calls).toBe(0); expect(audits()).toHaveLength(1)
    expect(day(old)).toMatchObject({ spent: 2, reserved: 0 })
    expect(request(old).state).toBe('unknown')
  })
  it.each([400, 404, 408, 500, 502, 503, 504, 520])('keeps an unproven HTTP %s charged and unknown without another attempt', async (status) => {
    const execution = createImageExecution(budget(), { uid: 'alice', scope: 'production', operation: 'receipt-ocr',
      key: key(), bodyHash: 'synthetic' }, createImageRequestTime(() => 30000)!)
    const transport = vi.fn(async () => { throw { status } })
    vi.stubGlobal('fetch', transport)
    try {
      await expect(execution.attempt('mock', options => options.fetch('https://transport.invalid/')))
        .rejects.toMatchObject({ code: 'provider-unknown' })
      await execution.finish('failed')
      expect(transport).toHaveBeenCalledOnce()
      const docs = [...store.docs.entries()]
      expect(docs.find(([path]) => path.startsWith(guardPath('day_')))?.[1]).toMatchObject({ spent: 1, reserved: 0 })
      expect(docs.find(([path]) => path.startsWith(guardPath('req_')))?.[1]).toMatchObject({ state: 'unknown', inFlight: true })
    } finally { vi.unstubAllGlobals() }
  })
})
