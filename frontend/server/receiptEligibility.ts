import { validationGrant } from './validationBuild'
import type { ValidationStatus } from '../shared/validationWindow'
import type { createImageAiRuntime } from './imageAiRuntime'
import { until } from './imageAiExecution'
import { ReceiptTrialUsedError } from './imageAiBudget'
import { imageAiBuildScope, imageAiReceiptTrialStart } from './imageAiBuildContext'
import { receiptTrialEnd, receiptTrialName } from '../shared/receiptTrial'
import { receiptTrialSample } from './receiptTrialSample'

type Access = Pick<ReturnType<typeof createImageAiRuntime>, 'configured' | 'verifyToken' | 'checkAccess'> & Partial<Pick<ReturnType<typeof createImageAiRuntime>, 'validation'>>

export function createReceiptEligibility(runtime: Access) {
  return async (request: Request) => {
    const reply = (eligible: boolean, status = 200, details?: { validation: ValidationStatus } | { trial: 'used' | 'expired' } |
      { trial: 'ready'; sampleBase64: string; expiresAt: number }) => Response.json({ eligible, ...details }, {
      status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        Vary: 'Authorization, X-EdenOS-Sample' },
    })
    const validating = imageAiBuildScope === 'staging' && validationGrant !== null
    if (request.method !== 'GET' && !(validating && request.method === 'POST')) return reply(false, 405)
    const sample = request.headers.get('X-EdenOS-Sample')
    const staging = imageAiBuildScope === 'staging'
    if (sample !== null && (!staging || sample !== receiptTrialName)) return reply(false, 403)
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token || !runtime.configured()) return reply(false, 403)
    try {
      const end = Date.now() + 4000
      const identity = await until(runtime.verifyToken(token), end)
      if (!identity?.google) return reply(false, 403)
      if (validating && validationGrant !== null) {
        if (sample !== null || !runtime.validation) return reply(false, 403)
        const action = request.method === 'GET' ? 'status' : request.headers.get('X-EdenOS-Validation')
        if (action !== 'status' && action !== 'open' && action !== 'approve' && action !== 'review-failed' && action !== 'stop') return reply(false, 400)
        const body = action === 'approve' || action === 'review-failed' ? await until(request.text(), end) : ''
        if (action === 'review-failed' && !/^quality-miss-confirmed:[a-f0-9]{64}$/.test(body)) return reply(false, 400)
        const proof = action === 'review-failed' ? body.slice('quality-miss-confirmed:'.length) : body || undefined
        if (action === 'approve' && !/^[a-f0-9-]{36}$/.test(proof ?? '')) return reply(false, 400)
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
