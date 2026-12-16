import { ImageAiError } from './imageAiBudget'

// 平台余量覆盖适配器序列化及返回；结算、单次计费确认分别预留，不能借给模型。
const platformMarginMs = 5000, settlementMs = 4000, accountingMs = 2000
const maximumAttemptMs = 15000, minimumPreflightMs = 1000
export function remainingUntil(deadline: number): () => number {
  const monotonicEnd = performance.now() + (deadline - Date.now())
  return () => Math.min(deadline - Date.now(), monotonicEnd - performance.now())
}

export interface ImageRequestTime {
  deadline(phase: 'preflight' | 'model' | 'response', requireLive?: boolean): number
  beforeAttempt(maximumMs: number): number
  beforeProvider(maximumMs: number): number
}

/** 仅接受服务端原生 context；单调时钟使回拨或增长的样本不能延长入场预算。 */
export function createImageRequestTime(readRemaining?: () => number): ImageRequestTime | null {
  const entered = performance.now()
  function read(): number | null {
    try {
      const value = readRemaining?.()
      return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 900000 ? value : null
    } catch { return null }
  }
  const initial = read()
  if (initial === null) return null
  let platformEnd = entered + initial
  const responseEnd = entered + Math.min(45000, initial - platformMarginMs)
  const modelEnd = responseEnd - settlementMs
  const preflightEnd = Math.min(entered + 8000, modelEnd - maximumAttemptMs - accountingMs)
  if (preflightEnd - entered < minimumPreflightMs) return null
  function remaining(phase: 'preflight' | 'model' | 'response', requireLive = false): number {
    const now = performance.now(), live = read()
    if (live === null && requireLive) throw new ImageAiError('ai-timeout', 504)
    if (live !== null) platformEnd = Math.min(platformEnd, now + live)
    const end = phase === 'preflight' ? preflightEnd : phase === 'model' ? modelEnd : responseEnd
    return Math.min(end, platformEnd - platformMarginMs - (phase === 'response' ? 0 : settlementMs)) - now
  }
  function deadline(phase: 'preflight' | 'model' | 'response', requireLive = false) {
    const left = remaining(phase, requireLive)
    if (left <= 0) throw new ImageAiError('ai-timeout', 504)
    return Date.now() + left
  }
  return { deadline,
    beforeAttempt(maximumMs) {
      const left = remaining('model', true)
      if (!Number.isFinite(maximumMs) || maximumMs <= 0 || maximumMs > maximumAttemptMs || left < maximumMs + accountingMs) {
        throw new ImageAiError('ai-timeout', 504)
      }
      // start 事务必须在完整模型时限及至少一秒确认余量之前返回。
      return Date.now() + left - maximumMs - accountingMs / 2
    },
    beforeProvider(maximumMs) {
      if (remaining('model', true) < maximumMs + accountingMs / 2) throw new ImageAiError('ai-timeout', 504)
      return maximumMs
    },
  }
}
