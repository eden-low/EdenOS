// Isolated browser fixture. No live identity, persistence or outbound requests.
import { samples, outcomes, stopReasons } from '../shared/diagnosticValidation'

export async function diagnosticFixture({ lab, options, counts, correlation, invalidRequest, url, init, headers }) {
  if (headers.get('Authorization') !== 'Bearer synthetic-not-a-token' || init.cache !== 'no-store' ||
      init.redirect !== 'error' || headers.has('X-EdenOS-Validation')) return invalidRequest()
  const state = options.get('initial') || 'ready'
  const used = state === 'complete' ? 5 : state === 'held' ? 1 : 0
  const quota = lab.quota ??= { state, used, remaining: 5 - used, passed: state === 'complete' ? 5 : 0,
    failed: 0, skipped: 0, mismatched: 0, partial: 0, pending: state === 'held' ? 1 : 0,
    ...(state === 'held' && { reason: options.has('technical') ? 'technical' : 'blank', sample: 'Refund', recoveryProof: 'f'.repeat(64) }),
    expiresAt: state === 'unopened' ? null : Date.now() + (state === 'expired' ? -1 : 72 * 3600000) }
  if (url === '/.netlify/functions/receipt-eligibility') {
    counts.checks++
    if (headers.get('X-EdenOS-Diagnostic') !== '4415') return invalidRequest()
    if (options.has('offline-once') && counts.checks === 1) throw new Error('Synthetic network interruption')
    if (options.has('wrongUser')) return Response.json({ eligible: false }, { status: 403 })
    if (init.method === 'POST') {
      const body = JSON.parse(init.body)
      if (body.confirm !== true || headers.get('Content-Type') !== 'application/json' ||
          Object.keys(body).some(key => !['action', 'confirm', 'outcome', 'proof', 'reason'].includes(key))) return invalidRequest()
      if (body.action === 'open' && quota.state === 'unopened') {
        quota.state = 'ready'
        quota.expiresAt = Date.now() + 72 * 3600000
      } else if (body.action === 'stop' && stopReasons.includes(body.reason)) {
        quota.state = 'halted'
        quota.reason = body.reason
      } else if (body.action === 'review' && quota.state === 'held' && outcomes.includes(body.outcome) &&
          body.proof === (quota.recoveryProof || correlation)) {
        const action = body.outcome
        lab.grade = action
        delete quota.recoveryProof
        if (['Unknown', 'Wrong Direction'].includes(action) || (action === 'Wrong Amount' && options.has('protected'))) {
          quota.state = 'halted'
          quota.reason = action === 'Wrong Amount' ? 'amount' : 'direction'
        } else {
          quota.pending = 0
          delete quota.sample
          quota.state = quota.remaining ? 'ready' : 'complete'
          delete quota.reason
          quota[({ Passed: 'passed', Partial: 'partial', 'Sample Mismatch': 'mismatched', Skipped: 'skipped' })[action] || 'failed']++
        }
      } else return invalidRequest()
      counts.actions = (counts.actions || 0) + 1
    } else if (init.method !== 'GET' || init.body) return invalidRequest()
    return Response.json({ eligible: true, diagnostic: { ...quota, todayRemaining: state === 'waiting' ? 0 : 2,
      sendableNow: quota.state === 'ready' ? 1 : 0 } })
  }
  const sample = headers.get('X-EdenOS-Sample-Type')
  if (url !== '/.netlify/functions/receipt-ocr' || init.method !== 'POST' || init.body.get('image')?.type !== 'image/jpeg' ||
      !/^4415\.\d+\.[\da-f-]{36}$/.test(headers.get('Idempotency-Key')) ||
      headers.get('X-EdenOS-Receipt-Trial') !== 'phase4415-' + quota.used ||
      headers.get('X-EdenOS-Consent') !== 'redacted-single-upload' ||
      headers.get('X-EdenOS-Amount-View') !== 'session-only' || !samples.includes(sample) ||
      [...init.body.keys()].join() !== 'image' || quota.state !== 'ready' || counts.sends++) return invalidRequest()
  await new Promise(resolve => { lab.release = resolve })
  quota.used++
  quota.remaining--
  quota.sample = sample
  quota.pending = 1
  if (options.has('timeout')) {
    quota.state = 'halted'
    quota.reason = 'settlement'
    return Response.json({ code: 'ai-timeout' }, { status: 504 })
  }
  quota.state = 'held'
  quota.reason = options.has('mismatch') ? 'mismatch' : options.has('blank') ? 'blank' : 'review'
  const body = lab.syntheticResult
  delete lab.syntheticResult
  if (!body) return invalidRequest()
  if (options.has('bad-worksheet')) body.validationAmount.candidateSen = 'invalid'
  return Response.json({ ...body, actualModel: 'gemini-3.5-flash-lite', validationProof: options.has('no-proof') ? undefined : correlation },
    { headers: { 'X-EdenOS-Admission': 'accepted', 'X-EdenOS-Correlation': correlation } })
}
