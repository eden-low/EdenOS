import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { imageAiBuildScope, imageAiReceiptTimingGrant, imageAiReceiptTrialStart, imageAiRuntimeSampleGrant } from './imageAiBuildContext'
import { receiptTrialHeader, receiptTrialName } from '../shared/receiptTrial'
import type { ImageOperation } from './imageAiBudget'
import type { createImageAiRuntime } from './imageAiRuntime'
import { createImageRequestTime, type ImageRequestTime } from './imageAiTiming'
import { createImageAiTimingTrace, imageAiStageTimings, type ImageAiTimingTrace } from './imageAiTimingTrace'
import { createNetlifyLegacyHandler, type NetlifyLegacyEvent, type NetlifyLegacyResponse } from './netlifyLegacyAdapter'

export interface ImageLambdaContext { getRemainingTimeInMillis?: () => number; invokedFunctionArn?: string }
const diagnosticHeader = 'x-edenos-runtime-diagnostic'
const receiptTimingHeader = 'x-edenos-receipt-timing'
const probeMs = 5000
function header(event: NetlifyLegacyEvent, name: string) {
  const values = Object.entries(event.headers).filter(([key]) => key.toLowerCase() === name)
  return values.length === 1 ? values[0][1] : undefined
}
function response(statusCode: number, data: object): NetlifyLegacyResponse {
  return { statusCode, headers: { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }, body: JSON.stringify(data) }
}
function sample(context?: ImageLambdaContext) {
  try {
    const atMs = Date.now(), remainingMs = context?.getRemainingTimeInMillis?.()
    return typeof remainingMs === 'number' && Number.isFinite(remainingMs) && remainingMs > 0 && remainingMs <= 900000
      ? { atMs, remainingMs: Math.floor(remainingMs) } : null
  } catch { return null }
}
function capabilityValid(event: NetlifyLegacyEvent, grant: string | null, token: string | undefined) {
  if (imageAiBuildScope !== 'staging' || event.httpMethod !== 'POST' || !grant) return false
  const match = /^(\d{13})\.(\d{13})\.([a-f0-9]{64})$/.exec(grant)
  if (!match) return false
  const [, start, end, hash] = match
  const now = Date.now(), from = Number(start), until = Number(end)
  if (until <= from || until - from > 15 * 60000 || now < from || now >= until) return false
  return token !== undefined && /^[a-f0-9]{64}$/.test(token) &&
    timingSafeEqual(createHash('sha256').update(token).digest(), Buffer.from(hash, 'hex'))
}
/** 诊断门禁保持独立；普通 OCR 在解析 body 前捕获本次调用的可信时间预算。 */
export function createImageAiFunction(fetchHandler: (request: Request, time?: ImageRequestTime | null, trace?: ImageAiTimingTrace) => Promise<Response>, operation: ImageOperation,
  runtime: Pick<ReturnType<typeof createImageAiRuntime>, 'inspectAdmin'> & { hybridReceipt?: true }, env: NodeJS.ProcessEnv = process.env) {
  return async (event: NetlifyLegacyEvent, context?: ImageLambdaContext): Promise<NetlifyLegacyResponse> => {
    if (!Object.keys(event.headers).some(key => key.toLowerCase() === diagnosticHeader)) {
      // 在鉴权或请求读取前采样。能力凭据仅控制日志，普通 OCR 鉴权仍独立执行。
      const authorizedTiming = operation === 'receipt-ocr' &&
        capabilityValid(event, imageAiReceiptTimingGrant, header(event, receiptTimingHeader))
      const trial = imageAiBuildScope === 'staging' && operation === 'receipt-ocr' && runtime.hybridReceipt &&
        (header(event, receiptTrialHeader) === receiptTrialName ||
          /^(?:phase446-[0-7]|phase4415-[0-4])$/.test(header(event, receiptTrialHeader) ?? ''))
      const trace = authorizedTiming || trial
        ? createImageAiTimingTrace(randomUUID()) : undefined
      const time = createImageRequestTime(() => context?.getRemainingTimeInMillis?.() ?? NaN, trace,
        operation === 'receipt-ocr' && runtime.hybridReceipt === true)
      const result = await createNetlifyLegacyHandler(request =>
        trace ? fetchHandler(request, time, trace) : fetchHandler(request, time))(event)
      if (trial && trace) {
        result.headers['x-edenos-correlation'] = trace.correlation
        if (trace.admission) result.headers['x-edenos-admission'] = trace.admission
      }
      // The trial only records timing after a validated, admitted dispatch. No image,
      // field value, bearer, UID, provider payload or policy is part of the trace.
      if (trace && (authorizedTiming || trace.attempts[0]?.atMs.fetchStart !== undefined)) {
        if (trial) {
          const measure = (stage: string) => {
            const value = header(event, 'x-edenos-' + stage + '-ms')
            return value && /^\d{1,5}$/.test(value) && Number(value) <= 60000 ? Number(value) : undefined
          }
          trace.clientPreparationMs = measure('preprocessing')
          trace.clientEligibilityMs = measure('eligibility')
        }
        trace.completionRemainingMs = sample(context)?.remainingMs
        trace.httpStatus = result.statusCode
        const { elapsedMs, ...fields } = trace
        console.info('Receipt OCR timing', JSON.stringify({ ...fields, elapsedMs: elapsedMs(), stages: imageAiStageTimings(trace) }))
      }
      return result
    }
    // 合成验收构建不开放任何独立探针，包括来自旧环境配置的 v1 诊断。
    if (imageAiBuildScope === 'staging' && imageAiReceiptTrialStart !== null) return response(404, { code: 'not-found' })
    const entry = sample(context)
    if (header(event, diagnosticHeader) === 'timing-v2') {
      const bearer = header(event, 'authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
      if (!capabilityValid(event, imageAiRuntimeSampleGrant, bearer) || (event.body !== null && event.body !== '')) {
        return response(404, { code: 'not-found' })
      }
      // Never enter the request adapter, Admin, Firestore or any provider. Apply the
      // same clock calculation as a live request, using the actual entry reading.
      const trace = createImageAiTimingTrace(randomUUID())
      const clock = createImageRequestTime(() => entry?.remainingMs ?? NaN, trace,
        operation === 'receipt-ocr' && runtime.hybridReceipt === true)
      if (!entry || !clock) return response(503, { code: 'diagnostic-unavailable' })
      await new Promise(resolve => setTimeout(resolve, 120))
      const end = sample(context)
      if (!end || end.atMs < entry.atMs || end.remainingMs >= entry.remainingMs ||
        Math.abs((entry.atMs + entry.remainingMs) - (end.atMs + end.remainingMs)) > 1000 ||
        !capabilityValid(event, imageAiRuntimeSampleGrant, bearer)) return response(503, { code: 'diagnostic-unavailable' })
      return response(200, { schema: 2, operation, source: 'same-function-lambda-context',
        entryRemainingMs: trace.entryRemainingMs, completionRemainingMs: end.remainingMs, elapsedMs: end.atMs - entry.atMs,
        entryResponseBudgetMs: trace.entryResponseBudgetMs, entryModelBudgetMs: trace.entryModelBudgetMs,
        responseCapMs: trace.responseCapMs, platformMarginMs: trace.platformMarginMs,
        settlementReserveMs: trace.settlementReserveMs, maximumVerified: false })
    }
    const hash = env.IMAGE_AI_DIAGNOSTICS_TOKEN_SHA256 ?? ''
    const window = env.IMAGE_AI_DIAGNOSTICS_WINDOW?.match(/^(\d{13})\.(\d{13})$/)
    const now = Date.now(), from = Number(window?.[1]), until = Number(window?.[2])
    // 诊断不依赖尚未初始化的收费 policy；仅 staging 可信构建、显式开关和短期管理能力令牌可访问。
    if (imageAiBuildScope !== 'staging' || env.IMAGE_AI_DIAGNOSTICS_ENABLED !== 'true' || env.IMAGE_AI_ENABLED === 'true' ||
      !/^[a-f0-9]{64}$/.test(hash) || !window || until <= from || until - from > 15 * 60000 || now < from || now >= until) {
      return response(404, { code: 'not-found' })
    }
    const bearer = header(event, 'authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
    if (!bearer || !timingSafeEqual(createHash('sha256').update(bearer).digest(), Buffer.from(hash, 'hex'))) {
      return response(401, { code: 'auth' })
    }
    if (header(event, diagnosticHeader) !== 'v1' || event.httpMethod !== 'POST' || (event.body !== null && event.body !== '')) {
      return response(400, { code: 'diagnostic-request' })
    }
    if (entry && entry.remainingMs < probeMs + 1000) return response(503, { code: 'diagnostic-unavailable' })
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const expired = new Promise<never>((_, reject) => { timer = setTimeout(() => {
        controller.abort(); reject(new Error('diagnostic-unavailable'))
      }, probeMs) })
      if (!runtime.inspectAdmin) return response(503, { code: 'diagnostic-unavailable' })
      const admin = await Promise.race([runtime.inspectAdmin(env.VITE_FIREBASE_PROJECT_ID ?? '', controller.signal), expired])
      const end = sample(context)
      const consistent = entry !== null && end !== null && end.atMs >= entry.atMs && end.remainingMs <= entry.remainingMs &&
        Math.abs((entry.atMs + entry.remainingMs) - (end.atMs + end.remainingMs)) <= 1000
      return response(200, { schema: 1, operation, correlation: randomUUID(),
        deploymentCommit: /^[a-f0-9]{40}$/.test(env.COMMIT_REF ?? '') ? env.COMMIT_REF : null,
        execution: { source: 'same-function-lambda-context', status: consistent ? 'observed' : 'unavailable',
          entry: consistent ? entry : null, completion: consistent ? end : null,
          configuredMaximumMs: null, maximumVerified: false }, admin })
    } catch { return response(503, { code: 'diagnostic-unavailable' }) }
    finally { if (timer) clearTimeout(timer); controller.abort() }
  }
}
