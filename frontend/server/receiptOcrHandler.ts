import { readReceiptDiagnostics } from '../shared/receiptDiagnostics'
import { validationGrant } from './validationBuild'
import { randomUUID } from 'node:crypto'
import { matchesTrialReceipt, receiptTrialHeader, receiptTrialName, receiptTrialEnd } from '../shared/receiptTrial'
import { imageAiBuildScope, imageAiReceiptTrialStart } from './imageAiBuildContext'
import type { ReceiptExtractionInput, ReceiptExtractionResult } from './receiptExtraction'
import { digest, ImageAiError, type ImageAiBudget, type ImageOperation, type ImageRequestState, type ImageScope } from './imageAiBudget'
import { createImageExecution, imageAiErrorType, until, type ImageExecution } from './imageAiExecution'
import type { ImageIdentity } from './imageAiRuntime'
import type { ImageRequestTime } from './imageAiTiming'
import type { ImageAiTimingTrace } from './imageAiTimingTrace'

const MAX_IMAGE_BYTES = 4 * 1024 * 1024
const responseHeaders = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }
export interface ReceiptOcrDependencies<T = ReceiptExtractionResult> {
  verifyToken: (token: string) => Promise<ImageIdentity | null>
  isConfigured: () => boolean
  getBudget: () => { budget: ImageAiBudget; scope: ImageScope }
  extract: (input: ReceiptExtractionInput, execution: ImageExecution) => Promise<T>
}
function json<T>(status: number, value: T | { code: string }, retryAfter?: number, requestState?: ImageRequestState): Response {
  return new Response(JSON.stringify(value), { status,
    headers: { ...responseHeaders, ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
      ...(requestState ? { 'X-Image-AI-Request-State': requestState } : {}) } })
}
function imageType(bytes: Uint8Array): ReceiptExtractionInput['mimeType'] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte)) return 'image/png'
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp'
  return null
}
export function createReceiptOcrHandler<T = ReceiptExtractionResult>(dependencies: ReceiptOcrDependencies<T>, operation: ImageOperation = 'receipt-ocr') {
  return async (request: Request, time?: ImageRequestTime | null, trace?: ImageAiTimingTrace): Promise<Response> => {
    // 准入前的拒绝未触发记账。开始事务后，仅凭明确的提交确认或拒绝才能重新赋值。
    if (trace && imageAiBuildScope === 'staging' && operation === 'receipt-ocr') trace.admission = 'rejected'
    if (request.method !== 'POST') return json(405, { code: 'method' })
    const token = request.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1]
    if (!token) return json(401, { code: 'auth' })
    const authToken: string = token
    if (!time) return json(503, { code: 'ai-timeout' })
    const requestTime = time
    const correlation = trace?.correlation ?? randomUUID()
    const entered = performance.now()
    let execution: ReturnType<typeof createImageExecution> | undefined
    let requestState: ImageRequestState | undefined
    let qualityMiss = false
    let stage = 'auth', outcome: 'done' | 'failed' = 'failed'
    async function work() {
      const result = await (async () => {
        let identity: ImageIdentity | null
        try {
          const authDeadline = requestTime.deadline('model', true)
          if (trace) trace.requestMs.authStart = trace.elapsedMs()
          identity = await until(dependencies.verifyToken(authToken), authDeadline)
          if (trace) trace.requestMs.authEnd = trace.elapsedMs()
        }
        catch (error) { if (error instanceof ImageAiError) throw error; return json(401, { code: 'auth' }) }
        if (!identity) return json(401, { code: 'auth' })
        if (!identity.google) return json(403, { code: 'ai-forbidden' })
        if (!dependencies.isConfigured()) return json(503, { code: 'ai-disabled' })
        const trial = imageAiBuildScope === 'staging'
        const validating = trial && validationGrant !== null
        const marker = request.headers.get(receiptTrialHeader) ?? ''
        const index = /^phase446-([0-7])$/.exec(marker)?.[1]
        if (validating && (index === undefined || operation !== 'receipt-ocr' ||
          request.headers.get('X-EdenOS-Consent') !== 'redacted-single-upload')) return json(403, { code: 'ai-forbidden' })
        const trialUntil = trial && !validating ? receiptTrialEnd(imageAiReceiptTrialStart) : null
        // Legacy Staging builds accept only the original time-bound synthetic trial.
        // A marker is not authorization. Google verification and transactional admission still apply.
        if (trial && !validating && (operation !== 'receipt-ocr' || request.headers.get(receiptTrialHeader) !== receiptTrialName ||
          !trialUntil)) {
          return json(403, { code: 'ai-forbidden' })
        }
        if (trace) trace.requestMs.bodyStart = trace.elapsedMs()
        stage = 'body'
        const key = request.headers.get('Idempotency-Key') ?? ''
        if (!/^\d{13}\.[0-9a-f-]{36}$/i.test(key)) return json(400, { code: 'request-key' })
        if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('multipart/form-data')) return json(415, { code: 'unsupported' })
        const length = Number(request.headers.get('Content-Length'))
        if (Number.isFinite(length) && length > MAX_IMAGE_BYTES + 8192) return json(413, { code: 'too-large' })
        let image: FormDataEntryValue | null
        try {
          const bodyDeadline = requestTime.deadline('model', true)
          const form = await until(request.formData(), bodyDeadline)
          if (trial && (Array.from(form.keys()).length !== 1 || !form.has('image'))) {
            return json(403, { code: 'ai-forbidden' })
          }
          image = form.get('image')
        }
        catch (error) { if (error instanceof ImageAiError) throw error; return json(400, { code: 'invalid' }) }
        if (!(image instanceof Blob) || !image.size) return json(400, { code: 'invalid' })
        if (image.size > MAX_IMAGE_BYTES) return json(413, { code: 'too-large' })
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type)) return json(415, { code: 'unsupported' })
        const imageDeadline = requestTime.deadline('model', true)
        const bytes = new Uint8Array(await until(image.arrayBuffer(), imageDeadline)), mimeType = imageType(bytes)
        if (!mimeType || mimeType !== image.type) return json(400, { code: 'invalid' })
        const imageDigest = digest(bytes)
        if (trial && matchesTrialReceipt(mimeType, bytes.byteLength, imageDigest) === validating) return json(403, { code: 'ai-forbidden' })
        if (trace) trace.requestMs.bodyEnd = trace.elapsedMs()
        stage = 'extraction'
        const { budget, scope } = dependencies.getBudget()
        const proof = validating ? randomUUID() : null
        execution = createImageExecution(budget, { uid: identity.uid, scope, operation, key,
          bodyHash: digest(`${mimeType}\0${imageDigest}`), correlation,
          ...(validating && proof && validationGrant !== null ? { receiptTrial: true, validation: {
            index: Number(index), grant: validationGrant, proofHash: digest(proof),
          } } : trialUntil ? { receiptTrial: true, receiptTrialUntilMs: trialUntil } : {}) }, requestTime, trace)
        const result = await dependencies.extract({ image: bytes, mimeType }, execution)
        if (validating && result && typeof result === 'object') {
          const fields = result as Partial<ReceiptExtractionResult>
          const flags = readReceiptDiagnostics(fields.diagnostics)
          if (flags && trace) trace.receipt = flags
          // No suggested money, no contradictory direction and no risky payment state.
          // Any incorrect prefill or uncertain outcome still needs independent review.
          qualityMiss = !!flags && !flags.directionConflict && !flags.currencyConflict &&
            !flags.modelAmountPresent && flags.amountRejectedReason === 'model-missing' &&
            !flags.serverReviewAmountPresent && fields.amountSen === null && fields.amountIssue === 'missing' &&
            fields.decision?.evidence === 'missing' && !fields.decision.reviewSen &&
            ['unknown', 'expense'].includes(fields.decision.direction) &&
            ['unknown', 'paid'].includes(fields.decision.status)
        }
        if (trial && !validating && trace && result && typeof result === 'object') {
          const fields = result as Partial<ReceiptExtractionResult>
          trace.trialMerchantMatch = fields.merchant?.trim().toUpperCase() === 'SYNTHETIC CAFE'
          trace.trialAmountMatch = fields.amountSen === 1470
          trace.trialMyrEvidence = fields.currency === 'MYR'
        }
        if (trace) trace.requestMs.extractionEnd = trace.elapsedMs()
        outcome = 'done'
        // The proof is returned only if the settlement and HTTP deadline below both succeed.
        return json(200, proof ? { ...result, validationProof: proof } : result)
      })().then((response) => ({ ok: true as const, response }), (error: unknown) => ({ ok: false as const, error }))
      // 无论识别成功或失败都先结算；结算失败必须覆盖成功响应，不能带着未知预算继续。
      if (execution) {
        const previousStage = stage
        stage = 'settlement'
        try {
          if (trace) trace.requestMs.settlementStart = trace.elapsedMs()
          requestState = await execution.finish(outcome, qualityMiss)
          if (trace) trace.requestMs.settlementEnd = trace.elapsedMs()
        }
        catch { throw new ImageAiError('budget-unavailable') }
        stage = previousStage
      }
      if (!result.ok) throw result.error
      requestTime.deadline('response', true)
      return result.response
    }
    try {
      const responseDeadline = requestTime.deadline('response', true)
      return await until(work(), responseDeadline)
    }
    catch (error) {
      const safe = error instanceof ImageAiError ? error : new ImageAiError('provider')
      const failure = stage !== 'settlement' ? execution?.failure : undefined
      console.warn('Image AI request stopped', { correlation, operation, code: safe.code, status: safe.status,
        stage: failure?.stage ?? stage, errorType: failure?.errorType ?? imageAiErrorType(error),
        upstreamStatus: failure?.upstreamStatus, attemptMs: failure?.elapsedMs, elapsedMs: Math.round(performance.now() - entered),
        ...(stage === 'settlement' && execution?.failure ? { attemptFailure: execution.failure } : {}) })
      return json(safe.status, { code: safe.code }, safe.retryAfter, safe.requestState ?? requestState)
    }
  }
}
