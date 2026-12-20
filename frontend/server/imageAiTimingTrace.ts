type RequestPhase = 'authStart' | 'authEnd' | 'bodyStart' | 'bodyEnd' | 'extractionEnd' | 'settlementStart' | 'settlementEnd'
type AttemptPhase = 'admissionStart' | 'admissionCommitAck' | 'fetchStart' | 'upstreamHeaders' | 'sdkDecoded' | 'providerEnd' | 'failure'

/** 仅记录时间点、HTTP 状态和内部关联号。图片、认证和模型正文不进入此对象。 */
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
  elapsedMs(): number
  requestMs: Partial<Record<RequestPhase, number>>
  attempts: Array<{
    atMs: Partial<Record<AttemptPhase, number>>
    nativeRemainingAtFetchMs?: number
    modelTimeAtFetchMs?: number
    upstreamStatus?: number
  }>
}

export function createImageAiTimingTrace(correlation: string): ImageAiTimingTrace {
  const entered = performance.now()
  return { correlation, elapsedMs: () => Math.round(performance.now() - entered), requestMs: {}, attempts: [] }
}
