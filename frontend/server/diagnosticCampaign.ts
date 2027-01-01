import { authorize, budgetWindow, campaign, concurrencyError, counter, digest, guardPath, ImageAiError, keys,
  leaseCooldownMs, ledger, readImagePolicy, remaining, singleReceiptModel, slots, validationRequest,
  type GuardData, type GuardStore, type GuardTransaction, type ImageAdmission, type ImagePolicy,
  type ImageScope, type ValidationAssessment } from './imageAiBudget'
import { outcomes, samples, stopReasons, type DiagnosticAction, type DiagnosticStatus,
  type Outcome, type Sample } from '../shared/diagnosticValidation'

const campaignId = 'receipt_diagnostic_4415'
const grantId = 'owner-final-five-v1'
const previousId = 'receipt_diagnostic_4413'
const capacity = 5
const lifetime = 72 * 60 * 60 * 1000
const hash = /^[a-f0-9]{64}$/
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const indices = [0, 1, 2, 3, 4]
const frozen = [0, 1, 2]
type Reason = NonNullable<DiagnosticStatus['reason']>
export type DiagnosticAssessment = 'diagnostic-purchase' | 'diagnostic-event' | 'diagnostic-review' |
  'diagnostic-blank' | 'diagnostic-missing' | 'diagnostic-mismatch' | 'diagnostic-technical'
export interface DiagnosticBinding { index: number; grant: string; sample: Sample; proofHash: string }
interface Attempt {
  image: string; key: string; sample: Sample; proofHash: string; at: number
  review?: { outcome: Outcome; at: number; actor: string; proof: string; binding: string }
}
interface Record4415 {
  id: string; grant: string; actor: string; history: string; openedAt: number; expiresAt: number
  attempts: Attempt[]
  stop?: { reason: Reason; at: number; actor: string; source: 'owner' | 'server' }
}

function deny(): never { throw new ImageAiError('ai-forbidden', 403) }
function requireSafe(condition: unknown): asserts condition { if (!condition) deny() }
export const diagnosticPath = () => guardPath(campaignId)
export function diagnosticRequest(index: number) {
  requireSafe(indices.includes(index))
  return digest('staging:phase4415:attempt:' + index)
}
export function isDiagnosticRequest(id: string) {
  return indices.some(i => diagnosticRequest(i) === id || digest('staging:phase4413:attempt:' + i) === id)
}
const req = (id: string) => guardPath('req_' + id)
const bind = (...parts: unknown[]) => digest(JSON.stringify([campaignId, grantId, ...parts]))
const unique = (values: unknown[]) => new Set(values).size === values.length
const settled = (r: ReturnType<typeof ledger>, raw: GuardData, now: number) =>
  (raw.assessment === 'diagnostic-technical' ? r.state === 'failed' : r.state === 'done') &&
  r.terminalOutcome === 'ended' && r.started === 1 && !r.inFlight && r.reserved === 0 &&
  raw.lastModel === singleReceiptModel && raw.leaseRetiredAt === undefined && uuid.test(r.correlation) && uuid.test(r.owner) &&
  typeof raw.lastAttemptAt === 'number' && typeof raw.finishedAt === 'number' && raw.lastAttemptAt <= raw.finishedAt &&
  raw.finishedAt <= now && raw.finishedAt < r.deadline && raw.finishedAt < r.leaseUntil

