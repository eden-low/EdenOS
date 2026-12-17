import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { imageAiBuildScope } from './imageAiBuildContext'
import type { ImageOperation } from './imageAiBudget'
import type { createImageAiRuntime } from './imageAiRuntime'
import { createImageRequestTime, type ImageRequestTime } from './imageAiTiming'
import { createNetlifyLegacyHandler, type NetlifyLegacyEvent, type NetlifyLegacyResponse } from './netlifyLegacyAdapter'

export interface ImageLambdaContext { getRemainingTimeInMillis?: () => number; invokedFunctionArn?: string }
const diagnosticHeader = 'x-edenos-runtime-diagnostic'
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
/** 诊断门禁保持独立；普通 OCR 在解析 body 前捕获本次调用的可信时间预算。 */
export function createImageAiFunction(fetchHandler: (request: Request, time?: ImageRequestTime | null) => Promise<Response>, operation: ImageOperation,
  runtime: Pick<ReturnType<typeof createImageAiRuntime>, 'inspectAdmin'>, env: NodeJS.ProcessEnv = process.env) {
  return async (event: NetlifyLegacyEvent, context?: ImageLambdaContext): Promise<NetlifyLegacyResponse> => {
    if (!Object.keys(event.headers).some(key => key.toLowerCase() === diagnosticHeader)) {
      const time = createImageRequestTime(() => context?.getRemainingTimeInMillis?.() ?? NaN)
      return createNetlifyLegacyHandler(request => fetchHandler(request, time))(event)
    }
    const entry = sample(context)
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
