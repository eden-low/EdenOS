// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { applicationLeaseMs, budgetWindow, createImageAiBudget, digest, guardPath, leaseCooldownMs, type ImagePolicy, type ImageScope } from './imageAiBudget'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'

let store: MemoryGuardStore, policy: ImagePolicy
beforeEach(() => { store = new MemoryGuardStore(); policy = testImagePolicy(); store.docs.set(guardPath('policy'), policy as unknown as Record<string, unknown>) })
function reserve(uid = 'alice', scope: ImageScope = 'production', key = `${store.now}.${randomUUID()}`) {
  return createImageAiBudget(store).reserve({ uid, scope, operation: 'receipt-ocr', key, bodyHash: digest('synthetic-image'), remainingMs: 45000 })
}
describe('persistent image AI accounting', () => {
  it('uses Kuching natural days and months across the UTC boundary', () => {
    expect(budgetWindow(Date.parse('2026-12-31T15:59:59Z'))).toEqual({ day: '2026-12-31', month: '2026-12' })
    expect(budgetWindow(Date.parse('2026-12-31T16:00:00Z'))).toEqual({ day: '2027-01-01', month: '2027-01' })
  })
  it('reserves atomically, charges each attempt once, returns only unused credits and releases the slot', async () => {
    const b = createImageAiBudget(store), r = await reserve()
    expect(store.docs.get(guardPath(`day_${r.day}`))).toMatchObject({ reserved: 2, spent: 0 })
    await b.completed(r, await b.start(r, 'primary')); await b.finish(r, 'done'); await b.finish(r, 'done')
    expect(store.docs.get(guardPath(`day_${r.day}`))).toMatchObject({ reserved: 0, spent: 1 })
    expect(store.docs.get(guardPath('leases'))).toEqual({ slots: [] })
    expect(JSON.stringify(store.docs.get(guardPath(`req_${r.requestId}`)))).not.toContain('synthetic-image')
  })
  it('accepts a late confirmed finish for the original slot and keeps the debit on its original day', async () => {
    store.now = Date.parse('2026-12-18T15:59:20Z')
    const b = createImageAiBudget(store)
    const admission = { uid: 'alice', scope: 'production', operation: 'receipt-ocr', key: `${store.now}.${randomUUID()}`,
      bodyHash: digest('synthetic'), remainingMs: 45000 } as const
    const legacy = await b.reserve(admission)
    const permit = await b.start(legacy, 'synthetic-only')
    store.now += applicationLeaseMs + 1
    await b.finish(legacy, 'failed', { latestAttempt: permit.attempt, confirmedAttempt: permit.attempt,
      outcome: 'ended', admission })
    expect(store.docs.get(guardPath(`req_${legacy.requestId}`))).toMatchObject({ state: 'failed', started: 1, inFlight: false })
    expect(store.docs.get(guardPath('leases'))?.slots).toEqual([])
    expect(store.docs.get(guardPath('day_2026-12-18'))).toMatchObject({ spent: 1, reserved: 0 })
    expect(store.docs.has(guardPath('day_2026-12-19'))).toBe(false)
    await expect(b.reserve(admission)).rejects.toMatchObject({ code: 'request-processed', requestState: 'ended' })
  })
  it('rejects absent, disabled, malformed and unauthorized policy without creating counters', async () => {
    store.docs.delete(guardPath('policy')); await expect(reserve()).rejects.toMatchObject({ code: 'budget-unavailable' })
    store.docs.set(guardPath('policy'), { ...policy, enabled: false }); await expect(reserve()).rejects.toMatchObject({ code: 'ai-disabled' })
    store.docs.set(guardPath('policy'), { ...policy, limits: {} }); await expect(reserve()).rejects.toMatchObject({ code: 'budget-unavailable' })
    store.docs.set(guardPath('policy'), policy as unknown as Record<string, unknown>); await expect(reserve('not-approved')).rejects.toMatchObject({ status: 403 })
    expect(store.docs.size).toBe(1)
  })
  it.each(['uidDaily', 'globalDaily', 'globalMonthly', 'stagingDaily', 'stagingUidDaily'] as const)('enforces %s including fallback and a final single remaining credit', async (limit) => {
    policy.limits[limit] = 1
    const scope = limit.startsWith('staging') ? 'staging' : 'production'
    const b = createImageAiBudget(store), r = await reserve('alice', scope)
    await b.completed(r, await b.start(r, 'primary'))
    await expect(b.start(r, 'fallback')).rejects.toMatchObject({ code: 'ai-quota' })
    await b.finish(r, 'done')
    await expect(reserve('alice', scope)).rejects.toMatchObject({ code: 'ai-quota' })
  })
  it('shares the UID and global budget across functions, scopes and fresh adapter instances', async () => {
    policy.limits.globalDaily = 3
    const a = createImageAiBudget(store), r = await reserve()
    await a.completed(r, await a.start(r, 'primary')); await a.completed(r, await a.start(r, 'fallback')); await a.finish(r, 'done')
    const b = createImageAiBudget(store), s = await b.reserve({ uid: 'bob', scope: 'staging', operation: 'fitness-screenshot', key: `${store.now}.${randomUUID()}`, bodyHash: 'other', remainingMs: 45000 })
    await b.completed(s, await b.start(s, 'primary')); await b.finish(s, 'done')
    await expect(reserve('charlie')).rejects.toMatchObject({ code: 'ai-quota' })
  })
  it('does not use an earlier attempt permit to complete or settle a newer attempt for the same owner', async () => {
    const b = createImageAiBudget(store), r = await reserve()
    const primary = await b.start(r, 'primary')
    await b.completed(r, primary)
    const fallback = await b.start(r, 'fallback')
    await expect(b.completed(r, primary)).rejects.toMatchObject({ code: 'budget-unavailable' })
    await expect(b.finish(r, 'done')).rejects.toMatchObject({ code: 'budget-unavailable' })
    await b.completed(r, fallback); await b.finish(r, 'done')
    expect(store.docs.get(guardPath(`day_${r.day}`))).toMatchObject({ spent: 2, reserved: 0 })
  })
  it('allows exactly one owner for a concurrent idempotent request and binds payload/UID/operation', async () => {
    const key = `${store.now}.${randomUUID()}`
    const results = await Promise.allSettled([reserve('alice', 'production', key), reserve('alice', 'production', key)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const b = createImageAiBudget(store)
    await expect(b.reserve({ uid: 'alice', scope: 'production', operation: 'receipt-ocr', key, bodyHash: 'different', remainingMs: 45000 })).rejects.toMatchObject({ code: 'request-conflict' })
    const second = await reserve('bob', 'production', key)
    expect(second.uidHash).not.toBe(digest('alice'))
    expect(store.docs.size).toBeGreaterThan(1)
  })
  it('does not re-run completed/unknown requests and rejects old keys even after retention deletion', async () => {
    const key = `${store.now}.${randomUUID()}`, b = createImageAiBudget(store), r = await reserve('alice', 'production', key)
    await b.start(r, 'primary'); await b.finish(r, 'failed')
    await expect(reserve('alice', 'production', key)).rejects.toMatchObject({ code: 'request-processed' })
    store.docs.delete(guardPath(`req_${r.requestId}`)); store.now += 36 * 86400_000
    await expect(reserve('alice', 'production', key)).rejects.toMatchObject({ code: 'request-key' })
  })
  it.each(['uid', 'global', 'staging'])('enforces %s concurrency', async (kind) => {
    await reserve('alice', kind === 'staging' ? 'staging' : 'production')
    if (kind === 'uid') await expect(reserve()).rejects.toMatchObject({ code: 'ai-busy' })
    if (kind === 'staging') await expect(reserve('bob', 'staging')).rejects.toMatchObject({ code: 'ai-busy' })
    if (kind === 'global') { await reserve('bob'); await expect(reserve('charlie')).rejects.toMatchObject({ code: 'ai-busy' }) }
  })
  it('does not reset concurrency at midnight or allow an expired owner to start', async () => {
    store.now = Date.parse('2026-12-31T15:59:59.900Z')
    const b = createImageAiBudget(store), r = await reserve()
    store.now += 200
    await expect(reserve()).rejects.toMatchObject({ code: 'ai-busy' })
    await expect(b.start(r, 'primary')).rejects.toMatchObject({ code: 'ai-timeout' })
  })
  it('does not start a new model attempt from the previous natural day or month reservation', async () => {
    store.now = Date.parse('2026-12-31T15:59:59.900Z')
    const b = createImageAiBudget(store), r = await reserve()
    store.now += 200
    await expect(b.start(r, 'primary')).rejects.toMatchObject({ code: 'ai-timeout' })
    await b.finish(r, 'failed')
    expect(store.docs.get(guardPath(`day_${r.day}`))).toMatchObject({ spent: 0, reserved: 0 })
    const next = await reserve()
    expect(next.day).toBe('2027-01-01')
    expect(next.month).toBe('2027-01')
  })
  it('rechecks authorization and emergency stop before each attempt', async () => {
    const b = createImageAiBudget(store), r = await reserve()
    policy.enabled = false
    await expect(b.start(r, 'primary')).rejects.toMatchObject({ code: 'ai-disabled' })
    await b.finish(r, 'failed')
    expect(store.docs.get(guardPath(`day_${r.day}`))).toMatchObject({ spent: 0, reserved: 0 })
  })
  it('quarantines uncertain slots and requires pause, expiry, exact ownership and confirmed stop for recovery', async () => {
    const b = createImageAiBudget(store), r = await reserve()
    await b.start(r, 'primary'); await b.finish(r, 'failed')
    await expect(b.recover(r, 'incident_123', true)).rejects.toMatchObject({ code: 'recovery-requires-pause' })
    policy.enabled = false; store.now += applicationLeaseMs
    await expect(b.recover(r, 'incident_123', true)).rejects.toMatchObject({ code: 'recovery-not-safe' })
    store.now += leaseCooldownMs
    await expect(b.recover({ ...r, owner: randomUUID() }, 'incident_123', true)).rejects.toMatchObject({ code: 'request-conflict' })
    await expect(b.recover(r, 'incident_123', false)).rejects.toMatchObject({ code: 'recovery-not-safe' })
    await b.recover(r, 'incident_123', true)
    expect(store.docs.get(guardPath(`day_${r.day}`))).toMatchObject({ spent: 1, reserved: 0 })
    expect(store.docs.get(guardPath('leases'))).toEqual({ slots: [] })
    expect(store.docs.get(guardPath(`recovery_${r.requestId}_incident_123`))).toMatchObject({ spentUnchanged: true })
  })
  it('does not refund spent credits or release a newer slot on an old completion', async () => {
    const b = createImageAiBudget(store), r = await reserve()
    const permit = await b.start(r, 'primary')
    await b.completed(r, permit); await b.finish(r, 'done')
    const newer = await reserve()
    await b.finish(r, 'failed')
    expect(store.docs.get(guardPath('leases'))?.slots).toEqual([expect.objectContaining({ requestId: newer.requestId })])
    await expect(b.completed(r, permit)).rejects.toMatchObject({ code: 'budget-unavailable' })
  })
})