// Only the finite, server-derived outcome crosses the settlement boundary. No extracted fields.
function evidence(r: ReturnType<typeof ledger>, a: Attempt, finished: number, assessment: ValidationAssessment) {
  return bind('settled', r.requestId, r.uidHash, r.owner, r.correlation, r.bodyHash, a.key, a.sample,
    a.proofHash, a.at, finished, r.day, r.month, r.deadline, r.leaseUntil, assessment)
}
function journal(data: GuardData | undefined, actor: string, now: number): Record4415 | undefined {
  if (!data) return
  const c = data as unknown as Record4415
  requireSafe(c.id === campaignId && c.grant === grantId && c.actor === actor &&
    Number.isSafeInteger(c.openedAt) && c.openedAt <= now && c.expiresAt === c.openedAt + lifetime &&
    Array.isArray(c.attempts) && c.attempts.length <= capacity)
  if (c.stop !== undefined) requireSafe(c.stop && c.stop.actor === actor && c.stop.at >= c.openedAt &&
    c.stop.at <= now && [...stopReasons, 'settlement', 'budget', 'unknown'].includes(c.stop.reason) &&
    (c.stop.source === 'server' || c.stop.source === 'owner'))
  for (const [i, a] of c.attempts.entries()) {
    requireSafe(a && hash.test(a.image) && hash.test(a.key) && hash.test(a.proofHash) && samples.includes(a.sample) &&
      Number.isSafeInteger(a.at) && a.at >= (i ? c.attempts[i-1].review?.at ?? Infinity : c.openedAt) &&
      a.at < c.expiresAt && a.at <= now && (i === c.attempts.length - 1 || !!a.review))
    if (a.review !== undefined) requireSafe(a.review && outcomes.includes(a.review.outcome) &&
      a.review.actor === actor && a.review.at >= a.at && a.review.at < c.expiresAt && a.review.at <= now &&
      hash.test(a.review.binding) && hash.test(a.review.proof))
  }
  requireSafe(unique(c.attempts.map(a => a.proofHash)))
  return c
}

// 只使用已完成活动的受保护摘要防重，不续用旧授权，不依赖旧请求的 TTL 或样本答案。
function completedHistory(data: GuardData | undefined, actor: string, now: number) {
  requireSafe(data && data.id === previousId && data.actor === actor && data.stop === undefined &&
    typeof data.openedAt === 'number' && Number.isSafeInteger(data.openedAt) && data.openedAt > 0 &&
    data.expiresAt === data.openedAt + lifetime && Array.isArray(data.attempts) && data.attempts.length === capacity)
  const attempts = data.attempts as Attempt[]
  let earliest = data.openedAt
  for (const a of attempts) {
    requireSafe(a && hash.test(a.image) && hash.test(a.key) && hash.test(a.proofHash) &&
      Number.isSafeInteger(a.at) && a.at >= earliest && a.review && a.review.actor === actor &&
      Number.isSafeInteger(a.review.at) && a.review.at >= a.at && a.review.at <= now &&
      a.review.at < data.expiresAt && hash.test(a.review.proof) && hash.test(a.review.binding))
    earliest = a.review.at
  }
  return { images: attempts.map(a => a.image),
    fingerprint: bind('archive', previousId, actor, data.openedAt,
      attempts.map(a => [a.at, a.image, a.key, a.proofHash, a.sample, a.review?.binding, a.review?.outcome, a.review?.at])) }
}

function checkedBinding(input: ImageAdmission) {
  const b = input.diagnostic
  requireSafe(b && b.grant === grantId && indices.includes(b.index) && samples.includes(b.sample) &&
    hash.test(b.proofHash) && input.receiptTrial && input.singleReceipt && !input.validation &&
    input.scope === 'staging' && input.operation === 'receipt-ocr' && hash.test(input.bodyHash) &&
    input.correlation && uuid.test(input.correlation) && input.key.startsWith('4415.'))
  return b
}

type ReceiptProof = { latestAttempt: number; confirmedAttempt: number; outcome: 'ended' | 'unknown' | 'unsent'
  admission: ImageAdmission; assessment?: ValidationAssessment }
function risk(assessment: ValidationAssessment | undefined): Reason | undefined {
  switch (assessment) {
    case 'diagnostic-blank': case 'diagnostic-missing': case 'diagnostic-purchase':
    case 'diagnostic-event': case 'diagnostic-review': case 'diagnostic-mismatch': case 'diagnostic-technical': return
    case 'direction-risk': return 'direction'
    case 'amount-risk': return 'amount'
    default: return 'unknown'
  }
}

