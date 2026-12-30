import { ImageAiError, imageRequestOwner, singleReceiptModel, retrySeconds, type DispatchPermit, type ImageAdmission, type ImageAiBudget, type ValidationAssessment, type ImageRequestState } from './imageAiBudget'
import { remainingUntil, type ImageRequestTime } from './imageAiTiming'
import { imageTokenCounts, safeImageModelVersion, type ImageAiTimingTrace, type ImageTokenCounts } from './imageAiTimingTrace'

export interface ModelCallOptions {
  signal: AbortSignal
  fetch: typeof fetch
  markSdkDecoded?: (usage?: ImageTokenCounts, modelVersion?: unknown) => void
  markJsonParseStart?: () => void
  markJsonParseEnd?: (ok: boolean) => void
}
export interface ImageExecution {
  readonly validationAmounts?: boolean
  attempt<T>(model: string, call: (options: ModelCallOptions) => Promise<T>): Promise<T>
}
export function until<T>(promise: Promise<T>, deadline: number): Promise<T> {
  return withDeadline(deadline, () => promise)
}
function withDeadline<T>(deadline: number, run: (tighten: (liveDeadline: number) => number) => Promise<T>): Promise<T> {
  let left = remainingUntil(deadline)
  return new Promise((resolve, reject) => {
    const expire = () => reject(new ImageAiError('ai-timeout', 504))
    const arm = () => setTimeout(expire, Math.max(0, Math.ceil(left())))
    let timer = arm()
    const tighten = (liveDeadline: number) => {
      const liveLeft = remainingUntil(liveDeadline), previous = left
      left = () => Math.min(previous(), liveLeft())
      clearTimeout(timer)
      timer = arm()
      const remaining = left()
      if (remaining <= 0) throw new ImageAiError('ai-timeout', 504)
      return remaining
    }
    // 实例暂停后，Promise 回调可能先于已到期的定时器执行。
    const failed = (error: unknown) => {
      clearTimeout(timer)
      if (left() <= 0) expire()
      else reject(error)
    }
    try {
      run(tighten).then((result) => {
        clearTimeout(timer)
        if (left() <= 0) expire()
        else resolve(result)
      }, failed)
    } catch (error) { failed(error) }
  })
}
export function knownProviderResponse(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('status' in error)) return false
  const status = error.status
  // SDK 会把网关 HTML 也包装为 ApiError。只有标准 Google 4xx 错误体才作为明确拒绝，
  // 裸 status、网关文本、408 和所有 5xx 一律保持未知，不盲目进入 fallback。
  const terminal: Record<number, readonly string[]> = {
    400: ['INVALID_ARGUMENT', 'FAILED_PRECONDITION'], 401: ['UNAUTHENTICATED'],
    403: ['PERMISSION_DENIED'], 404: ['NOT_FOUND'], 429: ['RESOURCE_EXHAUSTED'],
  }
  if (typeof status !== 'number' || !terminal[status] || !('message' in error) ||
    typeof error.message !== 'string' || error.message.length > 16384) return false
  try {
    const body: unknown = JSON.parse(error.message)
    if (!body || typeof body !== 'object' || !('error' in body) || !body.error || typeof body.error !== 'object') return false
    return 'code' in body.error && body.error.code === status && 'status' in body.error &&
      typeof body.error.status === 'string' && terminal[status].includes(body.error.status)
  } catch { return false }
}
export function mayFallback(error: unknown): boolean {
  return knownProviderResponse(error) && (error as { status: number }).status === 404
}
export function imageAiErrorType(error: unknown): string {
  if (error instanceof ImageAiError) return error.code
  if (!(error instanceof Error)) return 'other'
  const cause = error.cause
  if (cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string' &&
    ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET',
      'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(cause.code)) return cause.code
  return ['AbortError', 'TimeoutError', 'ApiError', 'TypeError', 'SyntaxError'].includes(error.name) ? error.name : 'Error'
}

export function createImageExecution(budget: ImageAiBudget, input: ImageAdmission, time: ImageRequestTime, trace?: ImageAiTimingTrace) {
  const owner = imageRequestOwner(input)
  let latestAttempt = 0, permit: DispatchPermit | undefined
  let outcome: 'unsent' | 'ended' | 'unknown' = 'unsent'
  let running = false, closed = false, settlementNeeded = false
  let failure: { stage: string; errorType: string; upstreamStatus?: number; elapsedMs: number } | undefined

  return {
    validationAmounts: input.scope === 'staging' && input.operation === 'receipt-ocr' &&
      input.receiptTrial === true && (input.validation?.inspectAmounts === true || input.diagnostic !== undefined),
    get failure() { return failure },
    async attempt<T>(model: string, call: (options: ModelCallOptions) => Promise<T>) {
      if (closed || running || latestAttempt >= 2 || (latestAttempt > 0 && outcome !== 'ended') ||
          ((input.singleReceipt || input.receiptTrial) && (latestAttempt >= 1 || model !== singleReceiptModel))) {
        throw new ImageAiError('request-conflict', 409)
      }
      const fallback = latestAttempt === 1
      const requiredMs = fallback ? 8000 : 1000
      const modelDeadline = () => {
        const deadline = time.deadline('model', true)
        // 事务及 SDK 准备也消耗验收时窗，过期后不得首次发送。结算仍使用完整的响应余量。
        if (!input.receiptTrial || input.receiptTrialUntilMs === undefined) return deadline
        if (!Number.isSafeInteger(input.receiptTrialUntilMs)) throw new ImageAiError('ai-timeout', 504)
        return Math.min(deadline, input.receiptTrialUntilMs)
      }
      const check = () => {
        const deadline = modelDeadline()
        if (deadline - Date.now() < requiredMs) throw new ImageAiError('ai-timeout', 504)
        return deadline
      }
      running = true
      failure = undefined
      const started = performance.now(), wallStart = Date.now()
      const controller = new AbortController()
      let stage = fallback ? 'fallback-admission' : 'admission'
      let sendOpen = false, enteredTransport = false, providerEnded = false
      let cooldownLeft: (() => number) | undefined
      let upstreamStatus: number | undefined
      const attemptTrace: ImageAiTimingTrace['attempts'][number] | undefined = trace
        ? { atMs: { admissionStart: trace.elapsedMs() }, requestedModel: safeImageModelVersion(model) } : undefined
      if (trace && attemptTrace) trace.attempts.push(attemptTrace)
      try {
        const admissionDeadline = check()
        latestAttempt++
        outcome = 'unsent'
        settlementNeeded = true
        if (input.receiptTrial && trace) trace.admission = undefined
        const admitted = fallback
          ? budget.start(owner, model, permit!, check)
          : budget.admit(input, owner, model, check)
        permit = await until(admitted, admissionDeadline)
        if (trace && attemptTrace) attemptTrace.atMs.admissionCommitAck = trace.elapsedMs()
        const authorized = permit
        if (authorized.owner !== owner.owner || authorized.requestId !== owner.requestId ||
          authorized.attempt !== latestAttempt || !Number.isFinite(authorized.validForMs)) throw new ImageAiError('budget-unavailable')
        if (input.receiptTrial && trace) trace.admission = 'accepted'
        const acknowledgedAt = performance.now()
        cooldownLeft = () => authorized.cooldownRemainingMs - (performance.now() - acknowledgedAt)
        const windowDeadline = check()
        const permitLeft = () => authorized.validForMs - Math.max(performance.now() - started, Date.now() - wallStart)
        if (permitLeft() <= 0) throw new ImageAiError('ai-timeout', 504)
        stage = 'sdk'
        sendOpen = true
        const result = await withDeadline(windowDeadline, async tighten => {
          const fetchOnce: typeof fetch = async (request, init) => {
            if (!sendOpen || closed) throw new ImageAiError('request-conflict', 409)
            sendOpen = false
            const fetchWindowMs = tighten(modelDeadline())
            if (permitLeft() <= 0 || controller.signal.aborted || init?.signal?.aborted) {
              throw new ImageAiError('ai-timeout', 504)
            }
            stage = 'fetch'
            enteredTransport = true
            if (trace && attemptTrace) {
              attemptTrace.atMs.fetchStart = trace.elapsedMs()
              attemptTrace.nativeRemainingAtFetchMs = trace.lastSampleRemainingMs
              attemptTrace.modelTimeAtFetchMs = Math.floor(fetchWindowMs)
            }
            const response = await fetch(request, { ...init, redirect: 'error' })
            if (response.status >= 100 && response.status <= 599) upstreamStatus = response.status
            stage = 'response'
            if (trace && attemptTrace && attemptTrace.atMs.failure === undefined) {
              attemptTrace.atMs.upstreamHeaders = trace.elapsedMs()
              attemptTrace.upstreamStatus = upstreamStatus
            }
            return response
          }
          try {
            const markSdkDecoded = trace && attemptTrace ? (usage?: ImageTokenCounts, modelVersion?: unknown) => {
              if (attemptTrace.atMs.failure !== undefined) return
              attemptTrace.atMs.sdkDecoded = trace.elapsedMs()
              attemptTrace.tokens = imageTokenCounts(usage)
              attemptTrace.modelVersion = safeImageModelVersion(modelVersion)
            } : undefined
            const markJsonParseStart = trace && attemptTrace ? () => {
              if (attemptTrace.atMs.failure === undefined) attemptTrace.atMs.jsonParseStart = trace.elapsedMs()
            } : undefined
            const markJsonParseEnd = trace && attemptTrace ? (ok: boolean) => {
              if (attemptTrace.atMs.failure !== undefined) return
              attemptTrace.atMs.jsonParseEnd = trace.elapsedMs()
              attemptTrace.jsonParseOk = ok
            } : undefined
            const value = await call({ signal: controller.signal, fetch: fetchOnce, markSdkDecoded, markJsonParseStart, markJsonParseEnd })
            providerEnded = true
            return value
          } catch (error) {
            providerEnded = knownProviderResponse(error) &&
              (!enteredTransport || upstreamStatus === (error as { status: number }).status)
            throw error
          }
        })
        outcome = 'ended'
        if (trace && attemptTrace) attemptTrace.atMs.providerEnd = trace.elapsedMs()
        return result
      } catch (error) {
        if (trace && attemptTrace) attemptTrace.atMs.failure = trace.elapsedMs()
        if (enteredTransport) outcome = providerEnded ? 'ended' : 'unknown'
        else if (providerEnded && permit?.attempt === latestAttempt) outcome = 'ended'
        if (stage === 'admission' && error instanceof ImageAiError &&
          error.code !== 'ai-timeout' && error.code !== 'budget-unavailable') {
          settlementNeeded = false
          if (input.receiptTrial && trace && !permit) trace.admission = 'rejected'
        }
        failure = { stage, errorType: imageAiErrorType(error), upstreamStatus, elapsedMs: Math.round(performance.now() - started) }
        if (outcome === 'unknown') {
          throw new ImageAiError('provider-unknown', error instanceof ImageAiError && error.code === 'ai-timeout' ? 504 : 503,
            cooldownLeft ? retrySeconds(cooldownLeft()) : undefined, 'unknown')
        }
        throw error
      } finally {
        // Close this worker's only send path before any transaction can release its slot.
        sendOpen = false
        running = false
        controller.abort()
      }
    },
    async finish(state: 'done' | 'failed', assessment?: ValidationAssessment): Promise<ImageRequestState | undefined> {
      closed = true
      if (running) throw new ImageAiError('budget-unavailable')
      if (!settlementNeeded) {
        if (trace) trace.settlementState = 'not-required'
        return
      }
      // 只有收到记账事务的确认，才能区分已结束、未发送和未知。超时丢失确认时不猜测。
      if (trace) trace.settlementState = 'unconfirmed'
      await until(budget.finish(owner, state, { latestAttempt, confirmedAttempt: permit?.attempt ?? 0, outcome, admission: input, ...(assessment ? { assessment } : {}) }),
        time.deadline('response'))
      const result = outcome === 'unsent' ? 'not-sent' : outcome
      if (trace) trace.settlementState = result
      return result
    },
  }
}
