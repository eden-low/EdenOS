import { staging } from './imageAiBuildFeatures'
import { reviewDetails, type HoldReason, validationCount, validationMs, type ValidationAction, type ValidationStatus } from '../shared/validationWindow'
import { createHash, randomUUID } from 'node:crypto'

export type ImageOperation = 'receipt-ocr' | 'fitness-screenshot' | 'batch-transactions-screenshot'
export type ImageScope = 'production' | 'staging'
export type GuardData = Record<string, unknown>
export interface GuardSnapshot { data: GuardData | undefined; time: number }
export interface GuardTransaction {
  get(path: string): Promise<GuardSnapshot>
  getAll(paths: string[]): Promise<GuardSnapshot[]>
  set(path: string, data: GuardData): void
}
export interface GuardStore {
  transact<T>(work: (tx: GuardTransaction) => Promise<T>, options?: { readOnly: true }): Promise<T>
}
export type ImageRequestState = 'not-sent' | 'ended' | 'running' | 'unknown' | 'retired'
export class ImageAiError extends Error {
  constructor(readonly code: string, readonly status = 503, readonly retryAfter?: number,
    readonly requestState?: ImageRequestState) { super(code) }
}
export const guardPath = (id: string) => `_imageAiGuard/${id}`
export const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
const retentionMs = 35 * 86400_000
export const leaseCooldownMs = 5 * 60_000
export const applicationLeaseMs = 90_000
export const singleReceiptModel = 'gemini-3.5-flash-lite'
export { singleReceiptModel as receiptTrialModel }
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
  version: 3; enabled: boolean
  applicationLease: { durationMs: number; cooldownMs: number }
  scopes: Record<ImageScope, { enabled: boolean; allowedUids: string[] }>
  limits: { uidDaily: number; globalDaily: number; globalMonthly: number; stagingDaily: number;
    stagingUidDaily: number; uidConcurrent: number; globalConcurrent: number; stagingConcurrent: number }
}
export function readImagePolicy(data: unknown): ImagePolicy {
  const p = object(data)
  if (p.version === 2) throw new ImageAiError('ai-disabled')
  if (p.version !== 3 || typeof p.enabled !== 'boolean' || 'execution' in p) fail()
  const lease = object(p.applicationLease)
  if (lease.durationMs !== applicationLeaseMs || lease.cooldownMs !== leaseCooldownMs) fail()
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
export function authorize(policy: ImagePolicy, scope: ImageScope, uidHash: string) {
  if (!policy.enabled || !policy.scopes[scope].enabled) throw new ImageAiError('ai-disabled')
  if (!policy.scopes[scope].allowedUids.some((uid) => digest(uid) === uidHash)) throw new ImageAiError('ai-forbidden', 403)
}

// 只检查当前身份的资格。上传后的原子准入仍须复核策略、额度、并发和幂等键。
const trialRequestId = () => staging?.priorRequest() ?? fail()
export class ReceiptTrialUsedError extends ImageAiError {
  constructor() { super('ai-forbidden', 403) }
}
export async function checkImageAccess(store: GuardStore, scope: ImageScope, uid: string) {
  await store.transact(async tx => {
    const policy = readImagePolicy((await tx.get(guardPath('policy'))).data)
    authorize(policy, scope, digest(uid))
    if (scope === 'staging') {
      if (policy.scopes.staging.allowedUids.length !== 1) throw new ImageAiError('ai-forbidden', 403)
      if ((await tx.get(guardPath(`req_${trialRequestId()}`))).data) throw new ReceiptTrialUsedError()
    }
  }, { readOnly: true })
}
interface Counter { spent: number; reserved: number; stagingSpent: number; stagingReserved: number; retainUntilMs: number }
export function counter(data: GuardData | undefined, now: number, days: number): Counter {
  if (!data) return { spent: 0, reserved: 0, stagingSpent: 0, stagingReserved: 0, retainUntilMs: now + days * 86400_000 }
  for (const key of ['spent', 'reserved', 'stagingSpent', 'stagingReserved']) integer(data[key], Number.MAX_SAFE_INTEGER)
  if (typeof data.retainUntilMs !== 'number' || !Number.isFinite(data.retainUntilMs)) fail()
  return data as unknown as Counter
}
interface Slot { requestId: string; owner: string; uidHash: string; scope: ImageScope; until: number; inFlight: boolean; quarantined: boolean }
export function slots(data: GuardData | undefined): Slot[] {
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
export interface ImageRequestOwner {
  requestId: string; owner: string; uidHash: string; operation: ImageOperation; scope: ImageScope
}
export interface Reservation extends ImageRequestOwner {
  day: string; month: string
}
export interface DispatchPermit {
  requestId: string; owner: string; attempt: number; validForMs: number
  cooldownRemainingMs: number
}
export interface ImageAdmission {
  uid: string; scope: ImageScope; operation: ImageOperation; key: string; bodyHash: string; correlation?: string
  singleReceipt?: true
  receiptTrial?: true
  receiptTrialUntilMs?: number
  validation?: { index: number; grant: number; proofHash: string; inspectAmounts?: true }
  diagnostic?: import('./diagnosticCampaign').DiagnosticBinding
}
export function imageRequestOwner(input: ImageAdmission): ImageRequestOwner {
  // A single transactional fence across all devices, accounts, fresh keys and deploy aliases.
  // The browser key must still pass the original UUID and freshness checks at admission.
  if (input.receiptTrial && (input.scope !== 'staging' || input.operation !== 'receipt-ocr')) fail()
  if (input.validation && !input.receiptTrial) fail()
  if (input.diagnostic && (input.validation || !input.receiptTrial || !input.singleReceipt)) closed()
  const requestId = input.diagnostic ? staging?.diagnosticRequest(input.diagnostic.index) ?? closed() :
    input.validation ? staging?.validationRequest(input.validation.index) ?? fail() : input.receiptTrial ? trialRequestId() : digest(`${input.uid}\0${input.operation}\0${input.key}`)
  return { requestId, owner: randomUUID(), uidHash: digest(input.uid),
    scope: input.scope, operation: input.operation }
}
interface Ledger extends Reservation {
  correlation: string
  bodyHash: string; state: 'active' | 'done' | 'failed' | 'unknown' | 'recovered'
  started: number; reserved: number; inFlight: boolean; deadline: number; leaseUntil: number
  preflightUntil?: number; retainUntilMs?: number; leaseRetiredAt?: number
  terminalOutcome?: 'not-sent' | 'ended'
}
export function ledger(data: GuardData | undefined): Ledger {
  if (!data) fail()
  if (!['requestId', 'owner', 'uidHash', 'operation', 'scope', 'bodyHash'].every((key) => typeof data[key] === 'string') ||
    !/^\d{4}-\d{2}-\d{2}$/.test(String(data.day)) || !/^\d{4}-\d{2}$/.test(String(data.month)) ||
    !['active', 'done', 'failed', 'unknown', 'recovered'].includes(String(data.state)) ||
    (data.terminalOutcome !== undefined && data.terminalOutcome !== 'not-sent' && data.terminalOutcome !== 'ended') ||
    typeof data.inFlight !== 'boolean' || typeof data.deadline !== 'number' || !Number.isFinite(data.deadline) ||
    typeof data.leaseUntil !== 'number' || !Number.isFinite(data.leaseUntil) || data.leaseUntil < data.deadline ||
    (data.preflightUntil !== undefined && (typeof data.preflightUntil !== 'number' ||
      !Number.isFinite(data.preflightUntil) || data.preflightUntil > data.deadline)) ||
    (data.leaseRetiredAt !== undefined && (typeof data.leaseRetiredAt !== 'number' || !Number.isFinite(data.leaseRetiredAt)))) fail()
  integer(data.started, 2); integer(data.reserved, 2)
  if (Number(data.started) + Number(data.reserved) > 2) fail()
  return data as unknown as Ledger
}
const asData = (value: object) => value as GuardData
export const keys = (r: Reservation) => [guardPath(`day_${r.day}`), guardPath(`month_${r.month}`), guardPath(`uid_${r.uidHash}_${r.day}`)]
async function counters(tx: GuardTransaction, r: Reservation, now: number) {
  const paths = keys(r)
  const docs = await tx.getAll(paths)
  return { paths, values: docs.map((doc, i) => counter(doc.data, now, i === 1 ? 90 : 35)) }
}
export function remaining(p: ImagePolicy, values: Counter[], scope: ImageScope) {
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
function owned(r: Ledger, handle: ImageRequestOwner) {
  if (r.owner !== handle.owner || r.uidHash !== handle.uidHash || r.requestId !== handle.requestId ||
    r.scope !== handle.scope || r.operation !== handle.operation) throw new ImageAiError('request-conflict', 409)
}
function ownsSlot(r: Ledger, slot: Slot) {
  return r.requestId === slot.requestId && r.owner === slot.owner && r.uidHash === slot.uidHash &&
    r.scope === slot.scope && r.leaseUntil === slot.until
}
export function retrySeconds(waitMs: number) {
  return Math.max(1, Math.ceil(waitMs / 1000))
}
function slotState(slot: Slot, now: number): 'running' | 'unknown' {
  return slot.quarantined || (slot.inFlight && now >= slot.until) ? 'unknown' : 'running'
}
function slotWait(slot: Slot, now: number) {
  return slotState(slot, now) === 'unknown'
    ? slot.until + leaseCooldownMs - now
    : Math.min(5000, slot.until - now)
}
export function concurrencyError(active: Slot[], p: ImagePolicy, r: ImageRequestOwner, additional: number, now: number) {
  function waitFor(group: Slot[], limit: number) {
    const releaseIndex = group.length + additional - limit - 1
    return releaseIndex < 0 ? undefined : group.map(slot => ({ waitMs: slotWait(slot, now), state: slotState(slot, now) }))
      .sort((a, b) => a.waitMs - b.waitMs)[releaseIndex]
  }
  // A new request needs room in every applicable bucket. A fallback already owns a slot.
  const waits = [waitFor(active, p.limits.globalConcurrent),
    waitFor(active.filter(s => s.uidHash === r.uidHash), p.limits.uidConcurrent),
    r.scope === 'staging' ? waitFor(active.filter(s => s.scope === 'staging'), p.limits.stagingConcurrent) : undefined]
  const longest = waits.filter(wait => wait !== undefined).sort((a, b) => b.waitMs - a.waitMs)[0]
  if (longest) return new ImageAiError('ai-busy', 429, retrySeconds(longest.waitMs), longest.state)
}
function dispatchPermit(r: Ledger, now: number): DispatchPermit {
  // 马来西亚预算日 UTC+08。已发送的尝试仍可跨日结算。
  const dayEnd = Date.parse(`${r.day}T00:00:00+08:00`) + 86400_000
  return { requestId: r.requestId, owner: r.owner, attempt: r.started,
    validForMs: Math.min(r.deadline, r.leaseUntil, dayEnd) - now,
    cooldownRemainingMs: r.leaseUntil + leaseCooldownMs - now }
}
// Independent of deploy aliases, session identifiers, request keys and the historical Receipt A fence.
const campaignPath = () => staging?.campaignDocument() ?? fail()
export function validationRequest(index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= validationCount) fail()
  return digest('staging:phase446:slot:' + index)
}
export type ValidationAssessment = import('./diagnosticCampaign').DiagnosticAssessment | 'candidate' | 'model-missing' | 'amount-withheld' | 'insufficient-evidence' | 'no-review' |
  'amount-risk' | 'direction-risk' | 'payment-risk' | 'unverified'

// Link a server-only assessment to its settlement without retaining any recognized values.
// The hash detects mixed-up records. Authority remains the protected server transaction.
function assessmentBinding(r: Ledger, grant: number, index: number, keyHash: string, proofHash: string,
  started: unknown, finished: unknown, assessment: unknown) {
  return digest(JSON.stringify(['assessment-v2', grant, index, r.requestId, r.owner, r.correlation, r.uidHash,
    r.bodyHash, keyHash, proofHash, started, finished, assessment]))
}
const failureKinds = ['model-missing', 'amount-withheld', 'insufficient-evidence', 'no-review', ...reviewDetails] as const
type FailureKind = typeof failureKinds[number]

interface Campaign {
  openedAt: number; used: number; approved: number; halted: boolean; uidHash: string
  images: string[]; keys: string[]; proofHash: string
  failures?: { index: number; ref: string; proofHash: string; at: number; reason: 'quality-miss'; withheld?: true; kind?: FailureKind }[]
}
function reviewed(c: Campaign) { return c.approved + (c.failures?.length ?? 0) }
const bindingPattern = /^[a-f0-9]{64}$/
export function campaign(data: GuardData | undefined, uidHash: string, now: number, grant: number): Campaign | undefined {
  if (!Number.isSafeInteger(grant) || grant <= 0 || now < grant) fail()
  if (!data) return
  const c = data as unknown as Campaign
  integer(c.used, validationCount)
  integer(c.approved, c.used)
  const hashes = (a: unknown) => Array.isArray(a) && a.length === c.used && new Set(a).size === c.used &&
    a.every(h => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h))
  if (c.failures !== undefined && (!Array.isArray(c.failures) || c.failures.length > validationCount ||
    c.failures.some((f, i) => !f || !Number.isInteger(f.index) || f.index < 0 || f.index >= c.used ||
      (i > 0 && c.failures![i - 1].index >= f.index) || typeof f.ref !== 'string' || !bindingPattern.test(f.ref) ||
      typeof f.proofHash !== 'string' || !bindingPattern.test(f.proofHash) || f.reason !== 'quality-miss' ||
      (f.kind !== undefined && (!failureKinds.includes(f.kind) ||
        ['amount-withheld', 'insufficient-evidence', 'no-review'].includes(f.kind) !== !!f.withheld)) ||
      (f.withheld !== undefined && f.withheld !== true) || !Number.isSafeInteger(f.at) ||
      f.at < c.openedAt || f.at > now))) fail()
  if (c.uidHash !== uidHash || !Number.isSafeInteger(c.openedAt) || c.openedAt > now ||
    typeof c.halted !== 'boolean' ||
    reviewed(c) > c.used || c.used - reviewed(c) > 1 ||
    !hashes(c.images) || !hashes(c.keys) || (c.used === reviewed(c) ? c.proofHash !== '' :
      !/^[a-f0-9]{64}$/.test(c.proofHash))) fail()
  return c
}
function closed(): never { throw new ImageAiError('ai-forbidden', 403) }

export async function validationAccess(store: GuardStore, scope: ImageScope, uid: string, grant: number,
  action: ValidationAction, proof?: string): Promise<ValidationStatus> {
  if (scope !== 'staging') closed()
  const uidHash = digest(uid)
  return store.transact(async tx => {
    const [pdoc, record] = await tx.getAll([guardPath('policy'), campaignPath()])
    const now = pdoc.time, policy = readImagePolicy(pdoc.data)
    authorize(policy, scope, uidHash)
    if (policy.scopes.staging.allowedUids.length !== 1) closed()
    let c = campaign(record.data, uidHash, now, grant)
    const expiresAt = (c?.openedAt ?? grant) + validationMs
    // A budget snapshot is descriptive only. Admission rechecks every limit atomically.
    // Stopping must not depend on the availability of a budget document.
    let todayRemaining: number | undefined
    let room = false
    const current: Reservation = { ...budgetWindow(now), uidHash, operation: 'receipt-ocr', owner: '', requestId: '', scope }
    let pending: GuardSnapshot | undefined, leases: GuardSnapshot | undefined, values: Counter[] | undefined
    if (action !== 'stop' && now < expiresAt) {
      const review = c && !c.halted && reviewed(c) < c.used ? validationRequest(reviewed(c)) : undefined
      const docs = await tx.getAll([...keys(current), guardPath('leases'), ...(review ? [guardPath('req_' + review)] : [])])
      values = docs.slice(0, 3).map((doc, i) => counter(doc.data, now, i === 1 ? 90 : 35))
      leases = docs[3]
      pending = docs[4]
      todayRemaining = Math.max(0, remaining(policy, values, scope))
      // A cooled lease still needs retirement inside admission, never mutate it on a status read.
      const active = slots(leases.data).filter(slot => now < slot.until + leaseCooldownMs)
      room = todayRemaining > 0 && !concurrencyError(active, policy, current, 1, now)
    }
    const result = (state: ValidationStatus['state'], failureRef?: string, withheld = false, holdReason?: HoldReason): ValidationStatus => ({ state, used: c?.used ?? 0, approved: c?.approved ?? 0,
      ...(todayRemaining !== undefined ? { todayRemaining } : {}),
      sendableNow: state === 'ready' && room && c && c.used < validationCount ? 1 : 0,
      reviewed: c ? reviewed(c) : 0, failed: c?.failures?.length ?? 0, ...(failureRef ? withheld ? { withheldRef: failureRef } : { failureRef } : {}),
      ...(holdReason ? { holdReason } : {}),
      expiresAt: (c?.openedAt ?? grant) + validationMs })
    if (now >= expiresAt) return result('expired')
    const availability = () => room ? 'ready' as const : 'waiting' as const
    if (action === 'open' && !c) {
      const state = availability()
      if (state === 'waiting') return result(state)
      c = { openedAt: now, uidHash, used: 0, approved: 0, halted: false, images: [], keys: [], proofHash: '' }
      tx.set(campaignPath(), { ...c })
      return result('ready')
    }
    if (!c) return result('unopened')
    if (c.halted) return result('halted')
    if (action === 'stop') {
      tx.set(campaignPath(), { ...c, halted: true })
      return result('halted')
    }
    const withheld = action === 'review-withheld'
    const detail = reviewDetails.find(value => value === action)
    const failing = action === 'review-failed' || withheld || !!detail
    const cursor = reviewed(c)
    // A replay must never advance a different pending sample.
    if (failing && proof && c.failures?.some(f => detail ? f.kind === detail && f.proofHash === digest(proof) :
      f.ref === proof && !!f.withheld === withheld && !reviewDetails.some(value => f.kind === value))) {
      return result(cursor < c.used ? 'held' : c.used === validationCount ? 'complete' : availability())
    }
    if (cursor < c.used) {
      const id = validationRequest(cursor)
      if (!pending || !leases || !values) closed()
      const req = pending
      const r = ledger(req.data)
      const started = req.data?.lastAttemptAt, finished = req.data?.finishedAt
      // Check the charge on the original budget day even after midnight.
      // A missing counter or lease document is not evidence of settlement.
      const charged = r.day === current.day && r.month === current.month && r.uidHash === uidHash
        ? values : (await counters(tx, r, now)).values
      const settled = leases.data !== undefined && charged.every(value =>
        value.stagingSpent >= 1 && value.stagingSpent <= value.spent && value.stagingReserved <= value.reserved) &&
        r.requestId === id && r.uidHash === uidHash && r.scope === scope && r.operation === 'receipt-ocr' &&
        r.state === 'done' && r.started === 1 && r.reserved === 0 && !r.inFlight && r.terminalOutcome === 'ended' &&
        r.leaseRetiredAt === undefined && req.data?.lastModel === singleReceiptModel && r.bodyHash === c.images[cursor] &&
        typeof started === 'number' && Number.isSafeInteger(started) && started >= c.openedAt &&
        typeof finished === 'number' && Number.isSafeInteger(finished) && finished >= started && finished <= now &&
        finished < r.deadline && finished < r.leaseUntil && typeof r.correlation === 'string' &&
        /^[a-f0-9-]{36}$/.test(r.correlation) && /^[a-f0-9-]{36}$/.test(r.owner) &&
        !slots(leases.data).some(slot => slot.requestId === id || slot.uidHash === uidHash)
      // Bind the disposition to the current campaign, full server correlation,
      // admission owner, key and lost proof digest. No image or identity in the response.
      const ref = digest(JSON.stringify(['quality-review-v1', grant, c.openedAt, cursor, id, r.owner,
        r.correlation, c.keys[cursor], c.proofHash, started, finished]))
      // The only pre-diagnostic exception is the independently audited, settled
      // omission. A prefix, client statement or slot number alone cannot qualify.
      const auditedOmission = cursor === 0 && ref === 'ebfa368f6e4631987c3c5ee09d61a609062304639317ac9db631af5f319d45c3'
      // Missing evidence on older rows is not a pass. Neither a legacy boolean nor a
      // response proof can upgrade an unknown outcome to a reviewable quality failure.
      const assessment = req.data?.assessment
      const bound = settled && req.data?.assessmentBinding === assessmentBinding(r, grant, cursor, c.keys[cursor],
        c.proofHash, started, finished, assessment)
      // The legacy event is admitted only for a failed review. The pinned digest
      // includes the complete correlation via ref and the preceding disposition.
      const prior = c.failures?.[0]
      const archived = settled && slots(leases.data).length === 0 && cursor === 1 && prior && prior.index === 0 && !prior.kind && !prior.withheld &&
        assessment === undefined && req.data?.assessmentBinding === undefined && req.data?.qualityMiss === undefined &&
        staging?.auditedBlank(digest(JSON.stringify(['archived-blank-v1', ref, r.uidHash, r.bodyHash, r.day, r.month,
          r.deadline, r.leaseUntil, req.data?.lastModel, c.used, c.approved, c.images[0], c.keys[0], prior.index,
          prior.ref, prior.proofHash, prior.at, prior.reason])))
      const heldKind = archived ? 'amount-withheld' :
        bound && req.data?.qualityMiss === true && (assessment === 'amount-withheld' ||
          assessment === 'insufficient-evidence' || assessment === 'no-review') ? assessment : undefined
      const heldAmount = !!heldKind
      const omission = settled && ((auditedOmission && assessment === undefined) ||
        (bound && assessment === 'model-missing' && req.data?.qualityMiss === true))
      const reviewRef = archived ? digest('audited-withholding:' + ref) :
        heldAmount ? digest('withheld-v2:' + ref + ':' + req.data?.assessmentBinding) : ref
      const candidate = bound && assessment === 'candidate' && req.data?.qualityMiss === undefined
      if (action !== 'approve' && !failing) {
        const reason: HoldReason = !settled ? 'settlement' : omission ? 'missing' :
          heldKind === 'no-review' ? 'no-review' : heldKind === 'insufficient-evidence' ? 'evidence' :
          heldAmount ? 'withheld' : candidate ? 'original-required' :
          bound && (assessment === 'amount-risk' || assessment === 'direction-risk' || assessment === 'payment-risk')
            ? assessment : 'unverified'
        return result('held', omission || heldAmount ? reviewRef : undefined, heldAmount, reason)
      }
      if (!settled || !proof) closed()
      // Non-financial quality disputes require the *original* result proof,
      // never a status token. They cannot turn a rejected amount into a pass.
      if (detail || action === 'approve') {
        if (!candidate || digest(proof) !== c.proofHash) closed()
      } else if (!(withheld ? heldAmount : omission) || proof !== reviewRef) closed()
      if (failing) {
        const kind = detail ?? heldKind ?? 'model-missing'
        c.failures = [...(c.failures ?? []), { index: cursor, ref: detail ? digest(detail + ':' + ref) : reviewRef,
          proofHash: c.proofHash, at: now, reason: 'quality-miss', kind, ...(heldAmount ? { withheld: true } : {}) }]
      } else {
        c.approved += 1
      }
      const next = c.used === validationCount ? 'complete' : availability()
      c.proofHash = ''
      tx.set(campaignPath(), { ...c })
      return result(next)
    }
    if (failing || action === 'approve') closed()
    if (c.used === validationCount) return result('complete')
    return result(availability())
  }, action === 'status' ? { readOnly: true } : undefined)
}

export function isValidationRequest(id: string) {
  return Array.from({ length: validationCount }, (_, i) => validationRequest(i)).includes(id)
}

export function claimSample(input: ImageAdmission, data: GuardData | undefined, uidHash: string, now: number, requestId: string): Campaign {
  if (!input.validation) closed()
  const { grant, index, proofHash } = input.validation
  const c = campaign(data, uidHash, now, grant)
  const keyHash = digest(input.key)
  if (!c || c.halted || now >= c.openedAt + validationMs || !input.receiptTrial || input.scope !== 'staging' ||
    input.operation !== 'receipt-ocr' || requestId !== validationRequest(index) || c.used !== index ||
    reviewed(c) !== index || c.images.includes(input.bodyHash) || c.keys.includes(keyHash) ||
    !/^[a-f0-9]{64}$/.test(proofHash) || !/^[a-f0-9]{64}$/.test(input.bodyHash)) closed()
  return { ...c, used: index + 1, images: [...c.images, input.bodyHash], keys: [...c.keys, keyHash], proofHash }
}

export function createImageAiBudget(store: GuardStore) {
  function admitRequest(input: ImageAdmission, handle: ImageRequestOwner, remainingMs: number,
    preflight?: { deadline: number; check(): number }, model?: string) {
    if (input.diagnostic && !input.key.startsWith('4415.')) closed()
    const key = input.diagnostic ? input.key.slice(5) : input.key
    const match = key.match(/^(\d{13})\.([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i)
    if (!match) throw new ImageAiError('request-key', 400)
    const { uidHash, requestId, owner } = handle
    return store.transact(async (tx) => {
      function checkPreflight(now: number) {
        if (!preflight) return
        const deadline = Math.min(preflight.deadline, preflight.check())
        if (!Number.isFinite(deadline) || now >= deadline) throw new ImageAiError('ai-timeout', 504)
        return deadline
      }
      const [policyDoc, prior, batch] = await tx.getAll([guardPath('policy'), guardPath(`req_${requestId}`),
        ...(input.validation ? [campaignPath()] : [])])
      const now = policyDoc.time
      const policy = readImagePolicy(policyDoc.data)
      authorize(policy, input.scope, uidHash)
      if (input.singleReceipt && (input.operation !== 'receipt-ocr' || model !== singleReceiptModel)) fail()
      if (input.receiptTrial && (policy.scopes.staging.allowedUids.length !== 1 || model !== singleReceiptModel)) fail()
      const next = input.validation ? staging?.claimSample(input, batch.data, uidHash, now, requestId) ?? closed() : undefined
      const diagnosis = input.diagnostic ? await staging?.claimDiagnostic(tx, policy, input, uidHash, now, requestId) ?? closed() : undefined
      checkPreflight(now)
      if (prior.data) {
        const r = ledger(prior.data)
        if (r.bodyHash !== input.bodyHash) throw new ImageAiError('request-conflict', 409)
        if (r.leaseRetiredAt !== undefined || r.state === 'recovered') {
          throw new ImageAiError('request-processed', 409, undefined, 'retired')
        }
        if (r.state === 'unknown' || r.state === 'active') {
          const snapshot = await tx.get(guardPath('leases'))
          const slot = slots(snapshot.data).find(s => ownsSlot(r, s))
          if (!slot || slot.inFlight !== r.inFlight || slot.quarantined !== (r.state === 'unknown')) fail()
          const current = snapshot.time
          if (current >= slot.until + leaseCooldownMs ||
            (!slot.inFlight && !slot.quarantined && current >= (r.started ? r.deadline : r.preflightUntil ?? r.deadline))) {
            throw new ImageAiError('request-processed', 409, undefined, 'retired')
          }
          throw new ImageAiError(r.state === 'unknown' ? 'request-processed' : 'request-in-progress', 409,
            retrySeconds(slotWait(slot, current)), slotState(slot, current))
        }
        throw new ImageAiError('request-processed', 409, undefined, r.terminalOutcome ?? (r.started ? 'ended' : 'not-sent'))
      }
      if (Number(match[1]) < now - 86400_000 || Number(match[1]) > now + 300_000) throw new ImageAiError('request-key', 400)
      if (!Number.isFinite(remainingMs) || remainingMs <= 0 || remainingMs > 45000) throw new ImageAiError('ai-timeout', 504)
      const r: Ledger = { ...handle,
        ...budgetWindow(now), correlation: input.correlation ?? randomUUID(), bodyHash: input.bodyHash, state: 'active', started: 0, reserved: 0,
        inFlight: false, deadline: now + remainingMs,
        leaseUntil: now + policy.applicationLease.durationMs }
      const paths = keys(r), dirty = new Set<string>()
      // Only after policy and request checks. A single receipt reads its independent
      // counters and lease together. Keep the cheaper UID-first path for other operations.
      const shared = [paths[0], paths[1], guardPath('leases')]
      const batchCounters = diagnosis?.budgetReads ?? (input.singleReceipt ? await tx.getAll([...shared, paths[2]]) : undefined)
      const uidSnapshot = batchCounters?.[3] ?? await tx.get(paths[2])
      const uid = counter(uidSnapshot.data, now, 35)
      // 已消费额度可以提前拒绝；预留额度要等可退役租约确认后再判断。
      if (uid.spent >= policy.limits.uidDaily || (r.scope === 'staging' && uid.stagingSpent >= policy.limits.stagingUidDaily)) throw new ImageAiError('ai-quota', 429)
      const [dayDoc, monthDoc, leaseDoc] = batchCounters ?? await tx.getAll(shared)
      const snapshots = new Map([[paths[0], dayDoc], [paths[1], monthDoc], [paths[2], uidSnapshot]])
      const valuesByPath = new Map<string, Counter>([[paths[2], uid]])
      function readCounter(path: string, days: number, required = false) {
        const snapshot = snapshots.get(path)
        if (!snapshot) fail()
        if (required && !snapshot.data) fail()
        let value = valuesByPath.get(path)
        if (!value) { value = counter(snapshot.data, now, days); valuesByPath.set(path, value) }
        return value
      }
      const values = paths.map((path, i) => readCounter(path, i === 1 ? 90 : 35))
      const previous = slots(leaseDoc.data)
      const candidates = previous.filter(slot => now >= slot.until + leaseCooldownMs ||
        (!slot.inFlight && !slot.quarantined))
      const oldDocs = candidates.length ? await tx.getAll(candidates.map(slot => guardPath(`req_${slot.requestId}`))) : []
      const retirements = candidates.flatMap((slot, i) => {
        const old = ledger(oldDocs[i].data)
        if (!ownsSlot(old, slot) || old.leaseRetiredAt !== undefined ||
          !['active', 'unknown'].includes(old.state) || old.inFlight !== slot.inFlight) fail()
        const cooled = now >= slot.until + leaseCooldownMs
        const retryAfter = old.started === 0 ? old.preflightUntil ?? old.deadline : old.deadline
        const endedWithoutInFlight = old.state === 'active' && !slot.inFlight && !slot.quarantined && now >= retryAfter
        return cooled || endedWithoutInFlight ? [{ slot, old, cooled, reclaimed: old.reserved }] : []
      })
      const missingPaths = [...new Set(retirements.flatMap(({ old }) => old.reserved ? keys(old) : []))]
        .filter(path => !snapshots.has(path))
      if (missingPaths.length) {
        const docs = await tx.getAll(missingPaths)
        missingPaths.forEach((path, i) => snapshots.set(path, docs[i]))
      }
      // 旧请求失效、预留返还和新租约同一事务提交；旧 worker 的 start 竞争同一账本及租约。
      for (const { old } of retirements) {
        if (old.reserved) {
          const oldPaths = keys(old)
          adjust(oldPaths.map((path, i) => readCounter(path, i === 1 ? 90 : 35, true)), old.scope, -old.reserved)
          oldPaths.forEach(path => dirty.add(path))
        }
        old.reserved = 0; old.state = old.inFlight ? 'unknown' : 'failed'; old.leaseRetiredAt = now
        if (!old.inFlight) old.retainUntilMs = now + retentionMs
        else delete old.retainUntilMs
      }
      const active = previous.filter(slot => !retirements.some(entry => entry.slot === slot))
      const available = remaining(policy, values, input.scope)
      if (available < 1) throw new ImageAiError('ai-quota', 429)
      const busy = concurrencyError(active, policy, handle, 1, leaseDoc.time)
      if (busy) throw busy
      const startsNow = model !== undefined
      r.reserved = startsNow ? 0 : Math.min(2, available)
      r.started = startsNow ? 1 : 0
      r.inFlight = startsNow
      adjust(values, r.scope, r.reserved, r.started)
      paths.forEach((path) => dirty.add(path))
      // 事务读取和重试消耗前置时间；已发出提交才迟到的写入由下次 reserve 处理。
      const preflightUntil = checkPreflight(now)
      if (preflightUntil !== undefined) {
        if (startsNow) r.deadline = Math.min(preflightUntil, r.deadline)
        else r.preflightUntil = Math.min(preflightUntil, r.deadline)
      }
      if (next) r.deadline = Math.min(r.deadline, next.openedAt + validationMs)
      if (diagnosis) r.deadline = Math.min(r.deadline, diagnosis.record.expiresAt)
      const permit = dispatchPermit(r, now)
      if (startsNow && permit.validForMs <= 0) throw new ImageAiError('ai-timeout', 504)
      if (next) tx.set(campaignPath(), { ...next })
      if (diagnosis) tx.set(staging?.diagnosticPath() ?? closed(), { ...diagnosis.record })
      for (const path of dirty) tx.set(path, asData(valuesByPath.get(path)!))
      for (const { slot, old, cooled, reclaimed } of retirements) {
        tx.set(guardPath(`req_${old.requestId}`), asData(old))
        tx.set(guardPath(`retirement_${slot.requestId}_${slot.owner}`), {
          requestId: slot.requestId, owner: slot.owner, at: now, leaseUntil: slot.until,
          cooldownMs: cooled ? leaseCooldownMs : 0, reclaimedReserved: reclaimed, started: old.started,
          providerOutcome: old.inFlight ? 'unknown' : 'not-in-flight', spentUnchanged: true,
        })
      }
      tx.set(guardPath(`req_${requestId}`), startsNow ? { ...r, lastModel: model, lastAttemptAt: now } : asData(r))
      tx.set(guardPath('leases'), { slots: [...active, { requestId, owner, uidHash, scope: r.scope,
        until: r.leaseUntil, inFlight: startsNow, quarantined: false }] })
      return { reservation: { ...handle, day: r.day, month: r.month }, permit }
    })
  }
  return {
    async reserve(input: ImageAdmission & { remainingMs: number; preflight?: { deadline: number; check(): number } }): Promise<Reservation> {
      return (await admitRequest(input, imageRequestOwner(input), input.remainingMs, input.preflight)).reservation
    },
    async admit(input: ImageAdmission, handle: ImageRequestOwner, model: string, check: () => number): Promise<DispatchPermit> {
      const deadline = check()
      return (await admitRequest(input, handle, deadline - Date.now(), { deadline, check }, model)).permit
    },
    async start(handle: ImageRequestOwner, model: string, previous?: DispatchPermit, check?: () => number): Promise<DispatchPermit> {
      return store.transact(async (tx) => {
        const pdoc = await tx.get(guardPath('policy')), now = pdoc.time, p = readImagePolicy(pdoc.data)
        const r = ledger((await tx.get(guardPath(`req_${handle.requestId}`))).data)
        owned(r, handle); authorize(p, r.scope, r.uidHash)
        const { paths, values } = await counters(tx, r, now)
        const active = slots((await tx.get(guardPath('leases'))).data)
        const slot = active.find((s) => s.requestId === r.requestId && s.owner === r.owner)
        const fallback = previous !== undefined
        if (fallback && r.scope === 'staging' && r.operation === 'receipt-ocr' &&
          (!staging || staging.isValidationRequest(r.requestId) || staging.isDiagnosticRequest(r.requestId))) closed()
        if (r.state !== 'active' || r.leaseRetiredAt !== undefined || r.inFlight !== fallback ||
          !slot || !ownsSlot(r, slot) || slot.inFlight !== fallback || slot.quarantined ||
          (fallback && (r.started !== 1 || r.reserved !== 0 || previous.attempt !== r.started ||
            previous.owner !== r.owner || previous.requestId !== r.requestId))) throw new ImageAiError('request-conflict', 409)
        // 跨自然日后不再从旧窗口发起新尝试，避免午夜或月初借用前一日额度。
        const preflight = fallback ? Infinity : r.preflightUntil ?? Infinity
        if (now >= Math.min(r.deadline, r.leaseUntil, preflight) || budgetWindow(now).day !== r.day) throw new ImageAiError('ai-timeout', 504)
        const busy = concurrencyError(active, p, r, 0, now)
        if (busy) throw busy
        if (fallback ? remaining(p, values, r.scope) < 1 : r.reserved < 1 || remaining(p, values, r.scope) < 0) throw new ImageAiError('ai-quota', 429)
        if (check) r.deadline = Math.min(r.deadline, check())
        if (now >= r.deadline) throw new ImageAiError('ai-timeout', 504)
        if (!fallback) r.reserved--
        r.started++; r.inFlight = true; slot.inFlight = true
        adjust(values, r.scope, fallback ? 0 : -1, 1)
        saveCounters(tx, paths, values)
        tx.set(guardPath(`req_${r.requestId}`), { ...r, lastModel: model, lastAttemptAt: now })
        tx.set(guardPath('leases'), { slots: active })
        return dispatchPermit(r, now)
      })
    },
    async completed(handle: Reservation, permit: DispatchPermit) {
      await store.transact(async (tx) => {
        const snapshot = await tx.get(guardPath(`req_${handle.requestId}`)), r = ledger(snapshot.data)
        owned(r, handle)
        const active = slots((await tx.get(guardPath('leases'))).data)
        const slot = active.find((s) => s.requestId === r.requestId && s.owner === r.owner)
        if (permit.requestId !== r.requestId || permit.owner !== r.owner || permit.attempt !== r.started ||
          r.state !== 'active' || r.leaseRetiredAt !== undefined || snapshot.time >= r.leaseUntil || !r.inFlight ||
          !slot || !ownsSlot(r, slot) || !slot.inFlight || slot.quarantined) fail()
        r.inFlight = false; slot.inFlight = false
        tx.set(guardPath(`req_${r.requestId}`), asData(r)); tx.set(guardPath('leases'), { slots: active })
      })
    },
    async finish(handle: ImageRequestOwner, state: 'done' | 'failed',
      proof?: { latestAttempt: number; confirmedAttempt: number; outcome: 'unsent' | 'ended' | 'unknown';
        admission: ImageAdmission; assessment?: ValidationAssessment }) {
      await store.transact(async (tx) => {
        const requestPath = guardPath(`req_${handle.requestId}`)
        // Only a confirmed receipt permit can take the batched settlement path.
        // Keep the no-send fence and unconfirmed ownership checks ledger-first.
        const confirmed = handle.operation === 'receipt-ocr' && proof && proof.outcome !== 'unsent' &&
          proof.confirmedAttempt > 0 && proof.confirmedAttempt === proof.latestAttempt
        const [snap, leaseSnapshot] = confirmed
          ? await tx.getAll([requestPath, guardPath('leases')])
          : [await tx.get(requestPath)]
        if (proof?.outcome === 'unsent' && !snap.data && proof.latestAttempt === 1 && proof.confirmedAttempt === 0) {
          // Fence a pending admission with a terminal idempotency record. Whichever transaction
          // commits first owns this document. The timed-out worker has already closed its send path.
          const now = snap.time
          const stopped: Ledger = { ...handle, ...budgetWindow(now), state: 'failed', started: 0, reserved: 0,
            inFlight: false, deadline: now, leaseUntil: now, bodyHash: proof.admission.bodyHash,
            correlation: proof.admission.correlation ?? randomUUID(), retainUntilMs: now + retentionMs,
            terminalOutcome: 'not-sent' }
          tx.set(guardPath(`req_${handle.requestId}`), asData(stopped))
          return
        }
        if (proof?.outcome === 'unsent' && snap.data?.owner !== handle.owner) return
        const r = ledger(snap.data)
        owned(r, handle)
        if (r.state !== 'active' || (!proof && snap.time >= r.leaseUntil)) {
          if (state === 'done' && r.state !== 'done') fail()
          return
        }
        if (proof && (r.started !== proof.latestAttempt &&
          (proof.outcome !== 'unsent' || r.started !== proof.confirmedAttempt))) fail()
        const clearFlight = proof !== undefined && proof.outcome !== 'unknown'
        if (state === 'done' && ((!clearFlight && r.inFlight) || r.started < 1)) fail()
        const active = slots((leaseSnapshot ?? await tx.get(guardPath('leases'))).data)
        const slot = active.find((s) => s.requestId === r.requestId && s.owner === r.owner)
        if (!slot || !ownsSlot(r, slot) || slot.inFlight !== r.inFlight || slot.quarantined) fail()
        if (r.reserved) {
          const { paths, values } = await counters(tx, r, snap.time)
          adjust(values, r.scope, -r.reserved)
          saveCounters(tx, paths, values)
          r.reserved = 0
        }
        if (clearFlight) r.inFlight = false
        // 超时/崩溃不能证明供应商停止。spent 不退；占位到期并冷却后才另行退役。
        r.state = r.inFlight ? 'unknown' : state
        if (!r.inFlight) r.retainUntilMs = snap.time + retentionMs
        if (proof?.outcome === 'unsent') r.terminalOutcome = 'not-sent'
        if (proof?.outcome === 'ended') r.terminalOutcome = 'ended'
        slot.quarantined = r.inFlight
        const binding = proof?.admission.validation
        const assessment = proof?.assessment
        const assessed = binding && assessment && r.state === 'done' && r.terminalOutcome === 'ended' &&
          proof.confirmedAttempt === 1 && proof.latestAttempt === 1 && r.started === 1 &&
          r.scope === 'staging' && r.operation === 'receipt-ocr' && r.requestId === validationRequest(binding.index) &&
          r.bodyHash === proof.admission.bodyHash && digest(proof.admission.uid) === r.uidHash
        const diagnostic = proof?.admission.diagnostic
          ? await staging?.settleDiagnostic(tx, r, snap.data?.lastAttemptAt, snap.time, proof) ?? closed() : undefined
        tx.set(guardPath(`req_${r.requestId}`), { ...r, finishedAt: snap.time,
          ...diagnostic,
          ...(assessed ? { assessment, assessmentBinding: assessmentBinding(r, binding.grant, binding.index,
            digest(proof.admission.key), binding.proofHash, snap.data?.lastAttemptAt, snap.time, assessment),
            ...(assessment === 'model-missing' || assessment === 'amount-withheld' ||
              assessment === 'insufficient-evidence' || assessment === 'no-review' ? { qualityMiss: true } : {}) } : {}) })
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
        if (!slot || !ownsSlot(r, slot) || slot.inFlight !== r.inFlight ||
          pdoc.time < slot.until + leaseCooldownMs || (r.inFlight && !providerConfirmedStopped)) {
          throw new ImageAiError('recovery-not-safe', 409)
        }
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