// Same transaction as the authoritative charge and lease settlement, including a late response.
export async function settleDiagnostic(tx: GuardTransaction, r: ReturnType<typeof ledger>, started: unknown,
  at: number, proof: ReceiptProof) {
  const b = checkedBinding(proof.admission)
  const c = journal((await tx.get(diagnosticPath())).data, r.uidHash, at)
  const a = c?.attempts[b.index]
  requireSafe(c && a && a.at === started && a.key === digest(proof.admission.key) && a.sample === b.sample &&
    r.requestId === diagnosticRequest(b.index) && r.uidHash === digest(proof.admission.uid) &&
    a.image === r.bodyHash && r.bodyHash === proof.admission.bodyHash && a.proofHash === b.proofHash &&
    r.correlation === proof.admission.correlation && !a.review)
  const complete = proof.latestAttempt === 1 && proof.confirmedAttempt === 1 && proof.outcome === 'ended' &&
    (proof.assessment === 'diagnostic-technical' ? r.state === 'failed' : r.state === 'done') &&
    r.terminalOutcome === 'ended' && !r.inFlight && r.started === 1 && !r.reserved &&
    at < r.deadline && at < r.leaseUntil
  const assessment = complete && proof.assessment ? proof.assessment : 'unverified'
  const reason = complete ? risk(assessment) : 'settlement'
  if (reason && !c.stop) tx.set(diagnosticPath(), { ...c, stop: { at, actor: c.actor, reason, source: 'server' } })
  return { assessment, assessmentBinding: evidence(r, a, at, assessment) }
}

interface Reviewable {
  assessment: ValidationAssessment
  binding: string
  recoveryProof?: string
}

async function inspect(tx: GuardTransaction, p: ImagePolicy, actor: string, now: number) {
  authorize(p, 'staging', actor)
  requireSafe(p.scopes.staging.allowedUids.length === 1)
  // 旧活动只读。核对三次已结算许可和全部新请求，不用客户端计数，也不按部署重建时钟。
  const [previous, archived, doc, leaseDoc, ...requests] = await tx.getAll([
    guardPath('receipt_validation_446'), guardPath(previousId), diagnosticPath(),
    guardPath('leases'), ...frozen.map(i => req(validationRequest(i))), ...indices.map(i => req(diagnosticRequest(i)))])
  const prior = campaign(previous.data, actor, now, 1)
  requireSafe(prior?.halted && prior.used === 3 && prior.approved === 0 && prior.failures?.length === 2 &&
    prior.failures.every((f, i) => f.index === i))
  const archive = completedHistory(archived.data, actor, now)
  const c = journal(doc.data, actor, now)
  const attempts = c?.attempts ?? []
  const active = slots(leaseDoc.data)
  const images = [...prior.images, ...attempts.map(a => a.image)]
  requireSafe(unique([...images, ...archive.images]) && unique([...prior.keys, ...attempts.map(a => a.key)]))
  const charges = new Map<string, number>()
  const ids: string[] = []
  let review: Reviewable | undefined
  let problem: Reason | undefined
  const history: unknown[] = []
  for (const [pos, snap] of requests.entries()) {
    const raw = snap.data
    if (pos >= images.length) { requireSafe(!raw); continue }
    requireSafe(raw)
    const r = ledger(raw)
    const i = pos - frozen.length
    requireSafe(r.uidHash === actor && r.scope === 'staging' && r.operation === 'receipt-ocr' &&
      r.bodyHash === images[pos] && r.requestId === (i < 0 ? validationRequest(pos) : diagnosticRequest(i)) &&
      r.started === 1 && raw.lastModel === singleReceiptModel && typeof raw.lastAttemptAt === 'number' &&
      budgetWindow(raw.lastAttemptAt).day === r.day && r.month === r.day.slice(0, 7))
    ids.push(r.correlation)
    for (const k of keys(r)) charges.set(k, (charges.get(k) ?? 0) + 1)
    const ended = settled(r, raw, now) && !active.some(s => s.requestId === r.requestId)
    if (i < 0) {
      requireSafe(ended && r.state === 'done' && raw.lastAttemptAt >= prior.openedAt && raw.lastAttemptAt < prior.openedAt + lifetime)
      history.push([r.requestId, r.correlation, r.bodyHash, raw.lastAttemptAt, raw.finishedAt, raw.assessmentBinding])
      continue
    }
    const a = attempts[i]
    requireSafe(a.at === raw.lastAttemptAt)
    if (!ended) {
      requireSafe(!a.review)
      if (r.state !== 'active' || now >= r.deadline || !r.inFlight ||
        !active.some(s => s.requestId === r.requestId && s.owner === r.owner && s.inFlight)) problem = 'settlement'
      continue
    }
    const assessment = raw.assessment as ValidationAssessment
    const binding = evidence(r, a, Number(raw.finishedAt), assessment)
    requireSafe(raw.assessmentBinding === binding)
    const issue = risk(assessment)
    if (issue) problem = issue
    const recoveryProof = assessment === 'diagnostic-technical' ? bind('technical-only', actor, binding) :
      ['diagnostic-blank', 'diagnostic-missing'].includes(assessment) ? bind('blank-only', actor, binding) : undefined
    if (a.review) {
      requireSafe(!issue && a.review.at >= Number(raw.finishedAt) &&
        (a.review.proof === a.proofHash || (recoveryProof && a.review.proof === digest(recoveryProof))) &&
        a.review.binding === bind('review', binding, a.review.proof, a.review.outcome, a.review.at, actor))
    } else if (!issue) review = { binding, assessment, recoveryProof }
  }
  requireSafe(unique(ids))
  const historyRef = bind('frozen', actor, archive.fingerprint, prior.openedAt, prior.keys, prior.proofHash,
    prior.failures.map(f => [f.at, f.index, f.proofHash, f.ref, f.reason, f.kind, f.withheld]), history)
  if (c) requireSafe(c.history === historyRef)
  const current = { ...budgetWindow(now), uidHash: actor, requestId: '', operation: 'receipt-ocr' as const, scope: 'staging' as const, owner: '' }
  const paths = [...new Set([...keys(current), ...charges.keys()])]
  const counters = await tx.getAll(paths)
  const values = counters.map(({ data }, i) => {
    const v = counter(data, now, paths[i].includes('/month_') ? 90 : 35)
    requireSafe(v.stagingSpent >= (charges.get(paths[i]) ?? 0) && v.stagingSpent <= v.spent &&
      v.stagingReserved <= v.reserved)
    return v
  })
  if (attempts.length && !leaseDoc.data) problem = 'settlement'
  const today = Math.max(0, remaining(p, values.slice(0, 3), 'staging'))
  // A cooled unrelated lease is retired only inside the subsequent budget transaction.
  const busy = !!concurrencyError(active.filter(s => now < s.until + leaseCooldownMs), p, current, 1, now)
  // 当前交易内复用已核对的三项实时计数器和租约。快照不入账，不跨请求或事务重试缓存。
  return { c, historyRef, today, busy, review, problem, images: [...images, ...archive.images], active,
    budgetReads: [counters[0], counters[1], leaseDoc, counters[2]] }
}

