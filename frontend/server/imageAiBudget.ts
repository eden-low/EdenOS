import { createHash, randomUUID } from 'node:crypto'

export type ImageOperation = 'receipt-ocr' | 'fitness-screenshot' | 'batch-transactions-screenshot'
export type ImageScope = 'production' | 'staging'
export type GuardData = Record<string, unknown>
export interface GuardSnapshot { data: GuardData | undefined; time: number }
export interface GuardTransaction {
  get(path: string): Promise<GuardSnapshot>
  set(path: string, data: GuardData): void
}
export interface GuardStore { transact<T>(work: (tx: GuardTransaction) => Promise<T>): Promise<T> }
export class ImageAiError extends Error {
  constructor(readonly code: string, readonly status = 503, readonly retryAfter = 60) { super(code) }
}
export const guardPath = (id: string) => `_imageAiGuard/${id}`
export const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
const retentionMs = 35 * 86400_000
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kuching', year: 'numeric', month: '2-digit', day: '2-digit',
})
export function budgetWindow(now: number) {
  const parts = Object.fromEntries(dateFormat.formatToParts(now).map(({ type, value }) => [type, value]))
  const day = `${parts.year}-${parts.month}-${parts.day}`
  return { day, month: day.slice(0, 7) }
}
function fail(): never { throw new ImageAiError('budget-unavailable') }
function integer(value: unknown, maximum = 1_000_000): number {
  if (!Number.isSafeInteger(value) || typeof value !== 'number' || value < 0 || value > maximum) fail()
  return value
}
function object(value: unknown): GuardData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail()
  return value as GuardData
}
export interface ImagePolicy {
  version: 1; enabled: boolean
  scopes: Record<ImageScope, { enabled: boolean; allowedUids: string[] }>
  limits: { uidDaily: number; globalDaily: number; globalMonthly: number; stagingDaily: number;
    stagingUidDaily: number; uidConcurrent: number; globalConcurrent: number; stagingConcurrent: number }
}
export function readImagePolicy(data: unknown): ImagePolicy {
  const p = object(data)
  if (p.version !== 1 || typeof p.enabled !== 'boolean') fail()
  const limits = object(p.limits)
  for (const key of ['uidDaily', 'globalDaily', 'globalMonthly', 'stagingDaily', 'stagingUidDaily',
    'uidConcurrent', 'globalConcurrent', 'stagingConcurrent']) {
    if (integer(limits[key], key.endsWith('Concurrent') ? 20 : 1_000_000) < 1) fail()
  }
  const scopes = object(p.scopes)
  for (const scope of ['production', 'staging']) {
    const s = object(scopes[scope])
    if (typeof s.enabled !== 'boolean' || !Array.isArray(s.allowedUids) || s.allowedUids.length > 100 ||
      !s.allowedUids.every((uid) => typeof uid === 'string' && uid.length > 0 && uid.length <= 128)) fail()
  }
  return data as ImagePolicy
}
function authorize(policy: ImagePolicy, scope: ImageScope, uidHash: string) {
  if (!policy.enabled || !policy.scopes[scope].enabled) throw new ImageAiError('ai-disabled')
  if (!policy.scopes[scope].allowedUids.some((uid) => digest(uid) === uidHash)) throw new ImageAiError('ai-forbidden', 403)
}
interface Counter { spent: number; reserved: number; stagingSpent: number; stagingReserved: number; retainUntilMs: number }
function counter(data: GuardData | undefined, now: number, days: number): Counter {
  if (!data) return { spent: 0, reserved: 0, stagingSpent: 0, stagingReserved: 0, retainUntilMs: now + days * 86400_000 }
  for (const key of ['spent', 'reserved', 'stagingSpent', 'stagingReserved']) integer(data[key], Number.MAX_SAFE_INTEGER)
  if (typeof data.retainUntilMs !== 'number' || !Number.isFinite(data.retainUntilMs)) fail()
  return data as unknown as Counter
}
interface Slot { requestId: string; owner: string; uidHash: string; scope: ImageScope; until: number; inFlight: boolean; quarantined: boolean }
function slots(data: GuardData | undefined): Slot[] {
  if (!data) return []
  if (!Array.isArray(data.slots) || data.slots.length > 20) fail()
  for (const raw of data.slots) {
    const s = object(raw)
    if (!['requestId', 'owner', 'uidHash'].every((key) => typeof s[key] === 'string') ||
      !['production', 'staging'].includes(String(s.scope)) || typeof s.until !== 'number' ||
      !Number.isFinite(s.until) || typeof s.inFlight !== 'boolean' || typeof s.quarantined !== 'boolean') fail()
  }
  return data.slots as Slot[]
}
export interface Reservation {
  requestId: string; owner: string; uidHash: string; operation: ImageOperation; scope: ImageScope
  day: string; month: string
}
interface Ledger extends Reservation {
  correlation: string
  bodyHash: string; state: 'active' | 'done' | 'failed' | 'unknown' | 'recovered'
  started: number; reserved: number; inFlight: boolean; deadline: number; retainUntilMs?: number
}
function ledger(data: GuardData | undefined): Ledger {
  if (!data) fail()
  if (!['requestId', 'owner', 'uidHash', 'operation', 'scope', 'bodyHash'].every((key) => typeof data[key] === 'string') ||
    !/^\d{4}-\d{2}-\d{2}$/.test(String(data.day)) || !/^\d{4}-\d{2}$/.test(String(data.month)) ||
    !['active', 'done', 'failed', 'unknown', 'recovered'].includes(String(data.state)) ||
    typeof data.inFlight !== 'boolean' || typeof data.deadline !== 'number' || !Number.isFinite(data.deadline)) fail()
  integer(data.started, 2); integer(data.reserved, 2)
  if (Number(data.started) + Number(data.reserved) > 2) fail()
  return data as unknown as Ledger
}
const asData = (value: object) => value as GuardData
const keys = (r: Reservation) => [guardPath(`day_${r.day}`), guardPath(`month_${r.month}`), guardPath(`uid_${r.uidHash}_${r.day}`)]
async function counters(tx: GuardTransaction, r: Reservation, now: number, uidSnapshot?: GuardSnapshot) {
  const paths = keys(r)
  const docs = await Promise.all(paths.map((path, i) => i === 2 && uidSnapshot ? uidSnapshot : tx.get(path)))
  return { paths, values: docs.map((doc, i) => counter(doc.data, now, i === 1 ? 90 : 35)) }
}
function remaining(p: ImagePolicy, values: Counter[], scope: ImageScope) {
  const [day, month, uid] = values, l = p.limits
  return Math.min(l.globalDaily - day.spent - day.reserved, l.globalMonthly - month.spent - month.reserved,
    l.uidDaily - uid.spent - uid.reserved, ...(scope === 'staging'
      ? [l.stagingDaily - day.stagingSpent - day.stagingReserved, l.stagingUidDaily - uid.stagingSpent - uid.stagingReserved] : []))
}
function adjust(values: Counter[], scope: ImageScope, reserved: number, spent = 0) {
  for (const c of values) {
    c.reserved += reserved; c.spent += spent
    if (scope === 'staging') { c.stagingReserved += reserved; c.stagingSpent += spent }
    if (c.reserved < 0 || c.stagingReserved < 0) fail()
  }
}
function saveCounters(tx: GuardTransaction, paths: string[], values: Counter[]) {
  paths.forEach((path, i) => tx.set(path, asData(values[i])))
}
function owned(r: Ledger, handle: Reservation) {
  if (r.owner !== handle.owner || r.uidHash !== handle.uidHash || r.requestId !== handle.requestId ||
    r.scope !== handle.scope || r.operation !== handle.operation) throw new ImageAiError('request-conflict', 409)
}

