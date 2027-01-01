import { diagnosticGrant, validationGrant } from './validationBuild'
import { outcomes, stopReasons, type DiagnosticAction, type DiagnosticStatus } from '../shared/diagnosticValidation'
import { reviewDetails, type ValidationStatus } from '../shared/validationWindow'
import type { createImageAiRuntime } from './imageAiRuntime'
import { until } from './imageAiExecution'
import { ReceiptTrialUsedError } from './imageAiBudget'
import { imageAiBuildScope, imageAiReceiptTrialStart } from './imageAiBuildContext'
import { receiptTrialEnd, receiptTrialName } from '../shared/receiptTrial'
import { receiptTrialSample } from './receiptTrialSample'

type Access = Pick<ReturnType<typeof createImageAiRuntime>, 'configured' | 'verifyToken' | 'checkAccess'> & Partial<Pick<ReturnType<typeof createImageAiRuntime>, 'validation' | 'diagnostic'>>

async function diagnosticIntent(request: Request, end: number): Promise<DiagnosticAction | 'status' | null> {
  if (request.headers.get('X-EdenOS-Diagnostic') !== '4415' || request.headers.has('X-EdenOS-Validation') ||
    request.headers.has('X-EdenOS-Sample') || request.headers.has('X-EdenOS-Receipt-Trial')) return null
  if (request.method === 'GET') return 'status'
  const body = await until(request.text(), end)
  if (body.length > 256) return null
  const data = JSON.parse(body) as DiagnosticAction
  if (!data || data.confirm !== true) return null
  const n = Object.keys(data).length
  // Only the existing, already-open 4.4.15 ledger may finish. No HTTP action can start it.
  if (data.action === 'open') return null
  if (data.action === 'stop' && n === 3 && stopReasons.includes(data.reason)) return data
  if (data.action === 'review' && n === 4 && outcomes.includes(data.outcome) && typeof data.proof === 'string') return data
  return null
}

export function createReceiptEligibility(runtime: Access) {
  return async (request: Request) => {
    const reply = (eligible: boolean, status = 200, details?: { diagnostic: DiagnosticStatus } | { validation: ValidationStatus } | { trial: 'used' | 'expired' } |
      { trial: 'ready'; sampleBase64: string; expiresAt: number }) => Response.json({ eligible, ...details }, {
      status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        Vary: 'Authorization, X-EdenOS-Sample' },
    })
    const validating = imageAiBuildScope === 'staging' && validationGrant !== null
    const diagnosing = imageAiBuildScope === 'staging' && !!diagnosticGrant
    if (request.method !== 'GET' && !((validating || diagnosing) && request.method === 'POST')) return reply(false, 405)
    const sample = request.headers.get('X-EdenOS-Sample')
    const staging = imageAiBuildScope === 'staging'
    if (sample !== null && (!staging || sample !== receiptTrialName)) return reply(false, 403)
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token || !runtime.configured()) return reply(false, 403)
    try {
      const end = Date.now() + (diagnosing ? 9000 : 4000)
      const identity = await until(runtime.verifyToken(token), end)
      if (!identity?.google) return reply(false, 403)
      if (diagnosing && diagnosticGrant) {
        const action = await diagnosticIntent(request, end)
        if (!action || !runtime.diagnostic) return reply(false, 400)
        const diagnostic = await until(runtime.diagnostic(identity.uid, diagnosticGrant, action), end)
        return reply(true, 200, { diagnostic })
      }
      if (request.headers.has('X-EdenOS-Diagnostic')) return reply(false, 403)
      if (validating && validationGrant !== null) {
        if (sample !== null || !runtime.validation) return reply(false, 403)
        const header = request.headers.get('X-EdenOS-Validation')
        const detail = reviewDetails.find(value => value === header)
        const action = request.method === 'GET' ? 'status' : detail ?? header
        if (action !== 'status' && action !== 'open' && action !== 'approve' && action !== 'review-failed' && action !== 'review-withheld' && action !== 'stop' &&
          action !== 'review-merchant' && action !== 'review-category' && action !== 'review-date') return reply(false, 400)
        if (action === 'stop' && await until(request.text(), end) !== 'stop-entire-window') return reply(false, 400)
        const prefix = action === 'review-failed' ? 'quality-miss-confirmed:' :
          action === 'review-withheld' ? 'withheld-checked:' : undefined
        // A legacy "finish without saving" request must never count as explicit approval.
        const intent = prefix ?? (action === 'approve' ? 'confirm-passed:' : action === detail ? action + ':' : undefined)
        const body = intent ? await until(request.text(), end) : ''
        const proof = intent && body.startsWith(intent) ? body.slice(intent.length) : undefined
        if (intent && (!proof || !(prefix ? /^[a-f0-9]{64}$/ : /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/).test(proof))) {
          return reply(false, 400)
        }
        const validation = await until(runtime.validation(identity.uid, validationGrant, action, proof), end)
        // An eligible account can view the panel even while further sends are blocked.
        return reply(true, 200, { validation })
      }
      try {
        await until(runtime.checkAccess(identity.uid), end)
      } catch (error) {
        // 此异常只在 Google 身份和唯一许可账号均验证通过后产生。
        if (staging && error instanceof ReceiptTrialUsedError) return reply(false, 403, { trial: 'used' })
        return reply(false, 403)
      }
      if (staging) {
        const expiresAt = receiptTrialEnd(imageAiReceiptTrialStart)
        if (!expiresAt) return imageAiReceiptTrialStart && Date.now() >= imageAiReceiptTrialStart + 86_400_000
          ? reply(false, 403, { trial: 'expired' }) : reply(false, 403)
        if (sample !== null) return receiptTrialSample
          ? reply(true, 200, { trial: 'ready', sampleBase64: receiptTrialSample, expiresAt })
          : reply(false, 403)
      }
      return reply(true)
    } catch {
      // 不把策略、身份或内部错误发送给客户端。
      return reply(false, 403)
    }
  }
}