// Same transaction as budget.admit. The selected sample never reaches the model.
export async function claimDiagnostic(tx: GuardTransaction, p: ImagePolicy, input: ImageAdmission, actor: string, now: number, id: string) {
  const b = checkedBinding(input)
  const { c, problem, images, budgetReads } = await inspect(tx, p, actor, now)
  requireSafe(c && !c.stop && !problem && now < c.expiresAt && id === diagnosticRequest(b.index) &&
    c.attempts.length === b.index && c.attempts.every(a => a.review) && !images.includes(input.bodyHash) &&
    !c.attempts.some(a => a.key === digest(input.key) || a.proofHash === b.proofHash))
  c.attempts.push({ key: digest(input.key), proofHash: b.proofHash, at: now, sample: b.sample, image: input.bodyHash })
  return { record: c, budgetReads }
}

// A bare status request cannot open a campaign, acknowledge a result or remove a stop.
export async function diagnosticAccess(store: GuardStore, scope: ImageScope, uid: string, grant: string,
  action: DiagnosticAction | 'status'): Promise<DiagnosticStatus> {
  requireSafe(scope === 'staging' && grant === grantId && uid && (action === 'status' || action?.confirm === true))
  const actor = digest(uid)
  return store.transact(async tx => {
    const policy = await tx.get(guardPath('policy'))
    const now = policy.time
    const snapshot = await inspect(tx, readImagePolicy(policy.data), actor, now)
    const { historyRef, today, busy, review, problem, active } = snapshot
    let c = snapshot.c
    const status = (): DiagnosticStatus => {
      const attempts = c?.attempts ?? []
      const used = attempts.length, last = attempts.at(-1)
      const pending = last && !last.review ? 1 : 0
      const halt = c?.stop?.reason ?? problem
      const state = halt ? 'halted' : !c ? 'unopened' : now >= c.expiresAt ? 'expired' : pending ? 'held' :
        used === capacity ? 'complete' : today && !busy ? 'ready' : 'waiting'
      const count = (outcome: Outcome) => attempts.filter(a => a.review?.outcome === outcome).length
      const passed = count('Passed'), partial = count('Partial'), mismatched = count('Sample Mismatch'), skipped = count('Skipped')
      const failed = used - pending - passed - partial - mismatched - skipped
      const reason = halt ?? (state === 'waiting' ? (busy ? 'busy' : 'budget') : state === 'held' ?
        !review ? 'settlement' : review.assessment === 'diagnostic-technical' ? 'technical' :
          review.recoveryProof ? 'blank' :
          review.assessment === 'diagnostic-mismatch' ? 'mismatch' :
          review.assessment === 'diagnostic-review' ? 'original-required' : 'review' : undefined)
      return { state, used, remaining: capacity - used, passed, partial, failed, mismatched, skipped, pending,
        todayRemaining: today, sendableNow: state === 'ready' ? 1 : 0, expiresAt: c?.expiresAt ?? null,
        ...(reason ? { reason } : {}), ...(pending && last ? { sample: last.sample } : {}),
        ...(state === 'held' && review?.recoveryProof ? { recoveryProof: review.recoveryProof } : {}) }
    }
    if (action === 'status') return status()
    if (action.action === 'open') {
      if (!c) {
        requireSafe(!problem && !busy && today > 0)
        c = { id: campaignId, grant: grantId, actor, history: historyRef, openedAt: now,
          expiresAt: now + lifetime, attempts: [] }
        tx.set(diagnosticPath(), { ...c })
      }
      return status()
    }
    requireSafe(c && now < c.expiresAt)
    const stop = (reason: Reason) => {
      requireSafe(c)
      if (!c.stop) {
        c.stop = { reason, source: 'owner', actor, at: now }
        tx.set(diagnosticPath(), { ...c })
      }
      return status()
    }
    if (action.action === 'stop') {
      requireSafe(stopReasons.includes(action.reason))
      return stop(action.reason)
    }
    requireSafe(action.action === 'review' && !c.stop && !problem && outcomes.includes(action.outcome) &&
      typeof action.proof === 'string' && (uuid.test(action.proof) || hash.test(action.proof)))
    const { proof, outcome } = action
    const proofDigest = digest(proof)
    const duplicate = c.attempts.find(a => a.review?.proof === proofDigest)
    if (duplicate) {
      requireSafe(duplicate.review?.outcome === outcome)
      return status()
    }
    const a = c.attempts.at(-1)
    requireSafe(a && !a.review && review &&
      !active.some(slot => slot.uidHash === actor || slot.scope === 'staging'))
    const recovery = review.recoveryProof === proof
    requireSafe(recovery || (uuid.test(proof) && a.proofHash === proofDigest))
    if (outcome === 'Wrong Direction') return stop('direction')
    if (outcome === 'Unknown') return stop('unknown')
    if (outcome === 'Wrong Amount' && !review.recoveryProof) return stop('amount')
    if (recovery) requireSafe(['Missing Amount', 'Sample Mismatch', 'Skipped', 'Technical Failure'].includes(outcome))
    if (outcome === 'Technical Failure') requireSafe(!!review.recoveryProof)
    if (review.assessment === 'diagnostic-technical') requireSafe(recovery && outcome === 'Technical Failure')
    if (review.assessment === 'diagnostic-mismatch') requireSafe(outcome === 'Sample Mismatch')
    if (outcome === 'Passed') requireSafe(['diagnostic-purchase', 'diagnostic-event'].includes(review.assessment))
    if (outcome === 'Wrong Amount') requireSafe(review.assessment === 'diagnostic-blank')
    if (outcome === 'Missing Amount') requireSafe(review.recoveryProof !== undefined)
    a.review = { outcome, actor, at: now, proof: proofDigest,
      binding: bind('review', review.binding, proofDigest, outcome, now, actor) }
    tx.set(diagnosticPath(), { ...c })
    return status()
  }, action === 'status' ? { readOnly: true } : undefined)
}