export function createImageAiBudget(store: GuardStore) {
  return {
    async reserve(input: { uid: string; scope: ImageScope; operation: ImageOperation; key: string; bodyHash: string; remainingMs: number; correlation?: string }): Promise<Reservation> {
      const match = input.key.match(/^(\d{13})\.([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i)
      if (!match) throw new ImageAiError('request-key', 400)
      const uidHash = digest(input.uid), requestId = digest(`${input.uid}\0${input.operation}\0${input.key}`)
      // 同一请求的 owner 在事务重试间不变；没有任何 provider 副作用进入事务。
      const owner = randomUUID()
      return store.transact(async (tx) => {
        const policyDoc = await tx.get(guardPath('policy')), now = policyDoc.time
        const policy = readImagePolicy(policyDoc.data)
        authorize(policy, input.scope, uidHash)
        const prior = await tx.get(guardPath(`req_${requestId}`))
        if (prior.data) {
          const r = ledger(prior.data)
          if (r.bodyHash !== input.bodyHash) throw new ImageAiError('request-conflict', 409)
          throw new ImageAiError(r.state === 'active' ? 'request-in-progress' : 'request-processed', 409)
        }
        if (Number(match[1]) < now - 86400_000 || Number(match[1]) > now + 300_000) throw new ImageAiError('request-key', 400)
        if (!Number.isFinite(input.remainingMs) || input.remainingMs <= 0 || input.remainingMs > 45000) throw new ImageAiError('ai-timeout', 504)
        const r: Ledger = { requestId, owner, uidHash, operation: input.operation, scope: input.scope,
          ...budgetWindow(now), correlation: input.correlation ?? randomUUID(), bodyHash: input.bodyHash, state: 'active', started: 0, reserved: 0,
          inFlight: false, deadline: now + input.remainingMs }
        const uidDoc = await tx.get(guardPath(`uid_${uidHash}_${r.day}`)), uid = counter(uidDoc.data, now, 35)
        if (uid.spent + uid.reserved >= policy.limits.uidDaily || (r.scope === 'staging' && uid.stagingSpent + uid.stagingReserved >= policy.limits.stagingUidDaily)) throw new ImageAiError('ai-quota', 429)
        const { paths, values } = await counters(tx, r, now, uidDoc)
        const available = remaining(policy, values, input.scope)
        if (available < 1) throw new ImageAiError('ai-quota', 429)
        const active = slots((await tx.get(guardPath('leases'))).data)
        if (active.length >= policy.limits.globalConcurrent || active.filter((s) => s.uidHash === uidHash).length >= policy.limits.uidConcurrent ||
          (input.scope === 'staging' && active.filter((s) => s.scope === 'staging').length >= policy.limits.stagingConcurrent)) {
          throw new ImageAiError('ai-busy', 429, 30)
        }
        r.reserved = Math.min(2, available)
        adjust(values, r.scope, r.reserved)
        saveCounters(tx, paths, values)
        tx.set(guardPath(`req_${requestId}`), asData(r))
        tx.set(guardPath('leases'), { slots: [...active, { requestId, owner, uidHash, scope: r.scope,
          until: r.deadline + 45000, inFlight: false, quarantined: false }] })
        return { requestId, owner, uidHash, operation: r.operation, scope: r.scope, day: r.day, month: r.month }
      })
    },
    async start(handle: Reservation, model: string) {
      await store.transact(async (tx) => {
        const pdoc = await tx.get(guardPath('policy')), now = pdoc.time, p = readImagePolicy(pdoc.data)
        const r = ledger((await tx.get(guardPath(`req_${handle.requestId}`))).data)
        owned(r, handle); authorize(p, r.scope, r.uidHash)
        const { paths, values } = await counters(tx, r, now)
        const active = slots((await tx.get(guardPath('leases'))).data)
        const slot = active.find((s) => s.requestId === r.requestId && s.owner === r.owner)
        if (r.state !== 'active' || r.inFlight || !slot || slot.inFlight || slot.quarantined) throw new ImageAiError('request-conflict', 409)
        // 跨自然日后不再从旧窗口发起新尝试，避免午夜或月初借用前一日额度。
        if (now >= r.deadline || budgetWindow(now).day !== r.day) throw new ImageAiError('ai-timeout', 504)
        if (active.length > p.limits.globalConcurrent || active.filter((s) => s.uidHash === r.uidHash).length > p.limits.uidConcurrent ||
          (r.scope === 'staging' && active.filter((s) => s.scope === 'staging').length > p.limits.stagingConcurrent)) throw new ImageAiError('ai-busy', 429)
        if (r.reserved < 1 || remaining(p, values, r.scope) < 0) throw new ImageAiError('ai-quota', 429)
        r.reserved--; r.started++; r.inFlight = true; slot.inFlight = true
        adjust(values, r.scope, -1, 1)
        saveCounters(tx, paths, values)
        tx.set(guardPath(`req_${r.requestId}`), { ...r, lastModel: model, lastAttemptAt: now })
        tx.set(guardPath('leases'), { slots: active })
      })
    },
    async completed(handle: Reservation) {
      await store.transact(async (tx) => {
        const r = ledger((await tx.get(guardPath(`req_${handle.requestId}`))).data)
        owned(r, handle)
        const active = slots((await tx.get(guardPath('leases'))).data)
        const slot = active.find((s) => s.requestId === r.requestId && s.owner === r.owner)
        if (r.state !== 'active' || !r.inFlight || !slot || !slot.inFlight || slot.quarantined) fail()
        r.inFlight = false; slot.inFlight = false
        tx.set(guardPath(`req_${r.requestId}`), asData(r)); tx.set(guardPath('leases'), { slots: active })
      })
    },
    async finish(handle: Reservation, state: 'done' | 'failed') {
      await store.transact(async (tx) => {
        const snap = await tx.get(guardPath(`req_${handle.requestId}`)), r = ledger(snap.data)
        owned(r, handle)
        if (r.state !== 'active') return
        const { paths, values } = await counters(tx, r, snap.time)
        const active = slots((await tx.get(guardPath('leases'))).data)
        const slot = active.find((s) => s.requestId === r.requestId && s.owner === r.owner)
        if (!slot) fail()
        adjust(values, r.scope, -r.reserved); r.reserved = 0
        // 超时/崩溃不能证明供应商停止。已登记尝试不退款，未知槽位不自动过期释放。
        r.state = r.inFlight ? 'unknown' : state
        if (!r.inFlight) r.retainUntilMs = snap.time + retentionMs
        slot.quarantined = r.inFlight
        saveCounters(tx, paths, values)
        tx.set(guardPath(`req_${r.requestId}`), { ...r, finishedAt: snap.time })
        tx.set(guardPath('leases'), { slots: r.inFlight ? active : active.filter((s) => s !== slot) })
      })
    },
    // 仅供获批的管理员恢复工具使用；没有 HTTP 路由，也没有自动生产清理任务。
    async recover(handle: Reservation, incident: string, providerConfirmedStopped: boolean) {
      if (!/^[A-Za-z0-9_-]{8,80}$/.test(incident)) throw new ImageAiError('recovery-invalid', 400)
      await store.transact(async (tx) => {
        const pdoc = await tx.get(guardPath('policy')), p = readImagePolicy(pdoc.data)
        if (p.enabled) throw new ImageAiError('recovery-requires-pause', 409)
        const r = ledger((await tx.get(guardPath(`req_${handle.requestId}`))).data)
        owned(r, handle)
        const active = slots((await tx.get(guardPath('leases'))).data)
        const slot = active.find((s) => s.requestId === r.requestId && s.owner === r.owner)
        if (!slot || pdoc.time <= slot.until || (r.inFlight && !providerConfirmedStopped)) throw new ImageAiError('recovery-not-safe', 409)
        const { paths, values } = await counters(tx, r, pdoc.time)
        adjust(values, r.scope, -r.reserved); r.reserved = 0; r.state = 'recovered'; r.retainUntilMs = pdoc.time + retentionMs
        saveCounters(tx, paths, values)
        tx.set(guardPath(`req_${r.requestId}`), { ...r, recoveryIncident: incident, recoveredAt: pdoc.time })
        tx.set(guardPath('leases'), { slots: active.filter((s) => s !== slot) })
        tx.set(guardPath(`recovery_${r.requestId}_${incident}`), { requestId: r.requestId, owner: r.owner,
          incident, providerConfirmedStopped, at: pdoc.time, spentUnchanged: true })
      })
    },
  }
}
export type ImageAiBudget = ReturnType<typeof createImageAiBudget>
