type RequestPhase = 'authStart' | 'authEnd' | 'bodyStart' | 'bodyEnd' | 'extractionEnd' | 'settlementStart' | 'settlementEnd'
type AttemptPhase = 'admissionStart' | 'admissionCommitAck' | 'fetchStart' | 'upstreamHeaders' | 'sdkDecoded'
  | 'jsonParseStart' | 'jsonParseEnd' | 'providerEnd' | 'failure'

// 上游可能返回部署后缀。仅允许明确型号、短数字修订号或 ISO 日期，不转发任意元数据。
export function safeImageModelVersion(value: unknown): string | undefined {
  return typeof value === 'string' &&
    /^gemini-(?:3\.5-flash-lite|3\.1-flash-lite|3\.6-flash|3\.8-flash|2\.5-flash)(?:-\d{3}|-\d{4}-\d{2}-\d{2})?$/.test(value)
    ? value : undefined
}

export interface ImageTokenCounts {
  promptTokenCount?: number
  candidatesTokenCount?: number
  thoughtsTokenCount?: number
  totalTokenCount?: number
}
/** 只取数字计数，禁止把整个上游对象转写到日志。未报告的思考用量不能当作零。 */
export function imageTokenCounts(usage?: ImageTokenCounts): ImageTokenCounts | undefined {
  if (!usage) return
  const counts: ImageTokenCounts = {}
  for (const name of ['promptTokenCount', 'candidatesTokenCount', 'thoughtsTokenCount', 'totalTokenCount'] as const) {
    const n = usage[name]
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) counts[name] = n
  }
  return Object.keys(counts).length ? counts : undefined
}

/** 仅允许计时、用量、已知型号、状态和内部关联号。图片、认证和模型正文不进入此对象。 */
export interface ImageAiTimingTrace {
  correlation: string
  entryRemainingMs?: number
  lastSampleRemainingMs?: number
  completionRemainingMs?: number
  entryResponseBudgetMs?: number
  entryModelBudgetMs?: number
  platformMarginMs?: number
  settlementReserveMs?: number
  responseCapMs?: number
  httpStatus?: number
  clientPreparationMs?: number
  clientEligibilityMs?: number
  trialMerchantMatch?: boolean
  trialAmountMatch?: boolean
  trialMyrEvidence?: boolean
  receipt?: import('../shared/receiptDiagnostics').ReceiptDiagnostics
  admission?: 'accepted' | 'rejected'
  settlementState?: 'not-required' | 'not-sent' | 'ended' | 'unknown' | 'unconfirmed'
  elapsedMs(): number
  requestMs: Partial<Record<RequestPhase, number>>
  attempts: Array<{
    atMs: Partial<Record<AttemptPhase, number>>
    nativeRemainingAtFetchMs?: number
    modelTimeAtFetchMs?: number
    upstreamStatus?: number
    requestedModel?: string
    modelVersion?: string
    jsonParseOk?: boolean
    tokens?: ImageTokenCounts
  }>
}

export function createImageAiTimingTrace(correlation: string): ImageAiTimingTrace {
  const entered = performance.now()
  return { correlation, elapsedMs: () => Math.round(performance.now() - entered), requestMs: {}, attempts: [] }
}

function duration(start?: number, end?: number) {
  return start !== undefined && end !== undefined && end >= start ? end - start : null
}

/** 非流式 fetch 首次可见响应为响应头。下载及 SDK 解码不计入模型 JSON 解析。 */
export function imageAiStageTimings(trace: ImageAiTimingTrace) {
  const req = trace.requestMs
  return {
    authenticationMs: duration(req.authStart, req.authEnd),
    imageBodyMs: duration(req.bodyStart, req.bodyEnd),
    attempts: trace.attempts.map(({ atMs: at }) => ({
      firestoreAdmissionMs: duration(at.admissionStart, at.admissionCommitAck),
      dispatchPreparationMs: duration(at.admissionCommitAck, at.fetchStart),
      dispatchedAtMs: at.fetchStart ?? null,
      firstResponseMs: duration(at.fetchStart, at.upstreamHeaders),
      receiveAndSdkDecodeMs: duration(at.upstreamHeaders, at.sdkDecoded),
      geminiJsonParseMs: duration(at.jsonParseStart, at.jsonParseEnd),
    })),
    settlementMs: duration(req.settlementStart, req.settlementEnd),
  }
}
